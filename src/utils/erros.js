// Erros esperados (validação, regra de negócio, não encontrado). O controller responde com o status e a mensagem dele.
class ErroNegocio extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}

// Usado no catch dos controllers. Qualquer erro que não seja ErroNegocio vai para o terminal e o usuário recebe um 500 genérico.
function tratarErro(res, error, contexto = 'processar a requisição') {
  if (error instanceof ErroNegocio) {
    return res.status(error.status).json({ mensagem: error.message });
  }
  console.error(`Erro ao ${contexto}:`, error);
  return res.status(500).json({ mensagem: 'Erro interno do servidor. Tente novamente.' });
}

module.exports = { ErroNegocio, tratarErro };
