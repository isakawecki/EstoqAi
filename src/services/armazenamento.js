// Armazenamento das fotos/PDFs das notas fiscais.
//
//   SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY definidas -> Supabase Storage (produção).
//       Os arquivos ficam num bucket PRIVADO (padrão "notas-fiscais"), fora do Render: sobrevivem a reinícios e
//       novos deploys. Não existe link público: o backend baixa o arquivo com a chave secreta e entrega só para
//       quem está logado, pela rota GET /api/notas-fiscais/:id/imagem.
//   sem essas variáveis -> pasta local UPLOAD_DIR (só desenvolvimento e testes).
//       Em produção (NODE_ENV=production) a pasta local é recusada, porque o disco do Render gratuito é apagado.
//
// Em todos os casos o multer grava primeiro o arquivo numa pasta local (pastaDeRecebimento), porque a leitura
// (Gemini ou Tesseract) trabalha com o arquivo em disco. Depois da leitura, guardar() envia para o destino final.
// No banco (notas_fiscais.arquivo) fica só o nome do arquivo, ex.: "3f9a...c1.jpg".
const fs = require('fs');
const os = require('os');
const path = require('path');
const { emProducao } = require('../config/ambiente');

const TIPOS_POR_EXTENSAO = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };
const tipoDoArquivo = (nome) => TIPOS_POR_EXTENSAO[path.extname(nome).toLowerCase()] || 'application/octet-stream';

// Nome seguro: só o nome do arquivo, sem pastas (evita "../")
const nomeSeguro = (nome) => path.basename(String(nome || ''));

// ---------------------------------------------------------------- pasta local (desenvolvimento)
function criarLocal() {
  const pasta = process.env.UPLOAD_DIR
    ? path.resolve(process.env.UPLOAD_DIR)
    : path.resolve(__dirname, '../../uploads/notas');
  fs.mkdirSync(pasta, { recursive: true });

  return {
    tipo: 'local',
    pastaDeRecebimento: pasta,
    async preparar() {},
    // o multer já gravou o arquivo na pasta final
    async guardar() {},
    async descartarRecebido() {},
    async localizar(leituraId) {
      return fs.readdirSync(pasta).find((f) => f.startsWith(`${leituraId}.`)) || null;
    },
    async ler(nome) {
      const caminho = path.join(pasta, nomeSeguro(nome));
      if (!fs.existsSync(caminho)) return null;
      return { conteudo: await fs.promises.readFile(caminho), tipo: tipoDoArquivo(nome) };
    },
    async remover(nomes) {
      await Promise.all(nomes.map((n) => fs.promises.rm(path.join(pasta, nomeSeguro(n)), { force: true })));
    }
  };
}

// ---------------------------------------------------------------- Supabase Storage (produção)
function criarSupabase() {
  const { createClient } = require('@supabase/supabase-js');
  const cliente = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const bucket = process.env.SUPABASE_BUCKET || 'notas-fiscais';
  const PASTA = 'notas';
  const caminhoNoBucket = (nome) => `${PASTA}/${nomeSeguro(nome)}`;
  const armazem = () => cliente.storage.from(bucket);

  // Pasta temporária só para a leitura; o arquivo é apagado dela logo depois
  const recebimento = path.join(os.tmpdir(), 'estoqai-recebidos');
  fs.mkdirSync(recebimento, { recursive: true });

  const falha = (acao, erro) => new Error(`Supabase Storage: falha ao ${acao}: ${erro && erro.message ? erro.message : erro}`);

  return {
    tipo: 'supabase',
    bucket,
    pastaDeRecebimento: recebimento,

    // Confere a conexão e cria o bucket privado se ainda não existir (nunca o deixa público)
    async preparar() {
      const { data, error } = await cliente.storage.getBucket(bucket);
      if (data) {
        if (data.public) {
          console.warn(`[AVISO] O bucket "${bucket}" está PÚBLICO no Supabase. Notas fiscais têm dados sensíveis: `
            + 'desmarque "Public bucket" nas configurações do bucket.');
        }
        console.log(`Armazenamento das notas: Supabase Storage (bucket privado "${bucket}").`);
        return;
      }
      const criado = await cliente.storage.createBucket(bucket, {
        public: false,
        fileSizeLimit: '10MB',
        allowedMimeTypes: Object.values(TIPOS_POR_EXTENSAO)
      });
      if (criado.error) throw falha(`acessar/criar o bucket "${bucket}"`, criado.error);
      console.log(`Armazenamento das notas: bucket privado "${bucket}" criado no Supabase Storage.`);
    },

    async guardar(caminhoLocal, nome) {
      const conteudo = await fs.promises.readFile(caminhoLocal);
      const { error } = await armazem().upload(caminhoNoBucket(nome), conteudo, {
        contentType: tipoDoArquivo(nome),
        upsert: false
      });
      if (error) throw falha('enviar o arquivo', error);
    },

    async descartarRecebido(caminhoLocal) {
      if (caminhoLocal) await fs.promises.rm(caminhoLocal, { force: true });
    },

    async localizar(leituraId) {
      const { data, error } = await armazem().list(PASTA, { search: leituraId, limit: 10 });
      if (error) throw falha('procurar o arquivo', error);
      const achado = (data || []).find((f) => f.name.startsWith(`${leituraId}.`));
      return achado ? achado.name : null;
    },

    async ler(nome) {
      const { data, error } = await armazem().download(caminhoNoBucket(nome));
      if (error) {
        const status = error.statusCode || (error.originalError && error.originalError.status) || error.status;
        if (String(status) === '404' || /not.?found/i.test(error.message || '')) return null;
        throw falha('baixar o arquivo', error);
      }
      return { conteudo: Buffer.from(await data.arrayBuffer()), tipo: tipoDoArquivo(nome) };
    },

    async remover(nomes) {
      if (!nomes.length) return;
      const { error } = await armazem().remove(nomes.map(caminhoNoBucket));
      if (error) throw falha('apagar arquivos', error);
    }
  };
}

function abrir() {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) return criarSupabase();
  if (emProducao()) {
    throw new Error('Armazenamento das notas não configurado. Em produção defina SUPABASE_URL e '
      + 'SUPABASE_SERVICE_ROLE_KEY (a pasta local do Render é apagada a cada reinício).');
  }
  return criarLocal();
}

module.exports = abrir();
module.exports.tipoDoArquivo = tipoDoArquivo;
