// Configuração do token de login (JWT). O segredo vem do .env (JWT_SECRET).
const { emProducao } = require('./ambiente');

const segredo = process.env.JWT_SECRET;

if (!segredo) {
  // em produção não sobe sem segredo próprio
  if (emProducao()) {
    throw new Error('Defina JWT_SECRET no arquivo .env antes de iniciar o servidor.');
  }
  console.warn('[AVISO] JWT_SECRET não definido no .env. Usando um segredo de DESENVOLVIMENTO (não use em produção).');
}

module.exports = {
  secret: segredo || 'estoqai_segredo_apenas_para_desenvolvimento',
  expiresIn: '8h'
};
