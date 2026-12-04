// Confere se a leitura por IA está funcionando: manda UMA nota de exemplo para o Gemini e mostra o resultado.
// Gasta 1 leitura da cota grátis. Uso: npm run verificar:ia   (ou: npm run verificar:ia -- caminho/da/foto.jpg)
require('dotenv').config();
const path = require('path');
const gemini = require('../src/services/ocr/gemini');

const O_QUE_FAZER = {
  desligada: 'Crie a chave grátis em https://aistudio.google.com/apikey e coloque em GEMINI_API_KEY no arquivo .env (copie o .env.example se ainda não tiver o .env).',
  chave: 'Copie a chave de novo no AI Studio (sem espaços nem aspas) e cole em GEMINI_API_KEY no .env.',
  cota: 'Espere alguns minutos (limite por minuto) ou até amanhã (limite por dia) e rode de novo.',
  sobrecarga: 'É do lado do Google; tente de novo em alguns minutos.',
  conexao: 'Confira a internet. Em rede de empresa/escola, o acesso a generativelanguage.googleapis.com pode estar bloqueado.',
  naoNota: 'A chave funciona; a imagem de teste é que não foi reconhecida. Tente com a foto de uma nota.',
  erro: 'Veja as mensagens "Gemini (...)" acima. Se o modelo não existir mais (HTTP 404), ajuste GEMINI_MODELOS no .env.'
};

(async () => {
  const foto = process.argv[2] || path.join(__dirname, '../tests/fixtures/notas/nfce-7.webp');
  console.log(`Lendo ${path.relative(process.cwd(), foto)} com a IA...`);
  const inicio = Date.now();
  const { nota, motivo } = await gemini.lerComGeminiDetalhado(foto);
  const segundos = ((Date.now() - inicio) / 1000).toFixed(1);

  if (!nota) {
    console.log(`\nIA NÃO FUNCIONOU: ${gemini.MOTIVOS[motivo]}`);
    console.log(`O que fazer: ${O_QUE_FAZER[motivo]}`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nIA FUNCIONANDO (modelo ${nota.modelo}, ${segundos} s, certeza da nota ${nota.certeza ?? '?'}%)`);
  console.log(`Fornecedor: ${nota.fornecedor ?? '—'}   CNPJ: ${nota.cnpj ?? '—'}`);
  for (const i of nota.itens) {
    console.log(`  ${String(i.quantidade).padStart(6)} ${(i.unidade || '').padEnd(4)} ${i.descricaoOriginal}  (certeza ${i.certeza ?? '?'}%)`);
  }
})();
