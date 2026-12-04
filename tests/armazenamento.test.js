// Testa o armazenamento no Supabase Storage contra um servidor falso local que imita a API do Storage
// (não precisa de conta nem de internet). Confere: bucket criado como PRIVADO, envio, busca, download,
// arquivo inexistente (404 -> null), exclusão, e que a chave secreta vai só no cabeçalho, nunca na URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { criarSupabaseFalso } = require('./helpers/supabaseFalso');
const { servidor, buckets, requisicoes } = criarSupabaseFalso();

let armazenamento;
const CHAVE = 'sb_secret_chave_de_teste';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test.before(async () => {
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  process.env.SUPABASE_URL = `http://127.0.0.1:${servidor.address().port}`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = CHAVE;
  process.env.SUPABASE_BUCKET = 'notas-teste';
  delete require.cache[require.resolve('../src/services/armazenamento')];
  armazenamento = require('../src/services/armazenamento');
});
test.after(() => servidor.close());

test('Supabase Storage: bucket privado, envio, busca, download, exclusão', async () => {
  assert.equal(armazenamento.tipo, 'supabase');

  await armazenamento.preparar();
  assert.equal(buckets.get('notas-teste').public, false, 'o bucket precisa ser criado como privado');
  await armazenamento.preparar(); // segunda vez: já existe, não recria

  // simula o arquivo que o multer gravou na pasta de recebimento
  const leituraId = 'a'.repeat(24);
  const nome = `${leituraId}.png`;
  const local = path.join(armazenamento.pastaDeRecebimento, nome);
  fs.writeFileSync(local, PNG);

  await armazenamento.guardar(local, nome);
  await armazenamento.descartarRecebido(local);
  assert.equal(fs.existsSync(local), false, 'a cópia local temporária é apagada');

  assert.equal(await armazenamento.localizar(leituraId), nome);
  assert.equal(await armazenamento.localizar('b'.repeat(24)), null);

  const lido = await armazenamento.ler(nome);
  assert.equal(lido.tipo, 'image/png');
  assert.deepEqual(lido.conteudo, PNG);

  // "../" não escapa da pasta das notas
  assert.equal(await armazenamento.ler('../../outra/coisa.png'), null);

  await armazenamento.remover([nome]);
  assert.equal(await armazenamento.ler(nome), null);

  // a chave secreta vai em cabeçalho, nunca na URL
  assert.ok(requisicoes.length > 0);
  for (const r of requisicoes) {
    assert.ok(!r.query.includes(CHAVE) && !r.caminho.includes(CHAVE));
    assert.equal(r.headers.apikey, CHAVE);
  }
});

test('em produção, sem Supabase configurado, o armazenamento local é recusado', () => {
  const { execFileSync } = require('child_process');
  const env = { ...process.env, NODE_ENV: 'production' };
  delete env.SUPABASE_URL;
  delete env.SUPABASE_SERVICE_ROLE_KEY;
  assert.throws(
    () => execFileSync(process.execPath, ['-e', "require('./src/services/armazenamento')"], { env, stdio: 'pipe', cwd: path.join(__dirname, '..') }),
    /Armazenamento das notas não configurado/
  );
});
