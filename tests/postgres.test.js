// Testes específicos do PostgreSQL (rodam só com: npm run test:pg).
// Conferem migrations idempotentes, persistência entre "reinícios" (nova conexão), admin criado uma única vez
// e consistência do estoque com movimentações simultâneas.
const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.DATABASE_URL) {
  test('PostgreSQL não configurado (DATABASE_URL ausente)', { skip: true }, () => {});
} else {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'segredo-de-teste';
  const postgres = require('../src/database/postgres');

  test('converte "?" em $1, $2... sem mexer em textos entre aspas', () => {
    assert.equal(
      postgres.converterParametros("SELECT * FROM t WHERE a = ? AND b = '?' AND c = ?"),
      "SELECT * FROM t WHERE a = $1 AND b = '?' AND c = $2"
    );
  });

  test('migrations são idempotentes, os dados sobrevivem a um "reinício" e o admin não é recriado', async () => {
    // 1º "boot"
    let db = postgres.criar(process.env.DATABASE_URL);
    await db.pronto;
    await db.executar("INSERT INTO contadores (nome, valor) VALUES ('teste_persistencia', 42) ON CONFLICT (nome) DO NOTHING");
    const adminsAntes = await db.buscarUm("SELECT COUNT(*) AS total FROM usuarios WHERE perfil = 'Administrador'");
    await db.fechar();

    // 2º "boot": nova conexão, migrations rodam de novo (sem efeito) e os dados continuam lá
    db = postgres.criar(process.env.DATABASE_URL);
    await db.pronto;
    const linha = await db.buscarUm("SELECT valor FROM contadores WHERE nome = 'teste_persistencia'");
    assert.equal(linha.valor, 42);
    const adminsDepois = await db.buscarUm("SELECT COUNT(*) AS total FROM usuarios WHERE perfil = 'Administrador'");
    assert.equal(typeof adminsDepois.total, 'number');
    assert.equal(adminsDepois.total, adminsAntes.total);
    const migrations = await db.buscarTodos('SELECT versao FROM schema_migrations');
    assert.ok(migrations.some((m) => m.versao === '001_schema_inicial.sql'));
    await db.executar("DELETE FROM contadores WHERE nome = 'teste_persistencia'");
    await db.fechar();
  });

  test('saídas simultâneas do mesmo produto nunca deixam o estoque negativo', async () => {
    const db = postgres.criar(process.env.DATABASE_URL);
    await db.pronto;
    const produto = await db.executar(
      `INSERT INTO produtos (nome, codigo_barras, categoria, unidade, quantidade, data_cadastro)
       VALUES ('Concorrência', 'TESTE-CONC-1', 'x', 'un', 5, '2026-01-01') RETURNING id_produtos`
    );
    const id = produto.lastID;

    // 10 "requisições" ao mesmo tempo tentando tirar 1 unidade cada, com conferência antes de baixar
    const tentativas = Array.from({ length: 10 }, () => db.transacao(async (tx) => {
      const p = await tx.buscarUm('SELECT * FROM produtos WHERE id_produtos = ? FOR UPDATE', [id]);
      if (p.quantidade < 1) return false;
      await new Promise((ok) => setTimeout(ok, 5));
      await tx.executar('UPDATE produtos SET quantidade = quantidade - 1 WHERE id_produtos = ?', [id]);
      return true;
    }));
    const resultados = await Promise.all(tentativas);
    assert.equal(resultados.filter(Boolean).length, 5);
    const final = await db.buscarUm('SELECT quantidade FROM produtos WHERE id_produtos = ?', [id]);
    assert.equal(final.quantidade, 0);
    await db.executar('DELETE FROM produtos WHERE id_produtos = ?', [id]);
    await db.fechar();
  });

  test('RLS ligado: um papel de fora (como o "anon" do Supabase) não lê nenhuma tabela', async () => {
    const db = postgres.criar(process.env.DATABASE_URL);
    await db.pronto;
    const semRls = await db.buscarTodos(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`
    );
    assert.deepEqual(semRls, [], 'todas as tabelas precisam de RLS');

    await db.transacao(async (tx) => {
      await tx.rodarScript(`
        DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon_teste') THEN CREATE ROLE anon_teste; END IF; END $$;
        GRANT USAGE ON SCHEMA public TO anon_teste;
        GRANT SELECT ON usuarios TO anon_teste;
        SET LOCAL ROLE anon_teste;`);
      const linhas = await tx.buscarTodos('SELECT * FROM usuarios');
      assert.equal(linhas.length, 0, 'papel externo não pode ver usuários');
      throw Object.assign(new Error('desfaz'), { desfazer: true });
    }).catch((e) => { if (!e.desfazer) throw e; });
    // o backend (dono das tabelas) continua enxergando tudo
    assert.ok((await db.buscarUm('SELECT COUNT(*) AS total FROM usuarios')).total >= 1);
    await db.fechar();
  });
}
