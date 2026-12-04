// Liga a descrição de um item da nota (quase sempre abreviada) a um produto já cadastrado.
const { normalizarTexto } = require('../../utils/textos');

// Abreviações comuns em nota fiscal -> palavra completa
const SINONIMOS = {
  det: 'detergente', deterg: 'detergente', sab: 'sabao', sabao: 'sabao', sabonete: 'sabonete',
  desinf: 'desinfetante', desin: 'desinfetante', amac: 'amaciante', agua: 'agua', ag: 'agua',
  san: 'sanitaria', sanit: 'sanitaria', pap: 'papel', hig: 'higienico', toal: 'toalha',
  gar: 'garrafa', garr: 'garrafa', term: 'termica', termico: 'termica', inox: 'inox',
  lamp: 'lampada', lamapda: 'lampada', fluor: 'fluorescente', fluores: 'fluorescente', dicr: 'dicroica', dicroica: 'dicroica',
  cx: 'caixa', plast: 'plastica', plastico: 'plastica', plastica: 'plastica', pl: 'plastica',
  mang: 'mangueira', borr: 'borracha', tor: 'torneira', torn: 'torneira',
  oti: 'optico', opt: 'optico', mous: 'mouse', tecl: 'teclado', cab: 'cabo',
  alum: 'aluminio', aluminio: 'aluminio', gre: 'grelha', pimenta: 'pimenta', pim: 'pimenta',
  fgo: 'frango', cong: 'congelado', bov: 'bovino', emb: 'embalado', resf: 'resfriado',
  a4: 'a4', sulf: 'sulfite', sulfite: 'sulfite', pct: 'pacote', un: 'unidade', und: 'unidade',
  lt: 'litro', lts: 'litro', litros: 'litro', kg: 'quilo', kgs: 'quilo', quilo: 'quilo'
};

// Palavras que não ajudam a diferenciar um produto
const IGNORAR = new Set(['de', 'da', 'do', 'das', 'dos', 'com', 'p', 'para', 'e', 'em', 'c', 'cmp', 'tipo', 'ref', 'uso', 'a', 'o', 'un', 'unidade', 'pacote']);

// Quebra em palavras já normalizadas. Medidas coladas ("500ml", "1,5l") viram um único item padronizado.
function palavras(texto) {
  const limpo = normalizarTexto(texto).replace(/(\d),(\d)/g, '$1.$2');
  const saida = [];
  for (const bruto of limpo.split(/[^a-z0-9.]+/)) {
    const t = bruto.replace(/^\.+|\.+$/g, '');
    if (!t) continue;
    const medida = t.match(/^(\d+(?:\.\d+)?)(ml|l|lt|g|kg|m|cm|mm|fl|w|v)$/);
    if (medida) {
      let [, n, u] = medida;
      if (u === 'lt') u = 'l';
      saida.push(`${Number(n)}${u}`);
      continue;
    }
    const sinonimo = SINONIMOS[t] || t;
    if (IGNORAR.has(sinonimo) || (sinonimo.length < 2 && !/\d/.test(sinonimo))) continue;
    saida.push(sinonimo);
  }
  return saida;
}

const ehMedida = (p) => /^\d+(\.\d+)?[a-z]+$/.test(p);

// Distância de edição simples, usada para aceitar erros de 1 letra em palavras longas (efeito do OCR)
function distancia(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return m[a.length][b.length];
}

function palavraIgual(a, b) {
  if (a === b) return true;
  if (ehMedida(a) || ehMedida(b)) return false; // medida tem que bater exatamente
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)) && Math.min(a.length, b.length) >= 4) return true; // "dicroi" ~ "dicroica"
  const d = distancia(a, b);
  return (a.length >= 6 && b.length >= 6 && d <= 1) || (a.length >= 9 && b.length >= 9 && d <= 2);
}

// Nota de 0 a 1 de quanto o nome do produto aparece na descrição da nota
function similaridade(descricao, produto) {
  const doItem = palavras(descricao);
  if (!doItem.length) return 0;
  let melhor = 0;
  for (const alvo of [produto.nome, ...(produto.palavrasChave || [])]) {
    const doProduto = palavras(alvo);
    if (!doProduto.length) continue;
    const medidasProduto = doProduto.filter(ehMedida);
    // se o produto tem medida (500ml) e a nota traz outra medida, não são o mesmo produto
    const medidasItem = doItem.filter(ehMedida);
    if (medidasProduto.length && medidasItem.length && !medidasProduto.some((m) => medidasItem.includes(m))) continue;
    const achadas = doProduto.filter((p) => doItem.some((i) => palavraIgual(i, p))).length;
    const cobertura = achadas / doProduto.length; // quanto do produto está na nota
    const precisao = achadas / doItem.length; // quanto da nota é explicado pelo produto
    melhor = Math.max(melhor, cobertura * 0.75 + precisao * 0.25);
  }
  return melhor;
}

const LIMITE = 0.7;

function vincularProduto(descricao, produtosAtivos) {
  let melhor = null;
  let empate = false;
  for (const produto of produtosAtivos) {
    const nota = similaridade(descricao, produto);
    if (nota < LIMITE) continue;
    if (!melhor || nota > melhor.nota + 0.001) { melhor = { produto, nota }; empate = false; }
    else if (Math.abs(nota - melhor.nota) <= 0.001) empate = true;
  }
  // Em caso de empate entre produtos diferentes é melhor não ligar nada: o usuário escolhe na conferência
  return melhor && !empate ? { id: melhor.produto.id, nome: melhor.produto.nome, unidade: melhor.produto.unidade ?? null } : null;
}

module.exports = { vincularProduto, similaridade, palavras };
