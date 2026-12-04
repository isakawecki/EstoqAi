// Tesseract (tesseract.js) rodando dentro do backend. O idioma português vem do pacote
// @tesseract.js-data/por, então não precisa de internet para ler uma nota.
const path = require('path');
const { createWorker, PSM } = require('tesseract.js');

const PASTA_IDIOMA = path.dirname(require.resolve('@tesseract.js-data/por/package.json')) + '/4.0.0_best_int';

let trabalhador = null;
let fila = Promise.resolve();

async function obterTrabalhador() {
  if (!trabalhador) {
    trabalhador = createWorker('por', 1, { langPath: PASTA_IDIOMA, gzip: true, cacheMethod: 'none' });
  }
  return trabalhador;
}

// Junta as palavras do TSV em linhas, cada uma com a posição na imagem
function montarLinhas(tsv) {
  const mapa = new Map();
  for (const l of tsv.split('\n')) {
    const c = l.split('\t');
    if (c.length < 12 || c[0] !== '5') continue;
    const texto = c.slice(11).join('\t').trim();
    if (!texto) continue;
    const chave = `${c[2]}-${c[3]}-${c[4]}`;
    const palavra = { texto, x: +c[6], y: +c[7], w: +c[8], h: +c[9], conf: +c[10] };
    if (!mapa.has(chave)) mapa.set(chave, []);
    mapa.get(chave).push(palavra);
  }
  return [...mapa.values()].map((palavras) => {
    const x = Math.min(...palavras.map((p) => p.x));
    const y = Math.min(...palavras.map((p) => p.y));
    const x2 = Math.max(...palavras.map((p) => p.x + p.w));
    const y2 = Math.max(...palavras.map((p) => p.y + p.h));
    return { texto: palavras.map((p) => p.texto).join(' '), palavras, x, y, w: x2 - x, h: y2 - y };
  }).sort((a, b) => a.y - b.y || a.x - b.x);
}

// Lê uma imagem (Buffer) como página inteira.
// As leituras entram numa fila: o mesmo trabalhador não pode processar duas imagens ao mesmo tempo.
function ler(imagem) {
  const tarefa = fila.then(async () => {
    const w = await obterTrabalhador();
    await w.setParameters({
      tessedit_pageseg_mode: PSM.AUTO,
      preserve_interword_spaces: '1'
    });
    const { data } = await w.recognize(imagem, {}, { text: true, tsv: true });
    return { texto: data.text, linhas: montarLinhas(data.tsv || ''), confianca: data.confidence };
  });
  fila = tarefa.catch(() => {});
  return tarefa;
}

async function encerrar() {
  if (trabalhador) {
    const w = await trabalhador;
    trabalhador = null;
    await w.terminate();
  }
}

module.exports = { ler, encerrar };
