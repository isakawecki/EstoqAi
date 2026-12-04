// Verifica o EstoqAI publicado: API no ar, banco respondendo, login, e um "retrato" dos dados.
// Rode ANTES e DEPOIS de reiniciar/fazer novo deploy no Render: os números precisam ser iguais.
//
// Uso (a senha vai por variável de ambiente, para não ficar no histórico do terminal como argumento):
//   ESTOQAI_EMAIL=admin@estoqai.com ESTOQAI_SENHA='sua senha' node scripts/verificar-producao.js https://estoqai-73d3.onrender.com/api
const api = (process.argv[2] || 'https://estoqai-73d3.onrender.com/api').replace(/\/$/, '');

async function chamar(rota, opcoes = {}) {
  const res = await fetch(api + rota, { ...opcoes, signal: AbortSignal.timeout(120000) });
  const texto = await res.text();
  let corpo = null;
  try { corpo = JSON.parse(texto); } catch { /* imagem */ }
  return { status: res.status, corpo, res };
}

(async () => {
  console.log(`API: ${api}  (o plano gratuito do Render pode levar ~1 minuto para "acordar")`);
  const saude = await chamar('/saude');
  console.log('Saúde:', saude.status, JSON.stringify(saude.corpo));
  if (saude.status !== 200) process.exit(1);

  const { ESTOQAI_EMAIL: email, ESTOQAI_SENHA: senha } = process.env;
  if (!email || !senha) {
    console.log('Defina ESTOQAI_EMAIL e ESTOQAI_SENHA para conferir login e dados.');
    return;
  }
  const login = await chamar('/usuarios/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, senha })
  });
  console.log('Login:', login.status === 200 ? 'OK' : `FALHOU (${login.status}: ${login.corpo && login.corpo.mensagem})`);
  if (login.status !== 200) process.exit(1);
  const headers = { Authorization: `Bearer ${login.corpo.token}` };

  const [produtos, notas, saidas, dash] = await Promise.all([
    chamar('/produtos?status=todos', { headers }), chamar('/notas-fiscais', { headers }),
    chamar('/saidas', { headers }), chamar('/dashboard/resumo', { headers })
  ]);
  console.log('Produtos (todos):', produtos.corpo.length,
    '| soma das quantidades:', produtos.corpo.reduce((s, p) => s + p.quantidade, 0));
  console.log('Notas fiscais:', notas.corpo.length, '| Saídas:', saidas.corpo.length);
  console.log('Dashboard:', JSON.stringify({
    produtosAtivos: dash.corpo.produtosAtivos,
    estoqueBaixo: dash.corpo.produtosEstoqueBaixo,
    semana: dash.corpo.movimentacaoSemana.map((d) => `${d.dia}:+${d.entradas}/-${d.saidas}`).join(' ')
  }));

  if (notas.corpo.length) {
    const ultima = notas.corpo[0];
    const img = await chamar(`/notas-fiscais/${ultima.id}/imagem`, { headers });
    console.log(`Foto da nota ${ultima.id}:`, img.status === 200
      ? `OK (${img.res.headers.get('content-type')})` : `indisponível (${img.status})`);
    const semLogin = await chamar(`/notas-fiscais/${ultima.id}/imagem`);
    console.log('Foto sem login bloqueada:', semLogin.status === 401 ? 'sim' : `NÃO (${semLogin.status})`);
  }
})().catch((erro) => { console.error('Falha:', erro.message); process.exit(1); });
