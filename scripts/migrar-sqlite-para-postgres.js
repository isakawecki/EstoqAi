// Copia os dados de um arquivo SQLite do EstoqAI para o PostgreSQL (DATABASE_URL).
// Use se você tiver um database.sqlite com dados que queira aproveitar (ex.: do seu computador).
// Os dados que estavam no Render gratuito NÃO podem ser recuperados: aquele disco é apagado a cada reinício.
//
// Uso:
//   DATABASE_URL="postgresql://..." node scripts/migrar-sqlite-para-postgres.js caminho/do/database.sqlite
//   (primeiro sem nada: só mostra o que seria copiado)  ...e depois com --confirmar para copiar de verdade.
//
// Segurança: só copia para um PostgreSQL VAZIO (no máximo com o administrador inicial criado automaticamente,
// sem nenhum registro ligado a ele, que é substituído pelos usuários do SQLite). Nada existente é sobrescrito.
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3');

// Ordem respeita as chaves estrangeiras (pais antes dos filhos)
const TABELAS = [
  ['usuarios', 'id_usuarios'],
  ['tentativas_recuperacao', null],
  ['chaves_recuperacao', null],
  ['produtos', 'id_produtos'],
  ['notas_fiscais', 'id_notas_fiscais'],
  ['itens_nota_fiscal', 'id_itens_nota_fiscal'],
  ['contadores', null],
  ['saidas', 'id_saidas'],
  ['itens_saida', 'id_itens_saida'],
  ['historico', 'id_historico'],
  ['atividades', 'id_atividades']
];

function lerTabela(origem, tabela) {
  return new Promise((ok, erro) => {
    origem.all(`SELECT * FROM ${tabela}`, (e, linhas) => {
      if (e && /no such table/.test(e.message)) return ok([]);
      return e ? erro(e) : ok(linhas);
    });
  });
}

async function main() {
  const arquivo = process.argv.slice(2).find((a) => !a.startsWith('--'));
  const confirmar = process.argv.includes('--confirmar');
  if (!process.env.DATABASE_URL) throw new Error('Defina DATABASE_URL (o PostgreSQL de destino).');
  if (!arquivo || !fs.existsSync(arquivo)) throw new Error('Informe o caminho de um arquivo .sqlite existente.');

  const origem = new sqlite3.Database(path.resolve(arquivo), sqlite3.OPEN_READONLY);
  const dados = {};
  for (const [tabela] of TABELAS) dados[tabela] = await lerTabela(origem, tabela);
  origem.close();

  console.log('Registros encontrados no SQLite:');
  for (const [tabela] of TABELAS) console.log(`  ${tabela.padEnd(24)} ${dados[tabela].length}`);

  const destino = require('../src/database/postgres').criar(process.env.DATABASE_URL);
  await destino.pronto; // cria as tabelas (migrations) se ainda não existirem

  try {
    await destino.transacao(async (tx) => {
      // Confere se o destino está vazio
      const ocupadas = [];
      for (const [tabela] of TABELAS) {
        const { total } = await tx.buscarUm(`SELECT COUNT(*) AS total FROM ${tabela}`);
        if (total > 0) ocupadas.push([tabela, total]);
      }
      const soAdminAutomatico = ocupadas.length === 1 && ocupadas[0][0] === 'usuarios' && ocupadas[0][1] === 1
        && (await tx.buscarUm("SELECT COUNT(*) AS total FROM usuarios WHERE nome = 'Administrador Inicial'")).total === 1;
      if (ocupadas.length && !soAdminAutomatico) {
        throw new Error(`O PostgreSQL já tem dados (${ocupadas.map(([t, n]) => `${t}: ${n}`).join(', ')}). `
          + 'Por segurança, a cópia só é feita para um banco vazio.');
      }
      if (!dados.usuarios.length) throw new Error('O SQLite não tem usuários: nada a migrar.');

      if (!confirmar) {
        console.log('\nSimulação concluída: nada foi gravado. Rode de novo com --confirmar para copiar.');
        return;
      }

      if (soAdminAutomatico) await tx.executar("DELETE FROM usuarios WHERE nome = 'Administrador Inicial'");

      for (const [tabela, colunaId] of TABELAS) {
        for (const linha of dados[tabela]) {
          const colunas = Object.keys(linha);
          await tx.executar(
            `INSERT INTO ${tabela} (${colunas.join(', ')}) VALUES (${colunas.map(() => '?').join(', ')})`,
            colunas.map((c) => linha[c])
          );
        }
        // Próximo id continua depois do maior id copiado
        if (colunaId) {
          await tx.buscarUm(
            `SELECT setval(pg_get_serial_sequence('${tabela}', '${colunaId}'), COALESCE(MAX(${colunaId}), 1), MAX(${colunaId}) IS NOT NULL) FROM ${tabela}`
          );
        }
      }
      console.log('\nCópia concluída com sucesso.');
    });
  } finally {
    await destino.fechar();
  }
}

main().catch((erro) => {
  console.error('Migração não realizada:', erro.message);
  process.exit(1);
});
