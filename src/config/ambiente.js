// "Estamos em produção?" — usado pelas travas que impedem perder dados ou subir sem segredos.
// Vale NODE_ENV=production, e também a variável RENDER, que o Render define sozinho em todo serviço:
// assim, mesmo que alguém esqueça de cadastrar NODE_ENV, o backend publicado nunca volta a usar
// o SQLite/pasta local (que o Render apaga a cada reinício).
const emProducao = () => process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);

module.exports = { emProducao };
