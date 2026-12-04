// PDF enviado no lugar da foto: cada página vira uma imagem e é lida como foto (nunca usa o texto embutido do PDF).
const fs = require('fs/promises');

const MAXIMO_DE_PAGINAS = 4; // DANFE costuma ter 1 ou 2 folhas; acima disso é provável que não seja uma nota
const ESCALA = 2.5; // ~180 dpi: o suficiente para ler letras pequenas da DANFE

// Devolve as páginas como imagens PNG (Buffer), na ordem do documento
async function paginasDoPdf(caminho) {
  const { pdf } = await import('pdf-to-img');
  const documento = await pdf(await fs.readFile(caminho), { scale: ESCALA });
  const paginas = [];
  for await (const imagem of documento) {
    paginas.push(Buffer.from(imagem));
    if (paginas.length >= MAXIMO_DE_PAGINAS) break;
  }
  if (!paginas.length) throw new Error('O PDF não tem páginas.');
  return paginas;
}

const ehPdf = (caminho) => typeof caminho === 'string' && /\.pdf$/i.test(caminho);

module.exports = { paginasDoPdf, ehPdf };
