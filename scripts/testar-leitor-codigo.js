// Testa o leitor de código de barras (o mesmo @zxing que o frontend usa) com imagens degradadas,
// simulando câmeras ruins: desfoque, brilho, rotação, tamanho pequeno e ruído.
// Uso: npm run test:codigo
const JsBarcode = require('jsbarcode');
const { DOMImplementation, XMLSerializer } = require('@xmldom/xmldom');
const sharp = require('sharp');
const { MultiFormatReader, BarcodeFormat, DecodeHintType, RGBLuminanceSource, BinaryBitmap, HybridBinarizer } = require('@zxing/library');

// Mesmos formatos que o BrowserMultiFormatReader aceita por padrão; códigos do sistema são "20" + 8 dígitos (Code 128)
const CODIGOS = [
  { formato: 'CODE128', valor: '2000000042' },
  { formato: 'EAN13', valor: '7891000100103' }
];

function svgDoCodigo(formato, valor) {
  const doc = new DOMImplementation().createDocument('http://www.w3.org/2000/svg', 'svg', null);
  const svg = doc.documentElement;
  JsBarcode(svg, valor, { xmlDocument: doc, format: formato, width: 3, height: 120, displayValue: true, margin: 30, background: '#ffffff' });
  return new XMLSerializer().serializeToString(svg);
}

async function decodificar(png) {
  const { data, info } = await sharp(png).grayscale().raw().toBuffer({ resolveWithObject: true });
  const dicas = new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.EAN_13]], [DecodeHintType.TRY_HARDER, true]]);
  const leitor = new MultiFormatReader();
  leitor.setHints(dicas);
  try {
    const fonte = new RGBLuminanceSource(new Uint8ClampedArray(data), info.width, info.height);
    return leitor.decode(new BinaryBitmap(new HybridBinarizer(fonte))).getText();
  } catch { return null; }
}

// Cada condição recebe a imagem base e devolve a imagem degradada
const CONDICOES = {
  'normal': (s) => s,
  'desfoque leve': (s) => s.blur(1.5),
  'desfoque forte': (s) => s.blur(4),
  'pouca luz': (s) => s.linear(0.35, 0),
  'muita luz': (s) => s.linear(1, 90),
  'baixo contraste': (s) => s.linear(0.4, 110),
  'girado 5°': (s) => s.rotate(5, { background: '#fff' }),
  'girado 15°': (s) => s.rotate(15, { background: '#fff' }),
  'girado 90°': (s) => s.rotate(90, { background: '#fff' }),
  'pequeno (1/3)': (s, w) => s.resize(Math.round(w / 3)),
  'pequeno (1/5)': (s, w) => s.resize(Math.round(w / 5)),
  'cortado nas pontas': (s, w, h) => s.extract({ left: Math.round(w * 0.02), top: 0, width: Math.round(w * 0.96), height: h }),
  'ruído': async (s, w, h) => {
    const base = await s.raw().toBuffer();
    const canais = base.length / (w * h);
    for (let i = 0; i < base.length; i++) base[i] = Math.max(0, Math.min(255, base[i] + (Math.random() - 0.5) * 120));
    return sharp(base, { raw: { width: w, height: h, channels: canais } });
  }
};

(async () => {
  const tabela = {};
  for (const { formato, valor } of CODIGOS) {
    const base = await sharp(Buffer.from(svgDoCodigo(formato, valor)), { density: 150 }).flatten({ background: '#fff' }).png().toBuffer();
    const meta = await sharp(base).metadata();
    for (const [nome, aplicar] of Object.entries(CONDICOES)) {
      let acertos = 0;
      const tentativas = nome === 'ruído' ? 10 : 1;
      for (let t = 0; t < tentativas; t++) {
        const s = await aplicar(sharp(base), meta.width, meta.height);
        const saida = await s.png().toBuffer();
        if ((await decodificar(saida)) === valor) acertos++;
      }
      (tabela[nome] = tabela[nome] || {})[formato] = `${acertos}/${tentativas}`;
    }
  }
  console.log('condição'.padEnd(22), CODIGOS.map((c) => c.formato.padEnd(8)).join(' '));
  for (const [nome, r] of Object.entries(tabela)) console.log(nome.padEnd(22), CODIGOS.map((c) => r[c.formato].padEnd(8)).join(' '));
})();
