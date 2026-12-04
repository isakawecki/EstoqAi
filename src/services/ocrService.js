// Leitura da nota fiscal. A rota POST /api/notas-fiscais/leitura só chama lerNota().
//
// Entrada: caminho da imagem (JPG, PNG, WEBP ou PDF, que é convertido em imagem) e produtosAtivos (formato da API).
// Saída: { nomeSugerido, dadosNota, itens: [{ descricaoOriginal, quantidade, unidade, valorUnitario, certeza, avisos, produtoVinculado }] }
// certeza (0 a 100): o quanto a leitura acredita ter acertado o item (dadosNota.certeza: a nota inteira); null se não informada.
// dadosNota.leitura: 'ia' (Gemini) ou 'local' (Tesseract, quando a IA não está disponível).
// dadosNota.motivoSemIa: por que a IA não leu (desligada, chave, cota, sobrecarga, conexao, naoNota, erro); null se leu.
// Se a leitura falhar, lança um Error e o controller responde "Não foi possível ler a nota. Tente outra foto."
const { lerFoto } = require('./ocr/leitura');
const { vincularProduto } = require('./ocr/vinculo');

async function lerNota(caminhoDaImagem, produtosAtivos, opcoes = {}) {
  const nota = await lerFoto(caminhoDaImagem, opcoes);

  // Nada útil na foto (borrada, escura, sem nota): é erro, não uma nota vazia
  if (!nota.itens.length && !nota.cnpj && !nota.fornecedor) {
    throw new Error('A foto não tem uma nota legível.');
  }

  const nome = nota.fornecedor || 'Fornecedor não identificado';
  return {
    nomeSugerido: nota.cnpj ? `${nome} — CNPJ ${nota.cnpj}` : nome,
    dadosNota: {
      tipo: nota.tipo, numero: nota.numero, serie: nota.serie,
      chaveAcesso: nota.chaveAcesso, dataEmissao: nota.dataEmissao, avisos: nota.avisos,
      certeza: nota.certeza ?? null, leitura: nota.modo === 'gemini' ? 'ia' : 'local',
      motivoSemIa: nota.motivoSemIa ?? null
    },
    itens: nota.itens.map((item) => ({
      descricaoOriginal: item.descricaoOriginal,
      quantidade: item.quantidade,
      unidade: item.unidade,
      valorUnitario: item.valorUnitario,
      certeza: item.certeza ?? null,
      avisos: item.avisos,
      produtoVinculado: vincularProduto(item.descricaoOriginal, produtosAtivos)
    }))
  };
}

module.exports = { lerNota };
