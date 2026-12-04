// Em produção o servidor se recusa a subir com configurações que perderiam dados ou seriam inseguras.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');

function rodarComo(env, codigo) {
  const base = { ...process.env, NODE_ENV: 'production', ...env };
  for (const k of Object.keys(base)) if (base[k] === undefined) delete base[k];
  return spawnSync(process.execPath, ['-e', codigo], { env: base, cwd: path.join(__dirname, '..'), encoding: 'utf8' });
}

test('produção sem DATABASE_URL: recusa o SQLite local', () => {
  const r = rodarComo({ DATABASE_URL: undefined, JWT_SECRET: 'x' }, "require('./src/database/db')");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /DATABASE_URL não definida/);
});

test('no Render (variável RENDER), mesmo sem NODE_ENV, o SQLite local é recusado', () => {
  const r = rodarComo({ NODE_ENV: undefined, RENDER: 'true', DATABASE_URL: undefined, JWT_SECRET: 'x' }, "require('./src/database/db')");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /DATABASE_URL não definida/);
});

test('produção sem JWT_SECRET: não sobe', () => {
  const r = rodarComo({ JWT_SECRET: undefined }, "require('./src/config/jwt')");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /JWT_SECRET/);
});

test('produção sem ADMIN_PASSWORD: não cria admin com senha conhecida', () => {
  const r = rodarComo({ ADMIN_PASSWORD: undefined },
    "console.log(JSON.stringify(require('./src/database/adminInicial').dadosDoAdminInicial()))");
  assert.equal(r.stdout.trim(), 'null');
});
