// Lê uma foto de nota. Primeiro o Gemini (IA, plano gratuito); se ele não estiver disponível
// (sem chave, sem internet ou cota do dia esgotada), a leitura local com o Tesseract.
// No Tesseract, tenta algumas preparações da imagem e fica com a que rendeu mais dados;
// na DANFE (folha A4) a leitura é refeita sem as linhas das tabelas, que atrapalham o OCR.
// PDF: cada página vira imagem e é lida como foto (as páginas vão juntas numa única requisição à IA).
const { preparar, removerLinhas } = require('./imagem');
const { ler } = require('./leitor');
const { extrairNota } = require('./extrator');
const gemini = require('./gemini');
const { paginasDoPdf, ehPdf } = require('./pdf');

const MODOS = ['normal', 'local', 'contraste', 'binario'];
const TEMPO_MAXIMO_MS = 20000; // depois disso não tenta outra preparação da imagem

// Nota de 0 a 12 de quanto da nota foi entendido (usada para escolher a melhor tentativa)
function pontuar(nota) {
  let pontos = 0;
  if (nota.cnpj) pontos += 2;
  if (nota.fornecedor) pontos += 1;
  if (nota.numero) pontos += 1;
  if (nota.itens.length) pontos += 3;
  const limpos = nota.itens.filter((i) => !i.avisos.length).length;
  pontos += nota.itens.length ? 3 * (limpos / nota.itens.length) : 0;
  if (nota.cnpj && !nota.avisos.some((a) => /dígito verificador/.test(a))) pontos += 1;
  return pontos;
}

async function lerNotaDaImagem(imagem, modo) {
  const leitura = await ler(imagem);
  let nota = extrairNota(leitura);
  nota.textoBruto = leitura.texto;
  nota.confianca = leitura.confianca;
  if (nota.tipo === 'danfe') {
    const outra = await ler(await removerLinhas(imagem));
    const segunda = extrairNota(outra);
    if (pontuar(segunda) >= pontuar(nota)) {
      segunda.textoBruto = nota.textoBruto;
      segunda.confianca = outra.confianca;
      nota = segunda;
    }
  }
  nota.pontos = pontuar(nota);
  nota.modo = modo;
  return nota;
}

async function lerComTesseract(caminho) {
  let melhor = null;
  let ultimoErro = null;
  const inicio = Date.now();
  for (const modo of MODOS) {
    if (melhor && Date.now() - inicio > TEMPO_MAXIMO_MS) break;
    try {
      const nota = await lerNotaDaImagem(await preparar(caminho, modo), modo);
      if (!melhor || nota.pontos > melhor.pontos) melhor = nota;
      if (nota.pontos >= 10.5) break;
    } catch (erro) {
      ultimoErro = erro;
    }
  }
  if (!melhor && ultimoErro) console.warn('Tesseract falhou:', ultimoErro.message);
  return melhor;
}

// Na leitura local, a certeza é a confiança que o próprio Tesseract informa (0 a 100) para o texto da foto
function aplicarCertezaDoTesseract(nota, motivo) {
  const certeza = Math.max(0, Math.min(100, Math.round(nota.confianca ?? 0)));
  nota.certeza = certeza;
  for (const item of nota.itens) item.certeza = certeza;
  const porque = gemini.MOTIVOS[motivo] || gemini.MOTIVOS.erro;
  nota.avisos.unshift(`${porque} A nota foi lida no modo simples, no próprio computador, que erra mais: confira os itens com atenção.`);
  nota.motivoSemIa = motivo || 'erro';
  return nota;
}

// Leitura local de várias páginas: cabeçalho da primeira página que tiver um, itens de todas
async function lerPaginasComTesseract(paginas) {
  const lidas = [];
  for (const pagina of paginas) {
    const nota = await lerComTesseract(pagina);
    if (nota) lidas.push(nota);
  }
  if (!lidas.length) return null;
  const nota = lidas.find((n) => n.cnpj || n.fornecedor) || lidas[0];
  nota.itens = lidas.flatMap((n) => n.itens);
  nota.confianca = lidas.reduce((s, n) => s + (n.confianca ?? 0), 0) / lidas.length;
  nota.pontos = pontuar(nota);
  return nota;
}

async function lerFoto(caminho, opcoes = {}) {
  const paginas = ehPdf(caminho) ? await paginasDoPdf(caminho) : [caminho];
  const { nota: ia, motivo } = await gemini.lerComGeminiDetalhado(paginas.length === 1 ? paginas[0] : paginas, opcoes);
  if (ia) {
    ia.pontos = pontuar(ia);
    ia.modo = 'gemini';
    return ia;
  }
  const tesseract = paginas.length === 1 ? await lerComTesseract(paginas[0]) : await lerPaginasComTesseract(paginas);
  if (!tesseract) throw new Error('Não foi possível ler a imagem.');
  return aplicarCertezaDoTesseract(tesseract, motivo);
}

module.exports = { lerFoto, pontuar };
