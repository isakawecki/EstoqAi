// Escolhe o banco de dados do sistema:
//   DATABASE_URL definida  -> PostgreSQL (produção: Supabase). Os dados ficam fora do Render e sobrevivem
//                             a reinícios, "sleep" do plano gratuito e novos deploys.
//   sem DATABASE_URL       -> SQLite em arquivo local (só desenvolvimento e testes automáticos).
// Em produção (NODE_ENV=production) o SQLite é recusado: o disco do Render gratuito é temporário e o
// arquivo do banco seria apagado (era exatamente isso que fazia os cadastros sumirem).
//
// As duas opções oferecem as mesmas funções, usadas pelos repositórios:
//   executar(sql, params)  -> { lastID, changes }
//   buscarUm(sql, params)  -> linha ou undefined
//   buscarTodos(sql, params) -> lista de linhas
//   transacao(async (tx) => { ... })  tudo ou nada
//   pronto  (Promise: o banco está pronto para uso)
require('dotenv').config();
const { emProducao } = require('../config/ambiente');

function abrir() {
  if (process.env.DATABASE_URL) {
    return require('./postgres').criar(process.env.DATABASE_URL);
  }
  if (emProducao()) {
    throw new Error('DATABASE_URL não definida. Em produção o EstoqAI precisa de um PostgreSQL externo '
      + '(o SQLite local seria apagado a cada reinício do servidor).');
  }
  return require('./sqlite');
}

const db = abrir();

db.pronto.catch((erro) => {
  console.error('Erro ao preparar o banco de dados:', erro.message);
  process.exit(1);
});

// Trava de linha para leituras que vão ser seguidas de alteração, dentro de uma transação.
// No PostgreSQL, várias requisições rodam ao mesmo tempo: "FOR UPDATE" faz a segunda saída do mesmo produto
// esperar a primeira terminar, para a conferência de estoque usar a quantidade certa.
// No SQLite não é preciso (os acessos já entram numa fila) e a sintaxe nem existe, então devolve ''.
//   alias: nome/apelido da tabela a travar (necessário quando a consulta tem LEFT JOIN)
db.trava = (conexao, alias) => {
  if (!conexao || !conexao.emTransacao || conexao.dialeto !== 'postgres') return '';
  return alias ? ` FOR UPDATE OF ${alias}` : ' FOR UPDATE';
};

module.exports = db;
