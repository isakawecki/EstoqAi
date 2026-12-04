// Mede a precisão da leitura de notas nas fotos de tests/fixtures/notas, comparando com o gabarito esperado.json.
//
// Uso:
//   npm run test:ocr                                  todas as fotos
//   npm run test:ocr -- --so nfce-1.jpg,danfe-3.jpg   só algumas (aceita prefixo: --so danfe)
//   npm run test:ocr -- --detalhe                     mostra item por item o que foi lido e o que errou
//   npm run test:ocr -- --texto                       guarda o texto lido de cada foto em tests/ocr-resultados/texto/
//   npm run test:ocr -- --salvar nome                 guarda o resultado em tests/ocr-resultados/nome.json
//   npm run test:ocr -- --comparar nome               compara com um resultado guardado antes
//   npm run test:ocr -- --local                       mede só a leitura local (Tesseract), sem a IA
//   npm run test:ocr -- --pausa 5                     espera 5 s entre as fotos (respeita o limite por minuto do plano grátis)
//
// Como cada item é avaliado:
//   encontrado = existe um item lido com descrição parecida (boa parte das palavras do gabarito aparece, aceitando erros de OCR)
//   certo      = encontrado + quantidade certa (a quantidade do sistema é inteira: 0,5 vira 1)
//   valor ok   = valor unitário certo (ou total ÷ quantidade, quando a nota traz contas que não fecham)
//   inventado  = item lido que não corresponde a nenhum item da nota
//   caracteres = % de caracteres certos na descrição (1 - distância de edição ÷ tamanho); item que faltou conta 0%
//   certeza    = confere se a certeza informada pela leitura acompanha o acerto real (item certo = qtd, valor e descrição ≥ 85%)
require('dotenv').config();
if (process.argv.includes('--local')) process.env.GEMINI_ENABLED = 'false';

const fs = require('fs');
const path = require('path');
const { lerFoto } = require('../src/services/ocr/leitura');
const { encerrar } = require('../src/services/ocr/leitor');
const { normalizarUnidade } = require('../src/services/ocr/unidades');
const { similaridade, palavras } = require('../src/services/ocr/vinculo');
const { normalizarTexto } = require('../src/utils/textos');

const DIR = path.join(__dirname, '../tests/fixtures/notas');
const SAIDA = path.join(__dirname, '../tests/ocr-resultados');
const esperado = JSON.parse(fs.readFileSync(path.join(DIR, 'esperado.json'), 'utf8'));

// ---------- argumentos ----------
const args = process.argv.slice(2);
const valor = (nome) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : null; };
const filtro = valor('--so')?.split(',').map((s) => s.trim()).filter(Boolean);
const detalhe = args.includes('--detalhe');
const guardarTexto = args.includes('--texto');
const salvarComo = valor('--salvar');
const compararCom = valor('--comparar');
const pausa = Number(valor('--pausa') || 0) * 1000;

// ---------- comparações ----------
const soDigitos = (t) => String(t ?? '').replace(/\D/g, '');

function nomeCerto(lido, certo) {
  if (certo === null || certo === undefined) return !lido; // a nota não mostra o nome: o certo é não inventar
  const opcoes = Array.isArray(certo) ? certo : [certo];
  const x = palavras(lido || '');
  return opcoes.some((o) => {
    const y = palavras(o);
    return y.length > 0 && y.filter((p) => x.includes(p)).length / y.length >= 0.7;
  });
}

const numeroCerto = (lido, certo) => (certo === null || certo === undefined ? lido === null || lido === undefined : Number(lido) === Number(certo));
const quase = (a, b) => Math.abs(a - b) <= Math.max(0.011, Math.abs(b) * 0.005);
const qtdSistema = (q) => Math.max(1, Math.round(q)); // o estoque guarda só inteiros

// % de caracteres iguais entre duas descrições (sem acento, maiúsculas e espaços repetidos)
function caracteresCertos(lido, certo) {
  const a = normalizarTexto(lido || '').replace(/\s+/g, ' ').trim();
  const b = normalizarTexto(certo || '').replace(/\s+/g, ' ').trim();
  if (!b.length) return a.length ? 0 : 1;
  let anterior = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const atual = [i];
    for (let j = 1; j <= b.length; j++) atual[j] = Math.min(anterior[j] + 1, atual[j - 1] + 1, anterior[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    anterior = atual;
  }
  return Math.max(0, 1 - anterior[b.length] / Math.max(a.length, b.length));
}

// Liga cada item do gabarito a um item lido diferente (o mais parecido primeiro)
function parear(esperados, lidos) {
  const pares = [];
  esperados.forEach((e, ie) => lidos.forEach((l, il) => {
    const nota = similaridade(l.descricaoOriginal, { nome: e.d });
    if (nota >= 0.5) pares.push({ ie, il, nota: nota + (l.quantidade === qtdSistema(e.q) ? 0.01 : 0) });
  }));
  pares.sort((a, b) => b.nota - a.nota);
  const usadoE = new Set(), usadoL = new Set(), ligacao = new Map();
  for (const p of pares) {
    if (usadoE.has(p.ie) || usadoL.has(p.il)) continue;
    usadoE.add(p.ie); usadoL.add(p.il); ligacao.set(p.ie, p.il);
  }
  return ligacao;
}

function avaliarItens(esp, lidos) {
  const ligacao = parear(esp.itens, lidos);
  const r = { esperados: esp.itens.length, lidos: lidos.length, encontrados: 0, certos: 0, quantidade: 0, unidade: 0, valor: 0, inventados: 0, caracteres: 0, linhas: [], certezas: [] };
  esp.itens.forEach((e, ie) => {
    const il = ligacao.get(ie);
    const l = il === undefined ? null : lidos[il];
    const ok = { achou: !!l, qtd: false, un: false, valor: false, caracteres: 0 };
    if (l) {
      ok.qtd = l.quantidade === qtdSistema(e.q);
      ok.un = e.u === null ? true : l.unidade === (normalizarUnidade(e.u) || e.u);
      ok.valor = quase(l.valorUnitario, e.v) || (e.t !== undefined && quase(l.valorUnitario, e.t / e.q));
      ok.caracteres = caracteresCertos(l.descricaoOriginal, e.d);
      r.encontrados++; r.quantidade += ok.qtd; r.unidade += ok.un; r.valor += ok.valor; r.certos += ok.qtd; r.caracteres += ok.caracteres;
      if (typeof l.certeza === 'number') r.certezas.push({ certeza: l.certeza, certo: ok.qtd && ok.valor && ok.caracteres >= 0.85 });
    }
    r.linhas.push({ esperado: e, lido: l, ok });
  });
  r.inventados = lidos.length - ligacao.size;
  // item inventado com certeza alta também conta na calibração (como erro)
  lidos.forEach((l, il) => { if (![...ligacao.values()].includes(il) && typeof l.certeza === 'number') r.certezas.push({ certeza: l.certeza, certo: false }); });
  r.sobras = lidos.filter((_, il) => ![...ligacao.values()].includes(il));
  return r;
}

const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-');
const marca = (b) => (b ? 'ok' : 'XX');

// ---------- execução ----------
(async () => {
  const arquivos = Object.keys(esperado).filter((a) => !filtro || filtro.some((f) => a.startsWith(f)));
  if (!arquivos.length) { console.log('Nenhuma foto corresponde ao filtro.'); return; }
  if (guardarTexto) fs.mkdirSync(path.join(SAIDA, 'texto'), { recursive: true });

  const resultados = {};
  for (const arquivo of arquivos) {
    const e = esperado[arquivo];
    const t0 = Date.now();
    let n;
    try {
      n = await lerFoto(path.join(DIR, arquivo));
    } catch (erro) {
      n = { erro: erro.message, itens: [], avisos: [] };
    }
    const segundos = (Date.now() - t0) / 1000;
    if (guardarTexto && n.textoBruto) fs.writeFileSync(path.join(SAIDA, 'texto', `${arquivo}.txt`), n.textoBruto);

    const itens = avaliarItens(e, n.itens || []);
    const r = {
      tipo: e.tipo,
      cnpj: soDigitos(n.cnpj) === soDigitos(e.cnpj),
      fornecedor: nomeCerto(n.fornecedor, e.fornecedor),
      numero: numeroCerto(n.numero, e.numero),
      serie: numeroCerto(n.serie, e.serie),
      chave: e.chave ? n.chaveAcesso === e.chave : null,
      itensEsperados: itens.esperados, itensCertos: itens.certos, itensEncontrados: itens.encontrados,
      itensLidos: itens.lidos, inventados: itens.inventados,
      quantidade: itens.quantidade, unidade: itens.unidade, valor: itens.valor, caracteres: itens.caracteres,
      certezaNota: n.certeza ?? null, certezas: itens.certezas,
      segundos, modo: n.modelo || n.modo || null, erro: n.erro || null
    };
    resultados[arquivo] = r;

    console.log(
      `${arquivo.padEnd(14)} ${e.tipo.padEnd(5)} cnpj ${marca(r.cnpj)}  nome ${marca(r.fornecedor)}  nº ${marca(r.numero)}  série ${marca(r.serie)}` +
      `  itens ${String(r.itensCertos).padStart(2)}/${String(r.itensEsperados).padEnd(2)} valor ${String(r.valor).padStart(2)}/${String(r.itensEsperados).padEnd(2)}` +
      `  caracteres ${pct(r.caracteres, r.itensEsperados).padStart(4)}  inventados ${r.inventados}  certeza ${r.certezaNota ?? '-'}` +
      `  ${segundos.toFixed(1)}s ${r.modo || ''}${r.erro ? `  ERRO: ${r.erro}` : ''}`
    );
    if (detalhe) {
      if (!r.cnpj) console.log(`     cnpj: lido ${n.cnpj ?? '—'} | certo ${e.cnpj ?? '—'}`);
      if (!r.fornecedor) console.log(`     fornecedor: lido "${n.fornecedor ?? '—'}" | certo "${[].concat(e.fornecedor ?? '—').join('" ou "')}"`);
      if (!r.numero || !r.serie) console.log(`     nº/série: lido ${n.numero ?? '—'}/${n.serie ?? '—'} | certo ${e.numero ?? '—'}/${e.serie ?? '—'}`);
      for (const { esperado: x, lido: l, ok } of itens.linhas) {
        if (ok.achou && ok.qtd && ok.un && ok.valor) continue;
        const certo = `${x.d} | ${x.q} ${x.u ?? '?'} × ${x.v}`;
        if (!l) console.log(`     faltou:  ${certo}`);
        else console.log(`     errado:  ${certo}  →  lido "${l.descricaoOriginal}" | ${l.quantidade} ${l.unidade} × ${l.valorUnitario} (certeza ${l.certeza ?? '-'})` +
          `  [${[!ok.qtd && 'qtd', !ok.un && 'un', !ok.valor && 'valor'].filter(Boolean).join(', ')}]`);
      }
      for (const l of itens.sobras) console.log(`     inventado: "${l.descricaoOriginal}" | ${l.quantidade} ${l.unidade} × ${l.valorUnitario} (certeza ${l.certeza ?? '-'})`);
    }
    if (pausa && arquivo !== arquivos[arquivos.length - 1]) await new Promise((ok) => setTimeout(ok, pausa));
  }

  // ---------- resumo ----------
  const lista = Object.values(resultados);
  const soma = (campo, f = lista) => f.reduce((s, r) => s + (r[campo] === true ? 1 : typeof r[campo] === 'number' ? r[campo] : 0), 0);
  const resumo = (f) => ({
    fotos: f.length,
    cnpj: soma('cnpj', f), fornecedor: soma('fornecedor', f), numero: soma('numero', f),
    itensCertos: soma('itensCertos', f), itensEsperados: soma('itensEsperados', f),
    valor: soma('valor', f), unidade: soma('unidade', f), inventados: soma('inventados', f), caracteres: soma('caracteres', f),
    segundos: f.reduce((s, r) => s + r.segundos, 0)
  });
  const linhaResumo = (nome, s) => s.fotos && console.log(
    `${nome.padEnd(8)} ${String(s.fotos).padStart(2)} fotos | CNPJ ${pct(s.cnpj, s.fotos).padStart(4)} | fornecedor ${pct(s.fornecedor, s.fotos).padStart(4)}` +
    ` | nº ${pct(s.numero, s.fotos).padStart(4)} | itens certos ${s.itensCertos}/${s.itensEsperados} (${pct(s.itensCertos, s.itensEsperados)})` +
    ` | valor ${pct(s.valor, s.itensEsperados)} | unidade ${pct(s.unidade, s.itensEsperados)} | caracteres ${pct(s.caracteres, s.itensEsperados)} | inventados ${s.inventados}` +
    ` | ${(s.segundos / s.fotos).toFixed(1)}s/foto`
  );
  const geral = resumo(lista);
  console.log('\n' + '-'.repeat(60));
  for (const tipo of ['danfe', 'nfce', 'sat', 'ecf']) linhaResumo(tipo.toUpperCase(), resumo(lista.filter((r) => r.tipo === tipo)));
  linhaResumo('TOTAL', geral);

  // A certeza informada acompanha o acerto? Itens agrupados por faixa de certeza
  const certezas = lista.flatMap((r) => r.certezas || []);
  if (certezas.length) {
    console.log('\nCerteza informada × acerto real dos itens:');
    for (const [min, max] of [[90, 100], [70, 89], [0, 69]]) {
      const faixa = certezas.filter((c) => c.certeza >= min && c.certeza <= max);
      if (faixa.length) console.log(`  certeza ${String(min).padStart(2)}–${max}%: ${String(faixa.length).padStart(3)} itens, ${pct(faixa.filter((c) => c.certo).length, faixa.length)} totalmente certos`);
    }
  }

  if (compararCom) {
    const antes = JSON.parse(fs.readFileSync(path.join(SAIDA, `${compararCom}.json`), 'utf8'));
    const comuns = Object.keys(resultados).filter((a) => antes.fotos[a]);
    const s0 = resumo(comuns.map((a) => antes.fotos[a])), s1 = resumo(comuns.map((a) => resultados[a]));
    console.log(`\nComparado com "${compararCom}" (${comuns.length} fotos em comum):`);
    linhaResumo('antes', s0);
    linhaResumo('agora', s1);
  }
  if (salvarComo) {
    fs.mkdirSync(SAIDA, { recursive: true });
    fs.writeFileSync(path.join(SAIDA, `${salvarComo}.json`), JSON.stringify({ data: new Date().toISOString(), resumo: geral, fotos: resultados }, null, 1));
    console.log(`\nResultado guardado em tests/ocr-resultados/${salvarComo}.json`);
  }
  await encerrar();
})();
