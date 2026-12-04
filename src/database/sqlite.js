// Banco SQLite: usado SÓ em desenvolvimento local e nos testes automáticos.
// Em produção o sistema usa PostgreSQL (veja postgres.js e db.js), porque o disco do Render gratuito é apagado
// a cada reinício/novo deploy e o arquivo .sqlite seria perdido.
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { criarAdminInicialSeNecessario } = require('./adminInicial');

// O caminho do banco pode ser trocado por DB_PATH (os testes automáticos usam um banco temporário)
const dbPath = process.env.DB_PATH || path.resolve(__dirname, 'database.sqlite');

const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Erro ao conectar ao banco SQLite:', err.message);
  } else {
    console.log('Conectado ao banco de dados SQLite com sucesso.');
  }
});

// Funções que devolvem Promise, para usar async/await com o sqlite3 (que trabalha com callbacks)

// Os repositórios escrevem "INSERT ... RETURNING id" (necessário no PostgreSQL).
// No SQLite o id vem de this.lastID, então o RETURNING final é retirado.
const semReturning = (sql) => sql.replace(/\s+RETURNING\s+\w+\s*$/i, '');

// Executa INSERT/UPDATE/DELETE. Devolve { lastID, changes }
const rodar = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.run(semReturning(sql), params, function (err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });

// Devolve uma única linha (ou undefined)
const buscarUmDireto = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
  });

// Devolve todas as linhas
const buscarTodosDireto = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });

// O sistema usa uma conexão só, então os acessos entram numa fila. Assim o comando de uma requisição
// não cai no meio da transação de outra.
let fila = Promise.resolve();

// Espera a vez e devolve a função "liberar", que precisa ser chamada ao terminar
function esperarAVez() {
  let liberar;
  const minhaVez = new Promise((resolve) => { liberar = resolve; });
  const anterior = fila;
  fila = anterior.then(() => minhaVez);
  return anterior.then(() => liberar);
}

// Versões "com fila" das funções acima (é o que os repositórios usam no dia a dia)
async function executar(sql, params = []) {
  const liberar = await esperarAVez();
  try { return await rodar(sql, params); } finally { liberar(); }
}
async function buscarUm(sql, params = []) {
  const liberar = await esperarAVez();
  try { return await buscarUmDireto(sql, params); } finally { liberar(); }
}
async function buscarTodos(sql, params = []) {
  const liberar = await esperarAVez();
  try { return await buscarTodosDireto(sql, params); } finally { liberar(); }
}

// Conexão usada dentro de uma transação: mesmas funções, mas sem pedir a vez de novo
// (a transação já está com a fila "reservada").
const conexaoDaTransacao = { dialeto: 'sqlite', emTransacao: true, executar: rodar, buscarUm: buscarUmDireto, buscarTodos: buscarTodosDireto };

// Roda várias operações como uma só: ou todas dão certo, ou nenhuma é gravada.
// Uso:  await db.transacao(async (tx) => { await repo.algo(..., tx); await repo.outraCoisa(..., tx); });
// Se qualquer erro acontecer dentro da função, tudo é desfeito (ROLLBACK) e o erro continua subindo.
async function transacao(operacoes) {
  const liberar = await esperarAVez();
  try {
    await rodar('BEGIN TRANSACTION');
    try {
      const resultado = await operacoes(conexaoDaTransacao);
      await rodar('COMMIT');
      return resultado;
    } catch (erro) {
      await rodar('ROLLBACK');
      throw erro;
    }
  } finally {
    liberar();
  }
}

// Tabelas do banco. A quantidade em estoque fica no próprio produto.
async function criarTabelas() {
  // Ativa o suporte nativo a Foreign Keys no SQLite
  await rodar('PRAGMA foreign_keys = ON;');

  // 1. Tabela usuarios
  await rodar(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id_usuarios INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      senha TEXT NOT NULL,
      data_nascimento TEXT,
      perfil TEXT NOT NULL CHECK(perfil IN ('Administrador', 'Operador', 'Visualizador')),
      ativo INTEGER NOT NULL DEFAULT 1,
      data_cadastro TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 2. Recuperação de senha: quantas vezes cada e-mail já errou os dados (limite: 3)
  //    O e-mail é guardado mesmo quando não existe no sistema, para não revelar quem tem cadastro.
  await rodar(`
    CREATE TABLE IF NOT EXISTS tentativas_recuperacao (
      email TEXT PRIMARY KEY,
      tentativas INTEGER NOT NULL DEFAULT 0
    )
  `);

  // 3. Recuperação de senha: chave temporária entregue depois que os dados conferem
  await rodar(`
    CREATE TABLE IF NOT EXISTS chaves_recuperacao (
      chave TEXT PRIMARY KEY,
      id_usuarios INTEGER NOT NULL,
      expira_em TEXT NOT NULL,
      FOREIGN KEY (id_usuarios) REFERENCES usuarios(id_usuarios)
    )
  `);

  // 4. Tabela produtos (a quantidade em estoque fica aqui, sem lotes)
  await rodar(`
    CREATE TABLE IF NOT EXISTS produtos (
      id_produtos INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      descricao TEXT DEFAULT '',
      codigo_barras TEXT UNIQUE NOT NULL,
      categoria TEXT NOT NULL DEFAULT '',
      unidade TEXT NOT NULL,
      quantidade INTEGER NOT NULL DEFAULT 0 CHECK(quantidade >= 0),
      palavras_chave TEXT DEFAULT '',
      limite_estoque_baixo INTEGER NOT NULL DEFAULT 0,
      ativo INTEGER NOT NULL DEFAULT 1,
      data_cadastro TEXT NOT NULL
    )
  `);

  // 5. Tabela notas fiscais
  //    nome = texto confirmado pelo usuário (ex.: "Fornecedora Ltda — CNPJ 12.345.678/0001-90").
  //    numero, serie, chave_acesso e data_emissao são opcionais: a leitura por IA nem sempre acha.
  //    finalizada = 0 -> entrada ainda em andamento (rascunho): nada foi somado ao estoque nem criado.
  //    finalizada = 1 -> entrada concluída: tudo foi gravado de uma vez, na chamada /finalizar.
  await rodar(`
    CREATE TABLE IF NOT EXISTS notas_fiscais (
      id_notas_fiscais INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      numero INTEGER,
      serie INTEGER,
      chave_acesso TEXT UNIQUE,
      fornecedor TEXT,
      cnpj_fornecedor TEXT,
      data_emissao TEXT,
      arquivo TEXT,
      finalizada INTEGER NOT NULL DEFAULT 0,
      data_cadastro TEXT NOT NULL,
      id_usuarios INTEGER,
      FOREIGN KEY (id_usuarios) REFERENCES usuarios(id_usuarios)
    )
  `);

  // 6. Tabela itens nota fiscal
  //    id_item_leitura = número do item na leitura da IA (1, 2, 3...). O frontend usa esse número
  //    para dizer de qual item da nota está cadastrando um produto novo.
  //    As colunas "novo_*" guardam, enquanto a nota é rascunho, os dados do produto novo que o usuário
  //    preencheu (e o código de barras já reservado para a etiqueta). O produto de verdade só é criado
  //    na finalização.
  await rodar(`
    CREATE TABLE IF NOT EXISTS itens_nota_fiscal (
      id_itens_nota_fiscal INTEGER PRIMARY KEY AUTOINCREMENT,
      id_item_leitura INTEGER,
      unidade TEXT NOT NULL,
      quantidade INTEGER NOT NULL,
      descricao_original TEXT,
      valor_unitario REAL DEFAULT 0,
      id_produtos INTEGER,
      novo_codigo_barras TEXT,
      novo_categoria TEXT,
      novo_descricao TEXT,
      novo_palavras_chave TEXT,
      novo_limite_estoque_baixo INTEGER,
      id_notas_fiscais INTEGER NOT NULL,
      FOREIGN KEY (id_produtos) REFERENCES produtos(id_produtos),
      FOREIGN KEY (id_notas_fiscais) REFERENCES notas_fiscais(id_notas_fiscais) ON DELETE CASCADE
    )
  `);

  // Contadores simples. Hoje só guarda o último número usado nos códigos de barras dos produtos.
  await rodar(`
    CREATE TABLE IF NOT EXISTS contadores (
      nome TEXT PRIMARY KEY,
      valor INTEGER NOT NULL
    )
  `);

  // 7. Tabela saidas (uma saída pode ter vários produtos)
  await rodar(`
    CREATE TABLE IF NOT EXISTS saidas (
      id_saidas INTEGER PRIMARY KEY AUTOINCREMENT,
      descricao TEXT DEFAULT '',
      data_cadastro TEXT NOT NULL,
      id_usuarios INTEGER NOT NULL,
      FOREIGN KEY (id_usuarios) REFERENCES usuarios(id_usuarios)
    )
  `);

  await rodar(`
    CREATE TABLE IF NOT EXISTS itens_saida (
      id_itens_saida INTEGER PRIMARY KEY AUTOINCREMENT,
      id_saidas INTEGER NOT NULL,
      id_produtos INTEGER NOT NULL,
      quantidade INTEGER NOT NULL CHECK(quantidade >= 1),
      FOREIGN KEY (id_saidas) REFERENCES saidas(id_saidas) ON DELETE CASCADE,
      FOREIGN KEY (id_produtos) REFERENCES produtos(id_produtos)
    )
  `);

  // 8. Tabela historico (Auditoria): quem fez o quê, onde, e como ficou (antes/depois)
  await rodar(`
    CREATE TABLE IF NOT EXISTS historico (
      id_historico INTEGER PRIMARY KEY AUTOINCREMENT,
      data_hora TEXT NOT NULL,
      acao TEXT NOT NULL,
      setor TEXT NOT NULL,
      detalhes TEXT DEFAULT '',
      antes TEXT DEFAULT '—',
      depois TEXT DEFAULT '—',
      id_usuarios INTEGER NOT NULL,
      FOREIGN KEY (id_usuarios) REFERENCES usuarios(id_usuarios)
    )
  `);

  // 9. Tabela atividades: frases curtas para a "atividade recente" do dashboard
  await rodar(`
    CREATE TABLE IF NOT EXISTS atividades (
      id_atividades INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo TEXT NOT NULL CHECK(tipo IN ('entrada', 'saida')),
      texto TEXT NOT NULL,
      data_hora TEXT NOT NULL
    )
  `);

  // Administrador inicial (só quando não existe nenhum)
  await criarAdminInicialSeNecessario({ buscarUm: buscarUmDireto, executar: rodar });
}

// "pronto" é uma Promise: o servidor só começa a atender depois que as tabelas existirem
const pronto = criarTabelas();

// Fecha a conexão (usado em testes e no desligamento do servidor)
const fechar = () => new Promise((resolve) => db.close(() => resolve()));

module.exports = {
  dialeto: 'sqlite',
  pronto,
  executar,
  buscarUm,
  buscarTodos,
  transacao,
  fechar,
  // conexão crua do sqlite3 (só para scripts de manutenção)
  bruto: db
};
