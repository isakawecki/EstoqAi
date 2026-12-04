// Prepara a foto para o Tesseract: corrige a rotação, isola a folha, aumenta e realça o texto
const sharp = require('sharp');

const LARGURA_ALVO = 2200;
const LARGURA_MAXIMA = 3000;

// Limiar de Otsu sobre o histograma de 256 tons de cinza
function limiarOtsu(histograma, total) {
  let soma = 0;
  for (let i = 0; i < 256; i++) soma += i * histograma[i];
  let somaFundo = 0, pesoFundo = 0, melhor = 0, limiar = 127;
  for (let i = 0; i < 256; i++) {
    pesoFundo += histograma[i];
    if (!pesoFundo) continue;
    const pesoFrente = total - pesoFundo;
    if (!pesoFrente) break;
    somaFundo += i * histograma[i];
    const variancia = pesoFundo * pesoFrente * (somaFundo / pesoFundo - (soma - somaFundo) / pesoFrente) ** 2;
    if (variancia > melhor) { melhor = variancia; limiar = i; }
  }
  return limiar;
}

// Foto de cupom feita sobre mesa escura: acha a região clara (a folha) e corta o resto
async function recortarFolha(buffer) {
  const { data, info } = await sharp(buffer).resize({ width: 240, withoutEnlargement: false }).raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const histograma = new Array(256).fill(0);
  for (let i = 0; i < data.length; i++) histograma[data[i]]++;
  const limiar = limiarOtsu(histograma, data.length);
  const corte = limiar * 0.75; // a folha fotografada costuma ter sombra, então o corte é mais folgado
  const claros = (x, y) => data[y * width + x] > corte;
  // Só vale cortar se as bordas da imagem forem escuras (senão a foto já é a folha inteira)
  let bordaEscura = 0, bordaTotal = 0;
  for (let x = 0; x < width; x++) for (const y of [0, height - 1]) { bordaTotal++; if (!claros(x, y)) bordaEscura++; }
  for (let y = 0; y < height; y++) for (const x of [0, width - 1]) { bordaTotal++; if (!claros(x, y)) bordaEscura++; }
  if (bordaEscura / bordaTotal < 0.35) return buffer;
  // Colunas e linhas com bastante pixel claro (ignora ruído isolado)
  const colunas = new Array(width).fill(0), linhas = new Array(height).fill(0);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (claros(x, y)) { colunas[x]++; linhas[y]++; }
  const primeiro = (v, minimo) => v.findIndex((n) => n >= minimo);
  const ultimo = (v, minimo) => v.length - 1 - [...v].reverse().findIndex((n) => n >= minimo);
  const x1 = primeiro(colunas, height * 0.12), x2 = ultimo(colunas, height * 0.12);
  const y1 = primeiro(linhas, width * 0.12), y2 = ultimo(linhas, width * 0.12);
  if (x1 < 0 || y1 < 0 || x2 - x1 < width * 0.25 || y2 - y1 < height * 0.25) return buffer;
  const meta = await sharp(buffer).metadata();
  const fx = meta.width / width, fy = meta.height / height;
  const margemX = 0.03, margemY = 0.08; // a ponta de cima do cupom costuma sair escura na foto
  const esquerda = Math.max(0, Math.floor((x1 / width - margemX) * meta.width));
  const topo = Math.max(0, Math.floor((y1 / height - margemY) * meta.height));
  const largura = Math.min(meta.width - esquerda, Math.ceil(((x2 - x1 + 1) / width + 2 * margemX) * meta.width));
  const altura = Math.min(meta.height - topo, Math.ceil(((y2 - y1 + 1) / height + 2 * margemY) * meta.height));
  return sharp(buffer).extract({ left: esquerda, top: topo, width: largura, height: altura }).toBuffer();
}

// Divide a imagem pelo seu próprio fundo desfocado: o papel fica branco em toda a foto e o texto, preto,
// mesmo com sombra ou iluminação desigual
async function fundoUniforme(buffer) {
  const base = sharp(buffer).grayscale();
  const { data, info } = await base.raw().toBuffer({ resolveWithObject: true });
  const fundo = await sharp(buffer).grayscale().blur(Math.max(15, info.width / 70)).raw().toBuffer();
  const saida = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) {
    const f = Math.max(fundo[i], 1);
    saida[i] = Math.max(0, Math.min(255, Math.round((data[i] / f) * 235)));
  }
  return sharp(saida, { raw: { width: info.width, height: info.height, channels: 1 } }).normalize().sharpen().png().toBuffer();
}

// modo: 'normal' | 'local' (tira sombras e fundo irregular) | 'contraste' (fotos escuras) | 'binario' (texto fraco)
async function preparar(origem, modo = 'normal') {
  let buffer = await sharp(origem).rotate().flatten({ background: '#ffffff' }).png().toBuffer();
  if (modo !== 'normal') buffer = await recortarFolha(buffer);
  const meta = await sharp(buffer).metadata();
  const largura = Math.min(LARGURA_MAXIMA, Math.max(LARGURA_ALVO, meta.width));
  let img = sharp(buffer).grayscale().resize({ width: largura, kernel: 'lanczos3' });
  if (modo === 'local') return fundoUniforme(await img.png().toBuffer());
  if (modo === 'contraste') img = img.clahe({ width: 64, height: 64, maxSlope: 3 }).normalize();
  else if (modo === 'binario') img = img.normalize().sharpen({ sigma: 1.2 }).threshold(150);
  else img = img.normalize();
  return img.sharpen().png().toBuffer();
}

// Apaga as linhas das tabelas da DANFE: o Tesseract se confunde quando o texto está encostado em bordas
async function removerLinhas(buffer) {
  const { data, info } = await sharp(buffer).grayscale().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const histograma = new Array(256).fill(0);
  for (let i = 0; i < data.length; i++) histograma[data[i]]++;
  const limiar = Math.min(200, limiarOtsu(histograma, data.length));
  const escuro = (i) => data[i] < limiar;
  const saida = Buffer.from(data);
  const minimoH = Math.round(width * 0.04), minimoV = Math.round(width * 0.03);
  // linhas horizontais: sequências escuras longas
  for (let y = 0; y < height; y++) {
    let x = 0;
    while (x < width) {
      if (!escuro(y * width + x)) { x++; continue; }
      let fim = x;
      while (fim < width && escuro(y * width + fim)) fim++;
      if (fim - x >= minimoH) for (let k = x; k < fim; k++) saida[y * width + k] = 255;
      x = fim;
    }
  }
  // linhas verticais
  for (let x = 0; x < width; x++) {
    let y = 0;
    while (y < height) {
      if (!escuro(y * width + x)) { y++; continue; }
      let fim = y;
      while (fim < height && escuro(fim * width + x)) fim++;
      if (fim - y >= minimoV) for (let k = y; k < fim; k++) saida[k * width + x] = 255;
      y = fim;
    }
  }
  return sharp(saida, { raw: { width, height, channels: 1 } }).png().toBuffer();
}

module.exports = { preparar, removerLinhas };
