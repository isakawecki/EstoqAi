const bcrypt = require('bcryptjs');
const { emProducao } = require('../config/ambiente');

// Administrador inicial: criado UMA vez, só quando o banco ainda não tem nenhum Administrador.
// Com o banco persistente (PostgreSQL), isso acontece apenas no primeiro deploy.
//   ADMIN_EMAIL    e-mail do administrador inicial (padrão: admin@estoqai.com)
//   ADMIN_PASSWORD senha inicial. Em produção é obrigatória (não usamos senha conhecida em produção);
//                  fora de produção, se faltar, usa "admin123" (desenvolvimento e testes).
function dadosDoAdminInicial() {
  const email = String(process.env.ADMIN_EMAIL || 'admin@estoqai.com').trim();
  let senha = process.env.ADMIN_PASSWORD;
  if (!senha) {
    if (emProducao()) return null;
    senha = 'admin123';
  }
  return { email, senha };
}

// conexao: { buscarUm, executar } (pode ser a conexão de uma transação)
async function criarAdminInicialSeNecessario(conexao) {
  const admins = await conexao.buscarUm("SELECT COUNT(*) AS total FROM usuarios WHERE perfil = 'Administrador'");
  if (Number(admins.total) > 0) return false;

  const dados = dadosDoAdminInicial();
  if (!dados) {
    console.warn('[AVISO] Nenhum Administrador no banco e ADMIN_PASSWORD não definida. '
      + 'Defina ADMIN_PASSWORD (e, se quiser, ADMIN_EMAIL) nas variáveis de ambiente e reinicie o servidor.');
    return false;
  }

  await conexao.executar(
    `INSERT INTO usuarios (nome, email, senha, data_nascimento, perfil, ativo)
     VALUES (?, ?, ?, ?, ?, 1)`,
    ['Administrador Inicial', dados.email, bcrypt.hashSync(dados.senha, 10), '1990-01-01', 'Administrador']
  );
  // A senha nunca vai para o log em produção
  console.log(emProducao()
    ? `Admin inicial criado: ${dados.email} (senha definida em ADMIN_PASSWORD)`
    : `Admin inicial criado: ${dados.email} / ${dados.senha}`);
  return true;
}

module.exports = { criarAdminInicialSeNecessario, dadosDoAdminInicial };
