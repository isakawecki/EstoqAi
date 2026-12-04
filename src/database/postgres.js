// Banco PostgreSQL: usado em produção (ex.: Supabase). A conexão vem de DATABASE_URL.
// Oferece as MESMAS funções do sqlite.js (executar, buscarUm, buscarTodos, transacao), então os
// repositórios funcionam nos dois bancos. A estrutura é criada por migrations versionadas (pasta migrations/).
const fs = require('fs');
const path = require('path');
const { Pool, types } = require('pg');
const { criarAdminInicialSeNecessario } = require('./adminInicial');

// COUNT(*) e SUM() voltam como BIGINT, que o driver entrega como texto. O sistema espera número.
types.setTypeParser(20, (valor) => (valor === null ? null : Number(valor)));

const PASTA_MIGRATIONS = path.join(__dirname, 'migrations');
// Número qualquer, fixo, que identifica a trava das migrations (evita duas instâncias migrando ao mesmo tempo)
const TRAVA_MIGRATIONS = 7301524;

// Os repositórios escrevem os parâmetros como "?" (padrão do SQLite). O PostgreSQL usa $1, $2...
// Troca cada "?" que esteja FORA de textos entre aspas.
function converterParametros(sql) {
  let saida = '';
  let n = 0;
  let aspas = null;
  for (const c of sql) {
    if (aspas) {
      if (c === aspas) aspas = null;
      saida += c;
    } else if (c === "'" || c === '"') {
      aspas = c;
      saida += c;
    } else if (c === '?') {
      saida += `$${++n}`;
    } else {
      saida += c;
    }
  }
  return saida;
}

// SSL: o Supabase exige conexão criptografada.
//   DATABASE_SSL=false   desliga (só para um PostgreSQL local de desenvolvimento/testes)
//   DATABASE_SSL_CA      certificado do Supabase (texto PEM) para também validar o servidor (recomendado)
// O "sslmode" da URL é retirado porque o driver pg o interpreta de forma própria e ignoraria esta configuração.
function configuracaoDaConexao(url) {
  let connectionString = url;
  try {
    const u = new URL(url);
    u.searchParams.delete('sslmode');
    connectionString = u.toString();
  } catch { /* URL fora do padrão: usa como veio */ }

  let ssl;
  if (String(process.env.DATABASE_SSL).toLowerCase() === 'false') {
    ssl = false;
  } else if (process.env.DATABASE_SSL_CA) {
    ssl = { ca: process.env.DATABASE_SSL_CA.replace(/\\n/g, '\n'), rejectUnauthorized: true };
  } else {
    ssl = { rejectUnauthorized: false };
  }

  return {
    connectionString,
    ssl,
    max: Number(process.env.DATABASE_POOL_MAX) || 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000
  };
}

function criar(url) {
  const pool = new Pool(configuracaoDaConexao(url));
  // Erro numa conexão parada do pool (ex.: o banco reiniciou): só registra, o pool abre outra depois
  pool.on('error', (erro) => console.error('Conexão com o PostgreSQL perdida:', erro.message));

  // Funções sobre um "cliente" (pool ou conexão da transação)
  const sobre = (cliente) => ({
    async executar(sql, params = []) {
      const r = await cliente.query(converterParametros(sql), params);
      const primeira = r.rows && r.rows[0];
      // "lastID" vem do "RETURNING id_..." que os repositórios colocam nos INSERTs
      return { lastID: primeira ? Object.values(primeira)[0] : undefined, changes: r.rowCount };
    },
    async buscarUm(sql, params = []) {
      const r = await cliente.query(converterParametros(sql), params);
      return r.rows[0];
    },
    async buscarTodos(sql, params = []) {
      const r = await cliente.query(converterParametros(sql), params);
      return r.rows;
    },
    // SQL sem parâmetros e sem troca de "?" (usado pelas migrations, que podem ter "?" em comentários)
    async rodarScript(sql) {
      await cliente.query(sql);
    }
  });

  const direto = sobre(pool);

  // Roda várias operações como uma só (BEGIN/COMMIT). Erro dentro -> ROLLBACK e o erro continua subindo.
  // Cada transação usa uma conexão própria do pool.
  async function transacao(operacoes) {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      try {
        const resultado = await operacoes({ dialeto: 'postgres', emTransacao: true, ...sobre(cliente) });
        await cliente.query('COMMIT');
        return resultado;
      } catch (erro) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw erro;
      }
    } finally {
      cliente.release();
    }
  }

  // Aplica as migrations que ainda não foram aplicadas, em ordem (001_, 002_...), cada uma numa transação.
  // A tabela schema_migrations guarda quais já rodaram. Nada é apagado.
  async function migrar() {
    const arquivos = fs.readdirSync(PASTA_MIGRATIONS).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
    await transacao(async (tx) => {
      // Trava: se duas instâncias subirem juntas, a segunda espera a primeira terminar
      await tx.executar('SELECT pg_advisory_xact_lock(?)', [TRAVA_MIGRATIONS]);
      await tx.executar(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          versao TEXT PRIMARY KEY,
          aplicada_em TIMESTAMPTZ NOT NULL DEFAULT now()
        )`);
      const feitas = new Set((await tx.buscarTodos('SELECT versao FROM schema_migrations')).map((l) => l.versao));

      for (const arquivo of arquivos) {
        if (feitas.has(arquivo)) continue;
        const sql = fs.readFileSync(path.join(PASTA_MIGRATIONS, arquivo), 'utf8');
        await tx.rodarScript(sql);
        await tx.executar('INSERT INTO schema_migrations (versao) VALUES (?)', [arquivo]);
        console.log(`Migration aplicada: ${arquivo}`);
      }

      await criarAdminInicialSeNecessario(tx);
    });
  }

  async function preparar() {
    await direto.buscarUm('SELECT 1 AS ok');
    console.log('Conectado ao banco de dados PostgreSQL com sucesso.');
    await migrar();
  }

  return {
    dialeto: 'postgres',
    pronto: preparar(),
    ...direto,
    transacao,
    fechar: () => pool.end(),
    pool
  };
}

module.exports = { criar, converterParametros, configuracaoDaConexao };
