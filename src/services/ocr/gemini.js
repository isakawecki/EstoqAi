// Leitura principal da nota: a foto vai para o Gemini (plano gratuito do Google AI Studio), que devolve os dados em JSON,
// com a certeza que a própria IA tem de cada item e da nota inteira (0 a 100).
// Usa o endpoint do Gemini compatível com OpenAI, com a chave no cabeçalho "Authorization: Bearer".
// Se a chave não existir, a internet cair, o modelo estiver sobrecarregado ou a cota grátis acabar, tenta o próximo
// modelo da lista; se nenhum responder, devolve null e o sistema usa o Tesseract (leitura local).
const fs = require('fs/promises');
const sharp = require('sharp');
const { cnpjValido, fecharItens, formatarCnpj, lerNumero } = require('./extrator');

const URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
// Em ordem de preferência. O flash-lite é o mais rápido e o que tem mais cota no plano grátis (medido em dez/2026:
// 99% dos itens certos no gabarito); os outros entram quando ele estiver sobrecarregado.
// Os modelos do plano grátis mudam com o tempo: ajuste em GEMINI_MODELOS no .env.
const MODELOS_PADRAO = ['gemini-flash-lite-latest', 'gemini-4-hydrogen', 'gemini-3.8-flash'];
const PAUSA_SEM_COTA_MS = 10 * 60 * 1000; // modelo que respondeu "cota esgotada" (429) fica de fora por 10 minutos
const semCotaAte = new Map();
const TEMPO_LIMITE_MS = 45000; // por tentativa
const TEMPO_TOTAL_MS = 120000; // depois disso desiste da IA e usa a leitura local
const ESPERA_NOVA_RODADA_MS = 3000; // modelo sobrecarregado (503) costuma voltar em segundos
const LADO_MAXIMO = 2400; // px: acima disso a foto só fica mais pesada, sem ganho de leitura

const PEDIDO = `Você lê fotos de documentos fiscais brasileiros: DANFE (NF-e, folha A4), NFC-e, extrato do CF-e SAT e cupom fiscal de ECF.
Leia SOMENTE o que está impresso na imagem. Nunca invente nem complete com conhecimento próprio: o que não aparece ou não dá para ler é null.

Cabeçalho:
- fornecedor: razão social de quem EMITIU o documento (o emitente/vendedor). Nunca o destinatário, o cliente, o consumidor nem a transportadora. Se só aparecer o nome fantasia, use-o.
- cnpj: CNPJ do EMITENTE com os 14 dígitos, exatamente como impresso (mesmo que pareça inválido). Ignore o CNPJ/CPF do consumidor ou destinatário.
- numero e serie: número e série do documento (na NFC-e/NF-e, "Nº" e "Série"; no SAT, o número do extrato e serie null). No cupom de ECF, numero e serie são null (COO e CCF não contam).
- totalNota: valor total do documento.

Itens (um por produto, na ordem da nota):
- descricao: o nome do produto como está impresso, inclusive abreviações. Sem o código do produto, sem o número do item e sem NCM. Se a descrição continuar na linha de baixo, junte as linhas. Em DANFE, ignore dados de lote/registro/validade que vêm depois do nome quando for possível separá-los.
- quantidade: número (ponto como separador decimal), pode ser fracionado (0.5, 9.654).
- unidade: como impressa (UN, UND, KG, CX, PC, DP, FD, LT, PAR...), ou null.
- valorUnitario e valorTotal: em reais, número com ponto decimal. Desconto ou acréscimo de item não entram no valor unitário.
- certeza: de 0 a 100, o quanto você tem certeza de que descricao, quantidade, unidade e valores deste item foram lidos corretamente (100 = tudo nítido e conferido; abaixo de 70 = trecho borrado, cortado ou ambíguo).

certeza (da nota): de 0 a 100, o quanto você tem certeza da leitura do documento inteiro (cabeçalho e itens).
ehNotaFiscal: false se a imagem não for um documento fiscal.`;

const anulavel = (tipo) => ({ type: [tipo, 'null'] });
const ESQUEMA = {
  type: 'object',
  properties: {
    ehNotaFiscal: { type: 'boolean' },
    fornecedor: anulavel('string'),
    cnpj: anulavel('string'),
    numero: anulavel('integer'),
    serie: anulavel('integer'),
    totalNota: anulavel('number'),
    certeza: { type: 'number' },
    itens: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          descricao: { type: 'string' },
          quantidade: anulavel('number'),
          unidade: anulavel('string'),
          valorUnitario: anulavel('number'),
          valorTotal: anulavel('number'),
          certeza: { type: 'number' }
        },
        required: ['descricao', 'quantidade', 'unidade', 'valorUnitario', 'valorTotal', 'certeza']
      }
    }
  },
  required: ['ehNotaFiscal', 'fornecedor', 'cnpj', 'numero', 'serie', 'totalNota', 'certeza', 'itens']
};

const ativo = () => process.env.GEMINI_ENABLED !== 'false' && !!process.env.GEMINI_API_KEY;
function modelos() {
  const lista = (process.env.GEMINI_MODELOS || process.env.GEMINI_MODEL || '').split(',').map((m) => m.trim()).filter(Boolean);
  return lista.length ? lista : MODELOS_PADRAO;
}

// Foto pronta para envio: rotação do celular corrigida e tamanho limitado (menos dados, mesma leitura)
async function imagemParaEnvio(origem) {
  const entrada = Buffer.isBuffer(origem) ? origem : await fs.readFile(origem);
  const buffer = await sharp(entrada).rotate().flatten({ background: '#ffffff' })
    .resize({ width: LADO_MAXIMO, height: LADO_MAXIMO, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 }).toBuffer();
  return buffer.toString('base64');
}

const certezaValida = (c) => (typeof c === 'number' && Number.isFinite(c) ? Math.max(0, Math.min(100, Math.round(c))) : null);

// Transforma a resposta do Gemini no mesmo formato que o extrator do Tesseract devolve
function converter(dados) {
  const avisos = [];
  const digitos = String(dados.cnpj ?? '').replace(/\D/g, '');
  let cnpj = null;
  if (digitos.length === 14) {
    cnpj = formatarCnpj(digitos);
    if (!cnpjValido(digitos)) avisos.push('O CNPJ foi lido, mas o dígito verificador não confere. Confira com a nota.');
  } else {
    avisos.push('CNPJ do fornecedor não foi encontrado. Digite o nome e o CNPJ.');
  }
  const fornecedor = String(dados.fornecedor ?? '').replace(/\s+/g, ' ').trim() || null;
  if (!fornecedor) avisos.push('Nome do fornecedor não foi encontrado. Digite o nome.');

  const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' ? lerNumero(v) : null);
  const brutos = (dados.itens || []).map((i) => ({
    descricaoOriginal: String(i.descricao ?? '').replace(/\s+/g, ' ').trim(),
    quantidadeLida: num(i.quantidade),
    unidadeLida: i.unidade ?? null,
    valorUnitario: num(i.valorUnitario),
    valorTotal: num(i.valorTotal),
    incompleto: num(i.valorUnitario) === null && num(i.valorTotal) === null,
    certeza: certezaValida(i.certeza)
  }));
  const itens = fecharItens(brutos);
  if (!itens.length) avisos.push('Nenhum item foi encontrado na foto. Adicione os itens manualmente.');

  const inteiro = (v) => (Number.isInteger(v) && v > 0 ? v : null);
  return {
    tipo: 'ia', fornecedor, cnpj, numero: inteiro(dados.numero), serie: inteiro(dados.serie),
    chaveAcesso: null, dataEmissao: null, totalNota: num(dados.totalNota), itens, avisos,
    certeza: certezaValida(dados.certeza)
  };
}

// Uma chamada a um modelo. Devolve { dados } ou { falha: 'motivo' }
async function chamarModelo(modelo, imagens, chamar) {
  const corpo = {
    model: modelo,
    temperature: 0,
    messages: [
      { role: 'system', content: PEDIDO },
      { role: 'user', content: [
        { type: 'text', text: imagens.length > 1
          ? `Leia este documento fiscal e devolva o JSON. As ${imagens.length} imagens são as páginas do mesmo documento, em ordem: junte os itens de todas.`
          : 'Leia este documento fiscal e devolva o JSON.' },
        ...imagens.map((imagem) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imagem}` } }))
      ] }
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'nota_fiscal', schema: ESQUEMA } }
  };
  const resposta = await chamar(URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GEMINI_API_KEY}` },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(TEMPO_LIMITE_MS)
  });
  // 429 = cota grátis acabou (por minuto ou por dia); 503 = modelo sobrecarregado; 404 = modelo não existe mais;
  // 400/401/403 com "API key" = chave errada
  if (!resposta.ok) {
    const detalhe = [400, 401, 403].includes(resposta.status) ? await resposta.text().catch(() => '') : '';
    return { falha: `HTTP ${resposta.status}`, chaveRecusada: /api.?key/i.test(detalhe) };
  }
  const json = await resposta.json();
  const texto = json?.choices?.[0]?.message?.content || '';
  // alguns modelos devolvem o JSON dentro de ```json ... ```
  const limpo = texto.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  return { dados: JSON.parse(limpo) };
}

// Por que a IA não leu a nota: vira o aviso da tela de conferência (a leitura cai para o modo local)
const MOTIVOS = {
  desligada: 'A leitura por IA está desligada (falta a chave GEMINI_API_KEY no arquivo .env).',
  chave: 'A chave da IA (GEMINI_API_KEY) foi recusada pelo Google: confira a chave no arquivo .env.',
  cota: 'A IA atingiu o limite grátis de leituras por agora (ela volta sozinha mais tarde).',
  sobrecarga: 'A IA do Google está sobrecarregada no momento.',
  conexao: 'Não foi possível falar com a IA (sem internet ou conexão lenta).',
  naoNota: 'A IA não reconheceu a imagem como uma nota fiscal.',
  erro: 'A IA não respondeu como esperado.'
};

// opcoes.fetch existe para os testes trocarem a chamada de rede
// origem: caminho da foto, Buffer, ou lista de Buffers (páginas de um PDF, enviadas juntas numa requisição só)
// Devolve { nota } quando a IA leu, ou { nota: null, motivo } (uma chave de MOTIVOS) quando não leu.
async function lerComGeminiDetalhado(origem, opcoes = {}) {
  if (!ativo()) return { nota: null, motivo: 'desligada' };
  const chamar = opcoes.fetch || fetch;
  let imagens;
  try {
    imagens = await Promise.all([].concat(origem).map(imagemParaEnvio));
  } catch (erro) {
    console.warn('Gemini: não foi possível preparar a imagem:', erro.message);
    return { nota: null, motivo: 'erro' };
  }
  // Duas rodadas pela lista: no plano grátis é comum o modelo responder "sobrecarregado" (503) por alguns segundos.
  // Cota esgotada (429) ou modelo inexistente (404) não melhora esperando, então esse modelo sai da segunda rodada.
  // O motivo devolvido é o mais importante entre as falhas: chave recusada > sem conexão > sobrecarga > cota > outro erro.
  const falhas = new Set();
  const motivoFinal = () => ['chave', 'conexao', 'sobrecarga', 'cota', 'erro'].find((m) => falhas.has(m)) || 'erro';
  const inicio = Date.now();
  let lista = modelos();
  for (let rodada = 1; rodada <= 2 && lista.length; rodada++) {
    if (rodada === 2) await new Promise((ok) => setTimeout(ok, ESPERA_NOVA_RODADA_MS));
    const tentarDeNovo = [];
    for (const modelo of lista) {
      if (Date.now() - inicio > TEMPO_TOTAL_MS) { falhas.add('conexao'); return { nota: null, motivo: motivoFinal() }; }
      if ((semCotaAte.get(modelo) || 0) > Date.now()) { falhas.add('cota'); continue; }
      try {
        const { dados, falha, chaveRecusada } = await chamarModelo(modelo, imagens, chamar);
        if (falha) {
          console.warn(`Gemini (${modelo}) indisponível: ${falha}.`);
          if (chaveRecusada) return { nota: null, motivo: 'chave' }; // a mesma chave vale para todos os modelos
          if (falha === 'HTTP 429') { semCotaAte.set(modelo, Date.now() + PAUSA_SEM_COTA_MS); falhas.add('cota'); }
          else if (/HTTP 5\d\d/.test(falha)) { tentarDeNovo.push(modelo); falhas.add('sobrecarga'); }
          else falhas.add('erro');
          continue;
        }
        if (dados.ehNotaFiscal === false) return { nota: null, motivo: 'naoNota' };
        const nota = converter(dados);
        nota.modelo = modelo;
        return { nota };
      } catch (erro) {
        console.warn(`Gemini (${modelo}) falhou: ${erro.message}.`);
        if (erro.name === 'TimeoutError' || erro.name === 'AbortError' || /fetch failed/i.test(erro.message)) {
          tentarDeNovo.push(modelo);
          falhas.add('conexao');
        } else falhas.add('erro');
      }
    }
    lista = tentarDeNovo;
  }
  return { nota: null, motivo: motivoFinal() };
}

// Versão simples: só a nota, ou null
async function lerComGemini(origem, opcoes = {}) {
  return (await lerComGeminiDetalhado(origem, opcoes)).nota;
}

module.exports = { lerComGemini, lerComGeminiDetalhado, MOTIVOS, converter, ativo, modelos, MODELOS_PADRAO, _semCotaAte: semCotaAte };
