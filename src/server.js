// Fuso das datas gravadas (auditoria, saídas, notas). Pode ser trocado com a variável TZ
process.env.TZ = process.env.TZ || 'America/Sao_Paulo';

const app = require('./app');
const db = require('./database/db');
const armazenamento = require('./services/armazenamento');
const gemini = require('./services/ocr/gemini');

// O Render (e outros serviços) define PORT sozinho. 3001 é só o padrão do desenvolvimento local.
const PORT = process.env.PORT || 3001;

async function iniciar() {
  // Só atende depois que o banco estiver pronto (conexão + migrations + admin inicial)
  await db.pronto;

  // Confere o armazenamento das fotos. Se falhar, o sistema sobe mesmo assim (só o envio de notas fica indisponível)
  try {
    await armazenamento.preparar();
  } catch (erro) {
    console.error('[ERRO] Armazenamento das notas indisponível:', erro.message);
  }
  if (armazenamento.tipo === 'local') {
    console.log(`Armazenamento das notas: pasta local ${armazenamento.pastaDeRecebimento} (apenas desenvolvimento).`);
  }

  const servidor = app.listen(PORT, () => {
    console.log(`Servidor EstoqAI rodando na porta ${PORT} (banco: ${db.dialeto}, armazenamento: ${armazenamento.tipo})`);
    console.log(gemini.ativo()
      ? `Leitura de notas: IA ligada (${gemini.modelos().join(', ')}). Teste a chave com: npm run verificar:ia`
      : 'Leitura de notas: IA DESLIGADA (sem GEMINI_API_KEY). As notas serão lidas no modo simples.');
  });

  // Desligamento educado (o Render envia SIGTERM antes de parar/reiniciar o serviço)
  const desligar = () => {
    servidor.close(() => {
      Promise.resolve(db.fechar && db.fechar()).finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 10000).unref();
  };
  process.on('SIGTERM', desligar);
  process.on('SIGINT', desligar);
}

iniciar();
