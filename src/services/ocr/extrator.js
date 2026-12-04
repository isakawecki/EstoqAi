// Transforma o texto lido pelo Tesseract nos dados da nota: fornecedor, CNPJ, número e itens.
// Trabalha com dois formatos: DANFE (NF-e, folha A4) e NFC-e (cupom de papel térmico).
// Tudo o que o OCR lê pode vir com erro, então cada dado é conferido quando existe como conferir
// (dígito verificador do CNPJ e da chave de acesso, conta de quantidade x valor unitário).

const { normalizarUnidade } = require('./unidades');

// ---------- números ----------

// "1.234,56" -> 1234.56 | "45,00" -> 45 | "10.90" -> 10.9 | "45 00" (vírgula perdida) -> 45
function lerNumero(texto) {
  if (texto === undefined || texto === null) return null;
  let t = String(texto).replace(/[^\d.,\s]/g, '').trim();
  if (!t) return null;
  t = /^\d+\s\d{2}$/.test(t) ? t.replace(/\s/, ',') : t.replace(/\s/g, '');
  const virgula = t.lastIndexOf(','), ponto = t.lastIndexOf('.');
  if (virgula >= 0 && ponto >= 0) {
    const decimal = Math.max(virgula, ponto);
    t = t.slice(0, decimal).replace(/[.,]/g, '') + '.' + t.slice(decimal + 1);
  } else if (virgula >= 0) {
    t = t.slice(0, virgula).replace(/,/g, '') + '.' + t.slice(virgula + 1);
  } else if (ponto >= 0) {
    const depois = t.length - ponto - 1;
    const varios = t.indexOf('.') !== ponto;
    if (varios || depois === 3) t = t.replace(/\./g, ''); // ponto de milhar
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const NUM = String.raw`\d{1,3}(?:[.,\s]?\d{3})*(?:[.,]\s?\d{1,3})?|\d+`;

// ---------- CNPJ e chave de acesso ----------

function cnpjValido(digitos) {
  if (!/^\d{14}$/.test(digitos) || /^(\d)\1+$/.test(digitos)) return false;
  const dv = (base) => {
    let soma = 0, peso = base.length - 7;
    for (const d of base) { soma += Number(d) * peso--; if (peso < 2) peso = 9; }
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(digitos.slice(0, 12));
  const d2 = dv(digitos.slice(0, 12) + d1);
  return digitos.endsWith(`${d1}${d2}`);
}

const formatarCnpj = (d) => `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;

// Pares de dígitos que o OCR confunde entre si
const PARECIDOS = new Set(['08', '80', '06', '60', '09', '90', '17', '71', '38', '83', '56', '65', '68', '86', '49', '94', '27', '72', '35', '53']);

// Tenta consertar um CNPJ com dígito errado trocando um dígito por vez
function consertarCnpj(digitos) {
  if (cnpjValido(digitos)) return digitos;
  if (/^(\d)\1+$/.test(digitos)) return null; // 00.000.000/0000-00 é número de exemplo, não leitura errada
  const candidatos = [];
  for (let i = 0; i < 14; i++) {
    for (let d = 0; d <= 9; d++) {
      if (String(d) === digitos[i] || !PARECIDOS.has(`${digitos[i]}${d}`)) continue;
      const teste = digitos.slice(0, i) + d + digitos.slice(i + 1);
      if (cnpjValido(teste)) candidatos.push(teste);
    }
  }
  // Só aceita se houver uma única correção possível
  return candidatos.length === 1 ? candidatos[0] : null;
}

function acharCnpjs(texto) {
  const achados = [];
  const re = /(\d{2})\s?[.,]?\s?(\d{3})\s?[.,]?\s?(\d{3})\s?[\/\\|]?\s?(\d{4})\s?[-–.]?\s?(\d{2})/g;
  let m;
  while ((m = re.exec(texto))) {
    const digitos = m.slice(1).join('');
    const final = digitos.length === 14 ? digitos : null;
    if (!final) continue;
    // Um CPF (11 dígitos) não bate com este padrão, então só sobram CNPJs prováveis
    const consertado = consertarCnpj(final);
    achados.push({ digitos: consertado || final, valido: !!consertado, corrigido: !!consertado && consertado !== final, indice: m.index });
  }
  return achados;
}

function chaveValida(chave) {
  if (!/^\d{44}$/.test(chave)) return false;
  let soma = 0, peso = 2;
  for (let i = 42; i >= 0; i--) { soma += Number(chave[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
  const r = soma % 11;
  const dv = r < 2 ? 0 : 11 - r;
  return dv === Number(chave[43]);
}

// A chave de acesso (44 dígitos) pode estar quebrada em duas linhas e com espaços ou pontos
function acharChave(linhas) {
  const so = (t) => t.replace(/\D/g, '');
  const candidatas = [];
  for (let i = 0; i < linhas.length; i++) {
    const a = so(linhas[i]);
    if (a.length < 24) continue;
    // a chave às vezes quebra em duas ou três linhas curtas
    let digitos = a;
    const usadas = [i];
    for (let k = i + 1; k <= i + 3 && linhas[k] !== undefined; k++) {
      const d = so(linhas[k]);
      if (!d.length || d.length > 8 || linhas[k].replace(/[\d\s.-]/g, '').length > 2) break;
      digitos += d;
      usadas.push(k);
    }
    candidatas.push({ digitos, linhas: usadas });
  }
  for (const c of candidatas) {
    for (let ini = 0; ini + 44 <= c.digitos.length; ini++) {
      const parte = c.digitos.slice(ini, ini + 44);
      if (chaveValida(parte)) return { chave: parte, valida: true, linhas: c.linhas };
    }
  }
  // Chave incompleta ou com um dígito errado: ainda serve se os 14 dígitos do CNPJ dentro dela forem um CNPJ válido
  for (const c of candidatas) {
    for (let ini = 0; ini + 20 <= c.digitos.length && ini <= 4; ini++) {
      if (cnpjValido(c.digitos.slice(ini + 6, ini + 20))) return { chave: c.digitos.slice(ini, ini + 44), valida: false, linhas: c.linhas };
    }
  }
  return candidatas.length ? { chave: candidatas[0].digitos.slice(0, 44), valida: false, linhas: candidatas[0].linhas } : null;
}

// ---------- tipo de documento ----------

function identificarTipo(texto) {
  const t = texto.toUpperCase();
  const danfe = (t.match(/DESTINAT|REMETENTE|C[ÁA]LCULO DO IMPOSTO|DADOS DOS? PRODUTO|TRANSPORTADOR|RECEBEMOS DE/g) || []).length;
  const cupom = (t.match(/NFC-?E|CONSUMIDOR|QTD\.? TOTAL|FORMA DE PAGAMENTO|VALOR PAGO|VIA CONSUMIDOR/g) || []).length;
  return danfe >= 2 && danfe >= cupom ? 'danfe' : 'nfce';
}

// ---------- fornecedor ----------

const PALAVRAS_DE_EMPRESA = /\b(LTDA|EIRELI|EPP|S\/?A|S\.A|ME|MEI|COM[ÉE]RCIO|COMERCIAL|IND[ÚU]STRIA|SERVI[ÇC]OS|DISTRIBUIDORA|TRANSPORTADORAS?|TECNOLOGIA|AUTOMA[ÇC][ÃA]O)\b/i;
const NAO_E_NOME = /DANFE|NFC-?E|DOCUMENTO|NOTA FISCAL|CNPJ|INSCRI|CONSUMIDOR|RUA |AV\.? |AVENIDA|PRA[ÇC]A|RODOVIA|BR ?\d|FONE|CEP/i;

function limparNome(t) {
  return t
    .replace(/CNPJ.*$/i, '').replace(/\bI\.?E\.?\b.*$/i, '')
    .replace(/[^A-Za-zÀ-ÿ0-9&.,'\/ -]/g, ' ')
    .replace(/\s+/g, ' ').replace(/^[\s.,-]+|[\s,-]+$/g, '').trim()
    // sobras de logotipo no começo: palavrinhas curtas que não são siglas em maiúsculas ("Vh am,")
    .replace(/^(?:(?![A-ZÀ-Ý]{2,3}\b)[A-Za-zÀ-ÿ]{1,3}[.,]?\s+)+(?=[A-ZÀ-Ý][A-Za-zÀ-ÿ]{3,})/, '');
}

const pareceNome = (t) => {
  const letras = (t.match(/[A-Za-zÀ-ÿ]/g) || []).length;
  return letras >= 5 && letras / Math.max(1, t.replace(/\s/g, '').length) > 0.7 && !NAO_E_NOME.test(t);
};

// Cupom: a razão social fica logo acima do CNPJ (ou, às vezes, termina na linha do CNPJ)
function nomeDoCupom(linhas) {
  const i = linhas.findIndex((l) => /CNPJ/i.test(l) && acharCnpjs(l).length);
  if (i < 0) return null;
  const apos = limparNome(linhas[i].replace(/^.*?CNPJ[:\s]*[\d.\s/\\|-]{14,22}/i, ''));
  const ANTES = linhas.slice(Math.max(0, i - 3), i).map(limparNome).filter(pareceNome);
  if (/[A-ZÀ-Ý]{4,}/.test(apos) && /^[A-ZÀ-Ý0-9&.,' -]+$/.test(apos) && linhas[i + 1]) {
    const seguinte = limparNome(linhas[i + 1]);
    if (pareceNome(seguinte) && seguinte.length < 40) return `${apos} ${seguinte}`.trim();
  }
  if (ANTES.length) return ANTES[ANTES.length - 1];
  return null;
}

// DANFE: costuma vir em "Recebemos de <razão social> os produtos..." e no quadro do emitente
function nomeDoDanfe(texto, linhas) {
  const m = texto.match(/RECEBEMOS\s+DE\s+(.{4,80}?)\s+OS\s+PRODUTOS/i);
  if (m && !/\(raz[ãa]o/i.test(m[1])) return limparNome(m[1]);
  const nome = linhas.map(limparNome).find((l) => pareceNome(l) && PALAVRAS_DE_EMPRESA.test(l) && !/DESTINAT/i.test(l));
  return nome || null;
}

// ---------- número, série e data ----------

function numeroESerie(texto, tipo) {
  let numero = null, serie = null;
  if (tipo === 'danfe') {
    // O número aparece várias vezes na DANFE (canhoto, quadro do emitente): vale o mais repetido
    const contagem = new Map();
    for (const m of texto.matchAll(/N[º°o]\.?\s*:?\s*(\d[\d. ]{2,12}\d)/gi)) {
      const n = Number(m[1].replace(/\D/g, ''));
      if (n > 0 && n < 1e9) contagem.set(n, (contagem.get(n) || 0) + 1);
    }
    numero = [...contagem.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  } else {
    const padroes = [/N[º°o]\.?\s*:?\s*(\d{1,9})\s+S[ée]rie\s*:?\s*(\d{1,3})/i, /NFC-?e\s*n[º°o]\.?\s*(\d{1,9})/i, /N[º°o]\.?\s*:?\s*(\d{3,9})\b/i];
    for (const p of padroes) {
      const m = texto.match(p);
      if (m) { numero = Number(m[1]); if (m[2]) serie = Number(m[2]); break; }
    }
  }
  if (serie === null) {
    const s = texto.match(/S[EÉe]RIE\s*[:|]?\s*(\d{1,3})\b/i);
    if (s) serie = Number(s[1]);
  }
  return { numero: Number.isFinite(numero) ? numero : null, serie };
}

function dataEmissao(texto) {
  const m = texto.match(/\b(\d{2})\/(\d{2})\/(20\d{2})\b/);
  if (!m) return null;
  const [, d, mes, a] = m;
  return Number(mes) >= 1 && Number(mes) <= 12 && Number(d) >= 1 && Number(d) <= 31 ? `${a}-${mes}-${d}` : null;
}

// ---------- itens ----------

const UN = String.raw`[A-Za-zÇçÃãÕõ]{1,4}`;

// Cupom: "<código> <descrição> <qtd> <un> [x] <vl unit> <vl total>" (a descrição às vezes vem numa linha e os números na seguinte)
const RE_CUPOM = new RegExp(String.raw`(?:^|\s)(\d+(?:[.,]\d{1,3})?)\s*(${UN})\.?\s+(?:[xX*]\s*)?(\d+[.,]\s?\d{2})\s+(\d+[.,]\s?\d{2})\s*$`);
const RE_CUPOM_PARCIAL = new RegExp(String.raw`(?:^|\s)(\d+(?:[.,]\d{1,3})?)\s*(KG|UN|UND|PC|P[ÇC]|CX|PCT|LT|L|G|M)\b`, 'i');

function limparDescricao(t) {
  return t
    .replace(/^\s*(\d{1,3}\s+)?\d{3,14}\s+/, '')      // número do item e código do produto no começo
    .replace(/^\s*0*\d{1,3}\s+(?=[A-Za-zÀ-ÿ])/, '')
    .replace(/[|_\[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

// Do começo da descrição, fica só o que parece texto de produto (corta o lixo da leitura dos números ao lado)
function aparar(descricao) {
  const palavras = descricao.split(' ');
  const maiuscula = (p) => /^[A-ZÀ-Ý0-9.\/,()+-]{2,}$/.test(p);
  if (!palavras.some(maiuscula)) return descricao;
  const saida = [];
  for (const p of palavras) {
    if (!maiuscula(p) && saida.length) break;
    if (maiuscula(p) || !saida.length) saida.push(p);
  }
  return saida.join(' ');
}

const CABECALHO_CUPOM = /^(Qtd|C[óo]d|Item|EAN|#|Descri|Valor|CNPJ|DOCUMENTO|DANFE|NFC)/i;

function itensDoCupom(linhas) {
  const ini = linhas.findIndex((l) => /C[óo]d.*Descri|Descri[çc][ãa]o.*Qtd|Qtd.*Un.*(Vl|VI)/i.test(l));
  const fimRel = linhas.slice(ini + 1).findIndex((l) => /T[O0]TAL\s+DE\s+ITENS|VALOR\s+(TOTAL|DOS\s+PRODUTOS)|Qtd\.?\s*total/i.test(l));
  const inicio = ini >= 0 ? ini + 1 : 0;
  const fim = fimRel >= 0 ? ini + 1 + fimRel : linhas.length;
  const itens = [];
  let pendente = '';
  const soltarPendente = () => {
    if (pendente) {
      const desc = aparar(limparDescricao(pendente));
      if (desc.length >= 4) itens.push({ descricaoOriginal: desc, quantidadeLida: null, unidadeLida: null, valorUnitario: null, valorTotal: null, incompleto: true });
    }
    pendente = '';
  };
  for (const bruta of linhas.slice(inicio, fim)) {
    const linha = bruta.replace(/\s+/g, ' ').trim();
    if (!linha) continue;
    const m = linha.match(RE_CUPOM);
    if (m) {
      const antes = linha.slice(0, m.index).trim();
      let desc = limparDescricao(antes);
      if (desc.length < 3) { desc = limparDescricao(pendente); pendente = ''; } else soltarPendente();
      itens.push({ descricaoOriginal: desc, quantidadeLida: lerNumero(m[1]), unidadeLida: m[2], valorUnitario: lerNumero(m[3]), valorTotal: lerNumero(m[4]) });
      continue;
    }
    const p = linha.match(RE_CUPOM_PARCIAL);
    if (p && /[A-Za-zÀ-ÿ]{3,}/.test(linha.slice(0, p.index))) {
      soltarPendente();
      itens.push({ descricaoOriginal: aparar(limparDescricao(linha.slice(0, p.index))), quantidadeLida: lerNumero(p[1]), unidadeLida: p[2], valorUnitario: null, valorTotal: null, incompleto: true });
      continue;
    }
    // Linha de produto sem os números legíveis: guarda só se começar com o código do item
    if (/^\W*[A-Z]?\d{2,14}\s+\S/.test(linha) && /[A-Za-zÀ-ÿ]{3,}/.test(linha) && !CABECALHO_CUPOM.test(linha)) {
      soltarPendente();
      pendente = linha;
    }
  }
  soltarPendente();
  return itens;
}

// Se a quantidade foi perdida na leitura, o primeiro número é o valor unitário e a quantidade sai de total / unitário.
function deduzirNumeros(numeros) {
  if (numeros.length === 1) return { quantidade: numeros[0], valorUnitario: null, resto: [] };
  if (numeros.length < 2) return { quantidade: null, valorUnitario: null, resto: [] };
  const [a, b, ...mais] = numeros;
  const bate = (q, u, n) => Math.abs(q * u - n) <= Math.max(0.02, n * 0.01);
  if (mais.length === 0 || mais.some((n) => bate(a, b, n))) return { quantidade: a, valorUnitario: b, resto: mais };
  const total = [b, ...mais].find((n) => a > 0 && n > a && Math.abs(n / a - Math.round(n / a)) < 0.001 && n / a <= 1000);
  if (total !== undefined) return { quantidade: Math.round(total / a), valorUnitario: a, resto: [total] };
  return { quantidade: a, valorUnitario: b, resto: mais };
}

// Lê os números da cauda da linha. "45 00" pode ser 45,00 (vírgula perdida) ou dois números ("4 45,00"):
// vale a leitura em que quantidade x valor unitário aparece como total mais adiante na linha.
function lerNumerosDaLinha(cauda) {
  const lista = (t) => (t.match(/\d+(?:[.,]\d+)*/g) || []).map(lerNumero).filter((n) => n !== null);
  const juntos = deduzirNumeros(lista(juntarDecimais(cauda)));
  const separados = deduzirNumeros(lista(cauda));
  const confere = (r) => r.quantidade !== null && r.valorUnitario !== null && r.resto.some((n) => Math.abs(r.quantidade * r.valorUnitario - n) <= Math.max(0.02, n * 0.01));
  if (confere(juntos)) return juntos;
  if (confere(separados)) return separados;
  return juntos;
}

// DANFE: "<cód> <descrição> <NCM 8 dígitos> <CST> <CFOP> <UN> <qtd> <vl unit> <vl total> ..."
// Na leitura, os separadores das colunas viram [ ] | ! e algumas letras e dígitos se perdem,
// então a linha é analisada a partir do NCM e cada parte é opcional quando dá para deduzir.
const RE_LINHA_DANFE = new RegExp(String.raw`^(.*?)\s*\b(\d{8})\b[^\d]{0,3}\S{1,4}[^\d]{0,4}([1-8][.,]?\d{3})\b[\s\[\]|\\!:;.]*(.*)$`);

// Vírgula que virou espaço: "45 00" -> "45,00"
const juntarDecimais = (t) => t.replace(/(?<![\d.,])(\d+)\s(\d{2})(?=[\s)|\]]|$)/g, '$1,$2');

function itensDoDanfe(linhas) {
  const ini = linhas.findIndex((l) => /DADOS\s+DOS?\s+PRODUTOS?|ITENS\s+DA\s+NOTA/i.test(l));
  if (ini < 0) return [];
  const fimRel = linhas.slice(ini + 1).findIndex((l) => /C[ÁA]LCULO\s+DO\s+ISSQN|ADICIONAIS/i.test(l));
  const bloco = linhas.slice(ini + 1, fimRel >= 0 ? ini + 1 + fimRel : undefined);
  const itens = [];
  for (const bruta of bloco) {
    const linha = bruta.replace(/\s+/g, ' ').trim();
    const m = linha.match(RE_LINHA_DANFE);
    if (!m) continue;
    const prefixo = m[1].replace(/^[^A-Za-z0-9À-ÿ]+/, '').trim();
    const partes = prefixo.split(' ');
    const codigo = /\d/.test(partes[0]) && partes.length > 1 ? partes[0] : '';
    const descricao = limparDescricao(codigo ? partes.slice(1).join(' ') : prefixo);
    if (!descricao) continue;
    // unidade (se tiver) e depois os números: quantidade, valor unitário, ...
    let cauda = m[4];
    let unidade = null;
    const u = cauda.match(new RegExp(String.raw`^(${UN})\b[.\s|\]]*`));
    if (u && /[A-Za-zÀ-ÿ]/.test(u[1])) { unidade = u[1]; cauda = cauda.slice(u[0].length); }
    const { quantidade, valorUnitario, resto } = lerNumerosDaLinha(cauda);
    const total = quantidade && valorUnitario !== null
      ? resto.find((n) => Math.abs(quantidade * valorUnitario - n) <= Math.max(0.02, n * 0.01))
      : undefined;
    itens.push({
      descricaoOriginal: descricao, quantidadeLida: quantidade, unidadeLida: unidade, valorUnitario,
      valorTotal: total ?? null,
      conferir: total === undefined && resto.length > 0
    });
  }
  // Linhas em que o OCR perdeu as colunas: aproveita só a descrição e pede conferência
  if (!itens.length) {
    for (const bruta of bloco.slice(2, 6)) {
      const linha = bruta.replace(/\s+/g, ' ').trim();
      if (/DESCRI|^VAL|VALOR|AL[ÍI]Q|C[ÓO]DIGO|UNIT|QUANT|NCM|CFOP|INFORMA|ADICIONAIS|RESERVADO/i.test(linha)) continue;
      const palavra = linha.match(/[A-ZÀ-Ý][A-ZÀ-Ýa-zà-ÿ]{3,}(?: [A-ZÀ-Ý][A-ZÀ-Ýa-zà-ÿ]{2,})*/);
      if (palavra) itens.push({ descricaoOriginal: palavra[0], quantidadeLida: null, unidadeLida: null, valorUnitario: null, valorTotal: null, incompleto: true });
    }
  }
  return itens;
}

// Fecha os itens: confere a conta, arredonda a quantidade e junta os avisos para a conferência
function fecharItens(brutos) {
  return brutos.map((b) => {
    const avisos = [];
    let quantidade = b.quantidadeLida;
    const unidade = normalizarUnidade(b.unidadeLida);
    let valorUnitario = b.valorUnitario;
    if (b.valorTotal !== null && b.valorTotal !== undefined && quantidade) {
      const conta = Math.round(quantidade * (valorUnitario ?? 0) * 100) / 100;
      if (valorUnitario === null || Math.abs(conta - b.valorTotal) > Math.max(0.05, b.valorTotal * 0.02)) {
        // O valor total costuma ser o mais legível: recalcula o unitário a partir dele
        const recalculado = Math.round((b.valorTotal / quantidade) * 100) / 100;
        if (valorUnitario !== null) avisos.push('O valor unitário não bate com o total da nota. Confira.');
        valorUnitario = recalculado;
      }
    }
    if (b.incompleto) avisos.push('Valor do item não foi lido.');
    if (b.conferir) avisos.push('Confira o valor unitário: a conta com a quantidade não bateu com o total.');
    if (quantidade === null || quantidade === undefined || quantidade <= 0) {
      avisos.push('Quantidade não foi lida. Informe a quantidade.');
      quantidade = 1;
    } else if (!Number.isInteger(quantidade)) {
      avisos.push(`Quantidade na nota: ${String(quantidade).replace('.', ',')} ${unidade}. O estoque guarda só números inteiros, então foi arredondada.`);
      quantidade = Math.max(1, Math.round(quantidade));
    }
    if (!unidade) avisos.push('Unidade não foi lida.');
    return {
      descricaoOriginal: b.descricaoOriginal,
      quantidade,
      unidade: unidade || 'un',
      valorUnitario: valorUnitario ?? 0,
      certeza: b.certeza ?? null,
      avisos
    };
  }).filter((i) => i.descricaoOriginal && i.descricaoOriginal.length >= 2);
}

// ---------- entrada principal ----------

// leitura: { texto, linhas: [{ texto }] }. Devolve os dados da nota e os avisos gerais.
function extrairNota(leitura) {
  const texto = leitura.texto || '';
  const linhas = (leitura.linhas || []).map((l) => (typeof l === 'string' ? l : l.texto));
  const tipo = identificarTipo(texto);
  const avisos = [];

  const chave = acharChave(linhas);
  const muitosDigitos = (l) => l.replace(/\D/g, '').length >= 30;
  const foraDaChave = (l, i) => !(chave && chave.linhas.includes(i)) && !muitosDigitos(l);
  const sobraDaChave = linhas.filter(foraDaChave).join('\n');
  // Na DANFE, o CNPJ depois de "Destinatário/Remetente" é o de quem compra, não o do fornecedor
  const idxDestinatario = tipo === 'danfe' ? linhas.findIndex((l) => /^\W*DESTINAT.{0,3}RIO\W{0,3}[\/!|]?\W*REMETENTE/i.test(l)) : -1;
  const trechoEmitente = idxDestinatario >= 0
    ? linhas.slice(0, idxDestinatario).filter(foraDaChave).join('\n')
    : sobraDaChave;
  const cnpjs = acharCnpjs(trechoEmitente);
  const cnpjDaChave = chave ? chave.chave.slice(6, 20) : null;

  // A chave de acesso válida é a fonte mais segura; depois um CNPJ com dígito verificador certo; por último o que der
  let cnpj = null;
  const valido = cnpjs.find((c) => c.valido);
  if (chave && chave.valida && cnpjValido(cnpjDaChave)) cnpj = cnpjDaChave;
  else if (valido) {
    cnpj = valido.digitos;
    if (valido.corrigido) avisos.push('Um dígito do CNPJ foi corrigido automaticamente. Confira com a nota.');
  } else if (cnpjDaChave && cnpjValido(cnpjDaChave)) cnpj = cnpjDaChave;
  else if (cnpjs.length) {
    cnpj = cnpjs[0].digitos;
    avisos.push('O CNPJ foi lido, mas o dígito verificador não confere. Confira com a nota.');
  } else {
    avisos.push('CNPJ do fornecedor não foi encontrado. Digite o nome e o CNPJ.');
  }

  const nome = tipo === 'danfe' ? nomeDoDanfe(texto, linhas) : nomeDoCupom(linhas);
  if (!nome) avisos.push('Nome do fornecedor não foi encontrado. Digite o nome.');

  let { numero, serie } = numeroESerie(texto, tipo);
  if (chave && chave.valida) {
    numero = Number(chave.chave.slice(25, 34));
    serie = Number(chave.chave.slice(22, 25));
  }

  const brutos = tipo === 'danfe' ? itensDoDanfe(linhas) : itensDoCupom(linhas);
  const itens = fecharItens(brutos);
  if (!itens.length) avisos.push('Nenhum item foi encontrado na foto. Adicione os itens manualmente.');

  return {
    tipo,
    fornecedor: nome,
    cnpj: cnpj ? formatarCnpj(cnpj) : null,
    numero,
    serie,
    chaveAcesso: chave && chave.valida ? chave.chave : null,
    dataEmissao: dataEmissao(texto),
    itens,
    avisos
  };
}

module.exports = { itensDoDanfe, fecharItens, extrairNota, lerNumero, cnpjValido, acharCnpjs, chaveValida, formatarCnpj, identificarTipo };
