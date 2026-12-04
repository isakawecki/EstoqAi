// Servidor falso que imita a API do Supabase Storage (usado nos testes, sem conta e sem internet).
const http = require('http');

function criarSupabaseFalso() {
  const objetos = new Map(); // "bucket/caminho" -> { corpo, tipo }
  const buckets = new Map();
  const requisicoes = [];

  function lerCorpo(req) {
    return new Promise((ok) => {
      const partes = [];
      req.on('data', (p) => partes.push(p));
      req.on('end', () => ok(Buffer.concat(partes)));
    });
  }

  const servidor = http.createServer(async (req, res) => {
    const corpo = await lerCorpo(req);
    const url = new URL(req.url, 'http://x');
    requisicoes.push({ metodo: req.method, caminho: url.pathname, query: url.search, headers: req.headers });
    const json = (status, dados) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(dados)); };
    const p = decodeURIComponent(url.pathname.replace(/^\/storage\/v1/, ''));
    let m;

    if (req.method === 'GET' && (m = p.match(/^\/bucket\/([^/]+)$/))) {
      return buckets.has(m[1]) ? json(200, buckets.get(m[1])) : json(400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
    }
    if (req.method === 'POST' && p === '/bucket') {
      const dados = JSON.parse(corpo.toString());
      buckets.set(dados.id || dados.name, { id: dados.id || dados.name, name: dados.name, public: dados.public });
      return json(200, { name: dados.name });
    }
    if (req.method === 'POST' && (m = p.match(/^\/object\/list\/([^/]+)$/))) {
      const { prefix, search } = JSON.parse(corpo.toString());
      const nomes = [...objetos.keys()]
        .filter((k) => k.startsWith(`${m[1]}/${prefix}/`))
        .map((k) => k.slice(`${m[1]}/${prefix}/`.length))
        .filter((n) => !search || n.includes(search));
      return json(200, nomes.map((name) => ({ name, id: name })));
    }
    if (req.method === 'POST' && (m = p.match(/^\/object\/([^/]+)\/(.+)$/))) {
      const chave = `${m[1]}/${m[2]}`;
      if (objetos.has(chave)) return json(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
      objetos.set(chave, { corpo, tipo: req.headers['content-type'] });
      return json(200, { Key: chave });
    }
    if (req.method === 'GET' && (m = p.match(/^\/object\/(?:authenticated\/)?([^/]+)\/(.+)$/))) {
      const obj = objetos.get(`${m[1]}/${m[2]}`);
      if (!obj) return json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
      res.writeHead(200, { 'Content-Type': obj.tipo });
      return res.end(obj.corpo);
    }
    if (req.method === 'DELETE' && (m = p.match(/^\/object\/([^/]+)$/))) {
      const { prefixes } = JSON.parse(corpo.toString());
      prefixes.forEach((k) => objetos.delete(`${m[1]}/${k}`));
      return json(200, prefixes.map((name) => ({ name })));
    }
    json(404, { message: `rota falsa não implementada: ${req.method} ${p}` });
  });
  return { servidor, objetos, buckets, requisicoes };
}

module.exports = { criarSupabaseFalso };
