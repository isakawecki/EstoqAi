// Testes rápidos da leitura de notas (não rodam o OCR; usam textos como o Tesseract devolve).
// A medição nas fotos reais fica em: npm run test:ocr
const test = require('node:test');
const assert = require('node:assert');
const { itensDoDanfe, extrairNota, lerNumero, cnpjValido, chaveValida } = require('../src/services/ocr/extrator');
const { normalizarUnidade } = require('../src/services/ocr/unidades');
const { vincularProduto } = require('../src/services/ocr/vinculo');
const ocrService = require('../src/services/ocrService');
const path = require('path');
const sharp = require('sharp');
const os = require('os');

const produtos = [
  { id: 1, nome: 'Detergente Incolor 500ml', palavrasChave: [] },
  { id: 2, nome: 'Detergente Incolor 5L', palavrasChave: [] },
  { id: 3, nome: 'Lâmpada Fluorescente', palavrasChave: [] },
  { id: 4, nome: 'Papel Sulfite A4', palavrasChave: [] }
];

test('lerNumero entende o formato brasileiro', () => {
  assert.strictEqual(lerNumero('1.234,56'), 1234.56);
  assert.strictEqual(lerNumero('10,90'), 10.9);
  assert.strictEqual(lerNumero('abc'), null);
});

test('CNPJ: confere o dígito verificador', () => {
  assert.ok(cnpjValido('03821728000172'));
  assert.ok(!cnpjValido('03821728000173'));
});

test('chave de acesso: rejeita chave com dígito trocado', () => {
  assert.ok(!chaveValida('1'.repeat(44)));
});

test('unidades abreviadas viram a unidade padrão', () => {
  assert.strictEqual(normalizarUnidade('UN'), 'un');
  assert.strictEqual(normalizarUnidade('PCT'), 'pct');
  assert.strictEqual(normalizarUnidade('Kg'), 'kg');
  assert.strictEqual(normalizarUnidade('zzz'), null);
});

test('DANFE: lê código, descrição, unidade, quantidade e valor', () => {
  const linhas = [
    'DADOS DOS PRODUTOS / SERVIÇOS',
    'CÓDIGO DESCRIÇÃO NCM CFOP UN QUANT V.UNIT V.TOTAL',
    'A100 Lâmpada fluorescente 85393100 000 5.102 UN 5,00 10,00 50,00',
    'CÁLCULO DO ISSQN'
  ];
  const itens = itensDoDanfe(linhas);
  assert.strictEqual(itens.length, 1);
  assert.strictEqual(itens[0].quantidadeLida, 5);
  assert.strictEqual(itens[0].valorUnitario, 10);
});

test('cupom (NFC-e): lê itens e fornecedor', () => {
  const texto = [
    'SUA EMPRESA LTDA',
    'CNPJ: 03.821.728/0001-72',
    'DOCUMENTO AUXILIAR DA NOTA FISCAL DE CONSUMIDOR ELETRÔNICA',
    'CÓD DESCRIÇÃO QTD UN VL UNIT VL TOTAL',
    '001 TORNEIRA PLASTICA 2 UN 35,00 70,00',
    'VALOR TOTAL R$ 70,00'
  ];
  const nota = extrairNota({ texto: texto.join('\n'), linhas: texto.map((t) => ({ texto: t })), confianca: 90 });
  assert.strictEqual(nota.cnpj, '03.821.728/0001-72');
  assert.strictEqual(nota.itens.length, 1);
  assert.strictEqual(nota.itens[0].quantidade, 2);
});

test('vínculo: abreviação e erro de OCR ligam ao produto certo', () => {
  assert.strictEqual(vincularProduto('DET INCOLOR 500ML', produtos)?.id, 1);
  assert.strictEqual(vincularProduto('Lâmpada ferorescente', produtos)?.id, 3);
  assert.strictEqual(vincularProduto('PAPEL SULF A4 75G 500FL', produtos)?.id, 4);
});

test('vínculo: medida diferente não liga produtos diferentes', () => {
  assert.strictEqual(vincularProduto('DETERGENTE INCOLOR 5L', produtos)?.id, 2);
  assert.strictEqual(vincularProduto('DETERGENTE INCOLOR 20L', produtos), null);
});

test('vínculo: item desconhecido fica sem produto', () => {
  assert.strictEqual(vincularProduto('MANGUEIRA BORRACHA 10M', produtos), null);
});

test('foto sem nota legível dá erro (o controller responde 502)', async () => {
  delete process.env.GEMINI_API_KEY;
  const arquivo = path.join(os.tmpdir(), `branca-${process.pid}.png`);
  await sharp({ create: { width: 600, height: 400, channels: 3, background: '#888' } }).png().toFile(arquivo);
  await assert.rejects(() => ocrService.lerNota(arquivo, []), /legível/);
  require('fs').unlinkSync(arquivo);
});

// ---------- Gemini (a chamada de rede é simulada) ----------
const gemini = require('../src/services/ocr/gemini');
const FOTO = path.join(__dirname, 'fixtures/notas/nfce-4.jpg');
// Resposta no formato do endpoint compatível com OpenAI
const respostaDoGemini = (obj, status = 200) => async () => ({
  ok: status === 200, status,
  json: async () => ({ choices: [{ message: { content: JSON.stringify(obj) } }] }),
  text: async () => JSON.stringify(obj)
});
const NOTA = {
  ehNotaFiscal: true, fornecedor: 'Fornecedora Ltda', cnpj: '03821728000172', numero: 12, serie: 1, totalNota: 85, certeza: 93,
  itens: [{ descricao: 'TORNEIRA PLASTICA', quantidade: 2, unidade: 'UN', valorUnitario: 35, valorTotal: 70, certeza: 97 },
          { descricao: 'FARINHA', quantidade: 1.5, unidade: 'KG', valorUnitario: 10, valorTotal: 15, certeza: 61 }]
};

test('Gemini: sem chave não chama nada e devolve null', async () => {
  delete process.env.GEMINI_API_KEY;
  let chamou = false;
  assert.strictEqual(await gemini.lerComGemini(FOTO, { fetch: async () => { chamou = true; } }), null);
  assert.strictEqual(chamou, false);
});

test('Gemini: resposta vira o mesmo formato do Tesseract, com a certeza da IA', async () => {
  process.env.GEMINI_API_KEY = 'chave-de-teste';
  let enviado;
  const nota = await gemini.lerComGemini(FOTO, {
    fetch: async (url, opcoes) => { enviado = { url, opcoes, corpo: JSON.parse(opcoes.body) }; return respostaDoGemini(NOTA)(); }
  });
  assert.match(enviado.url, /\/openai\/chat\/completions$/);
  assert.strictEqual(enviado.opcoes.headers.Authorization, 'Bearer chave-de-teste');
  assert.match(enviado.corpo.messages[1].content[1].image_url.url, /^data:image\/jpeg;base64,/);
  assert.strictEqual(nota.cnpj, '03.821.728/0001-72');
  assert.strictEqual(nota.certeza, 93);
  assert.strictEqual(nota.itens[0].unidade, 'un');
  assert.strictEqual(nota.itens[0].certeza, 97);
  assert.strictEqual(nota.itens[1].quantidade, 2, 'quantidade fracionada é arredondada');
  assert.strictEqual(nota.itens[1].certeza, 61);
  assert.ok(nota.itens[1].avisos.length, 'e o item recebe aviso');
});

test('Gemini: modelo sobrecarregado ou sem cota passa para o próximo da lista', async () => {
  process.env.GEMINI_API_KEY = 'chave-de-teste';
  process.env.GEMINI_MODELOS = 'modelo-a, modelo-b';
  const pedidos = [];
  const nota = await gemini.lerComGemini(FOTO, {
    fetch: async (url, opcoes) => {
      const { model } = JSON.parse(opcoes.body);
      pedidos.push(model);
      return model === 'modelo-a' ? respostaDoGemini({}, 503)() : respostaDoGemini(NOTA)();
    }
  });
  assert.deepStrictEqual(pedidos, ['modelo-a', 'modelo-b']);
  assert.strictEqual(nota.modelo, 'modelo-b');
  delete process.env.GEMINI_MODELOS;
});

test('Gemini: CNPJ com dígito errado gera aviso', async () => {
  const nota = gemini.converter({ fornecedor: 'X', cnpj: '03821728000173', certeza: 80, itens: [{ descricao: 'ITEM', quantidade: 1, unidade: 'UN', valorUnitario: 1, certeza: 80 }] });
  assert.ok(nota.avisos.some((a) => /dígito verificador/.test(a)));
});

test('Gemini: cota esgotada (429), resposta quebrada e rede fora devolvem null sem lançar erro', async () => {
  process.env.GEMINI_API_KEY = 'chave-de-teste';
  assert.strictEqual(await gemini.lerComGemini(FOTO, { fetch: respostaDoGemini({}, 429) }), null);
  // modelo sem cota fica de fora por um tempo: a próxima leitura nem tenta
  let chamadas = 0;
  assert.strictEqual(await gemini.lerComGemini(FOTO, { fetch: async () => { chamadas++; return respostaDoGemini(NOTA)(); } }), null);
  assert.strictEqual(chamadas, 0);
  gemini._semCotaAte.clear();
  assert.strictEqual(await gemini.lerComGemini(FOTO, { fetch: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'não é json' } }] }) }) }), null);
  assert.strictEqual(await gemini.lerComGemini(FOTO, { fetch: async () => { throw new Error('sem rede'); } }), null);
});

test('Gemini: foto que não é nota fiscal é descartada', async () => {
  process.env.GEMINI_API_KEY = 'chave-de-teste';
  assert.strictEqual(await gemini.lerComGemini(FOTO, { fetch: respostaDoGemini({ ehNotaFiscal: false, itens: [] }) }), null);
});

test('leitura: com a IA disponível, a resposta traz a certeza de cada item e da nota', async () => {
  process.env.GEMINI_API_KEY = 'chave-de-teste';
  const r = await ocrService.lerNota(FOTO, [], { fetch: respostaDoGemini(NOTA) });
  assert.match(r.nomeSugerido, /Fornecedora Ltda — CNPJ 03\.821\.728\/0001-72/);
  assert.strictEqual(r.dadosNota.certeza, 93);
  assert.strictEqual(r.dadosNota.leitura, 'ia');
  assert.deepStrictEqual(r.itens.map((i) => i.certeza), [97, 61]);
  delete process.env.GEMINI_API_KEY;
});

test('leitura: sem IA disponível, usa o Tesseract e a certeza vem da confiança dele', async () => {
  process.env.GEMINI_API_KEY = 'chave-de-teste';
  const r = await ocrService.lerNota(FOTO, [], { fetch: respostaDoGemini({}, 429) });
  gemini._semCotaAte.clear();
  assert.strictEqual(r.dadosNota.leitura, 'local');
  assert.ok(r.itens.length > 0);
  for (const item of r.itens) assert.ok(item.certeza >= 0 && item.certeza <= 100);
  assert.strictEqual(r.dadosNota.motivoSemIa, 'cota');
  assert.match(r.dadosNota.avisos[0], /limite grátis.*modo simples/);
  delete process.env.GEMINI_API_KEY;
});

test('Gemini: diz por que a IA não leu (vira o aviso da tela)', async () => {
  const motivo = async (fetch) => { gemini._semCotaAte.clear(); return (await gemini.lerComGeminiDetalhado(FOTO, { fetch })).motivo; };
  delete process.env.GEMINI_API_KEY;
  assert.strictEqual(await motivo(respostaDoGemini(NOTA)), 'desligada');
  process.env.GEMINI_API_KEY = 'chave-de-teste';
  let chamadas = 0;
  const chaveErrada = async () => { chamadas++; return respostaDoGemini([{ error: { message: 'API key not valid. Please pass a valid API key.' } }], 400)(); };
  assert.strictEqual(await motivo(chaveErrada), 'chave');
  assert.strictEqual(chamadas, 1); // a chave vale para todos os modelos: não adianta tentar os outros
  assert.strictEqual(await motivo(respostaDoGemini({}, 429)), 'cota');
  assert.strictEqual(await motivo(async () => { throw new TypeError('fetch failed'); }), 'conexao');
  assert.strictEqual(await motivo(respostaDoGemini({ ehNotaFiscal: false, itens: [] })), 'naoNota');
  assert.strictEqual(await motivo(respostaDoGemini({}, 404)), 'erro');
  assert.strictEqual((await gemini.lerComGeminiDetalhado(FOTO, { fetch: respostaDoGemini(NOTA) })).motivo, undefined);
  gemini._semCotaAte.clear();
  delete process.env.GEMINI_API_KEY;
});

// ---------- PDF: vira imagem e é lido como foto ----------
const { paginasDoPdf } = require('../src/services/ocr/pdf');
const PDF = path.join(__dirname, 'fixtures/notas/pdf-1.pdf');

test('PDF: cada página vira uma imagem', async () => {
  const paginas = await paginasDoPdf(PDF);
  assert.strictEqual(paginas.length, 1);
  const meta = await sharp(paginas[0]).metadata();
  assert.ok(meta.width >= 1000, 'resolução suficiente para ler letras pequenas');
});

test('PDF: as páginas vão como imagem para a IA, numa requisição só', async () => {
  process.env.GEMINI_API_KEY = 'chave-de-teste';
  const pedidos = [];
  const r = await ocrService.lerNota(PDF, [], {
    fetch: async (url, opcoes) => { pedidos.push(JSON.parse(opcoes.body)); return respostaDoGemini(NOTA)(); }
  });
  assert.strictEqual(pedidos.length, 1);
  const conteudo = pedidos[0].messages[1].content;
  assert.strictEqual(conteudo.filter((c) => c.type === 'image_url').length, 1);
  assert.ok(conteudo.every((c) => c.type !== 'text' || !/%PDF/.test(c.text)), 'nada do PDF vai como texto');
  assert.strictEqual(r.itens.length, 2);
  delete process.env.GEMINI_API_KEY;
});

test.after(async () => { await require('../src/services/ocr/leitor').encerrar(); });
