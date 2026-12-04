// Unidades que aparecem nas notas, escritas de várias formas, levadas para uma forma só
const UNIDADES = {
  un: ['un', 'und', 'unid', 'unidade', 'u', 'ud', 'uni'],
  'pç': ['pc', 'pç', 'pcs', 'peca', 'peça', 'pca'],
  pct: ['pct', 'pacote', 'pac', 'pt'],
  cx: ['cx', 'caixa', 'ox', 'cxa', 'x'],
  kg: ['kg', 'kgs', 'quilo', 'kq'],
  g: ['g', 'gr', 'grama'],
  l: ['l', 'lt', 'lts', 'litro'],
  ml: ['ml'],
  m: ['m', 'mt', 'mts', 'metro'],
  par: ['par', 'pr'],
  fd: ['fd', 'fardo'],
  rl: ['rl', 'rolo'],
  sc: ['sc', 'saco'],
  cj: ['cj', 'conj', 'conjunto', 'kit'],
  dp: ['dp', 'display', 'disp']
};

const MAPA = new Map();
for (const [padrao, formas] of Object.entries(UNIDADES)) for (const f of formas) MAPA.set(f, padrao);

// "UN", "Und.", "PÇ" -> "un", "pç"; devolve null se não reconhecer
function normalizarUnidade(texto) {
  const t = String(texto ?? '').toLowerCase().replace(/[.\s]/g, '');
  return MAPA.get(t) || null;
}

module.exports = { normalizarUnidade };
