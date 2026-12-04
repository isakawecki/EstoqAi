// Roda os testes da API contra um PostgreSQL de TESTE (não use o banco de produção!).
// Uso:  TEST_DATABASE_URL=postgres://usuario:senha@localhost:5432/estoqai_teste npm run test:pg
// O banco indicado é ESVAZIADO antes dos testes (por isso o nome precisa conter "test").
const { spawnSync } = require('child_process');
const { Client } = require('pg');

async function main() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    console.error('Defina TEST_DATABASE_URL apontando para um banco PostgreSQL de teste.');
    process.exit(1);
  }
  const nomeDoBanco = new URL(url).pathname.slice(1);
  if (!/test/i.test(nomeDoBanco)) {
    console.error(`Por segurança, o nome do banco de teste precisa conter "test" (recebido: "${nomeDoBanco}").`);
    process.exit(1);
  }

  const ssl = String(process.env.DATABASE_SSL).toLowerCase() === 'false' ? false : undefined;
  const cliente = new Client({ connectionString: url, ssl });
  await cliente.connect();
  await cliente.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await cliente.end();

  const r = spawnSync(process.execPath, ['--test', 'tests/api.test.js', 'tests/postgres.test.js'], {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: url }
  });
  process.exit(r.status ?? 1);
}

main().catch((erro) => { console.error(erro); process.exit(1); });
