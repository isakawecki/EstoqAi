# EstoqAI — Backend

API em **Node.js + Express + PostgreSQL** (SQLite no desenvolvimento local) do sistema de estoque EstoqAI. Atende ao frontend React e às regras de negócio definidas pelo grupo.

## Como rodar a demonstração (do zero)

Custo zero: tudo roda no seu computador, e a leitura por IA usa o plano grátis do Google (sem cartão).

**Precisa ter:** Node.js **22.13 ou mais novo** (`node -v` para conferir; baixe a versão LTS em https://nodejs.org) e internet para a IA.

**1. Instalar** (na pasta do projeto, onde está este README):

```bash
npm install
cd frontend && npm install && cd ..
```

**2. Criar a chave grátis da IA (uma vez só)**

1. Entre em https://aistudio.google.com/apikey com uma conta Google.
2. Clique em **Create API key** (ou "Criar chave de API") e copie a chave.

**3. Configurar o backend**

```bash
cp .env.example .env
```

Abra o `.env` e cole a chave em `GEMINI_API_KEY=` (sem aspas nem espaços). Troque também o `JWT_SECRET` por qualquer texto longo. No Windows, se o `cp` não funcionar, copie o arquivo `.env.example` e renomeie a cópia para `.env`.

**4. Testar a IA** (lê uma nota de exemplo; gasta 1 leitura da cota grátis):

```bash
npm run verificar:ia
```

Deve aparecer `IA FUNCIONANDO` e os itens da nota. Se der erro, a própria mensagem diz o que fazer (chave errada, sem internet, limite grátis etc.).

**5. Ligar o sistema** (dois terminais):

```bash
npm start                        # terminal 1: backend em http://localhost:3001
```

```bash
cd frontend && cp .env.example .env
```

No `frontend/.env`, troque para `VITE_USE_MOCK=false` (com `true` a tela usa dados falsos e não lê nota de verdade). Depois:

```bash
cd frontend && npm run dev       # terminal 2: abra http://localhost:5173
```

Ao ligar, o backend escreve se a IA está ligada (`Leitura de notas: IA ligada`) ou desligada.

**6. Usar:** entre com **admin@estoqai.com / admin123** (troque a senha depois), vá em **Nova entrada (NF)** e mande a foto de uma nota (cupom, NFC-e, SAT ou DANFE). Na conferência, confira os itens com certeza abaixo de 85%, ligue os itens a produtos já cadastrados se quiser, e confirme.

**Limites do plano grátis:** o Google limita quantas leituras por minuto e por dia cada modelo aceita (os números mudam; veja em https://aistudio.google.com, menu "Rate limit"). Quando o limite acaba, o sistema tenta o próximo modelo da lista e, se nenhum responder, lê a nota no **modo simples** (Tesseract, no próprio computador), que erra bem mais; a tela avisa em destaque e diz o motivo. No plano grátis o Google pode usar as fotos enviadas para melhorar os produtos dele: para a demonstração, use notas sem dados sensíveis.

**Banco de dados (desenvolvimento):** sem `DATABASE_URL`, é criado sozinho na primeira execução em `src/database/database.sqlite`. Para recomeçar a demonstração do zero, pare o backend e apague esse arquivo (e a pasta `uploads/`).

**Produção:** PostgreSQL no Supabase (`DATABASE_URL`) e fotos das notas no Supabase Storage, em bucket privado (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`). Com `NODE_ENV=production` o servidor se recusa a subir sem eles, para nunca mais gravar dados no disco temporário do Render. Passo a passo completo em [`docs/DEPLOY.md`](docs/DEPLOY.md).

## Testes

```bash
npm test
```

Sobe a API com um banco SQLite temporário e executa os cenários do roteiro de aceitação (login, sessão derrubada na hora, recuperação de senha, entrada por NF, saídas, ajuste manual, auditoria, dashboard, permissões e concorrência) e os testes da leitura de notas (sem gastar a cota da IA), do armazenamento no Supabase Storage (contra um servidor falso local) e das travas de produção. Não mexe no seu banco real.

Para rodar os mesmos testes da API contra um **PostgreSQL de teste** (o banco indicado é esvaziado; o nome precisa conter "test"):

```bash
TEST_DATABASE_URL=postgres://usuario:senha@localhost:5432/estoqai_teste npm run test:pg
```

Conferir o sistema publicado (rode antes e depois de um novo deploy; os números devem ser iguais):

```bash
ESTOQAI_EMAIL=admin@estoqai.com ESTOQAI_SENHA='sua senha' npm run verificar:producao -- https://estoqai-73d3.onrender.com/api
```

## Estrutura

```
src/
  server.js          sobe o servidor (depois que o banco está pronto)
  app.js             rotas, CORS e tratamento de erros
  config/            jwt.js (segredo vem do .env) e upload.js (pasta de recebimento das fotos)
  database/db.js     escolhe o banco: PostgreSQL (DATABASE_URL) ou SQLite (desenvolvimento)
  database/postgres.js  conexão, transações e migrations do PostgreSQL
  database/migrations/  migrations versionadas (001_, 002_...), aplicadas sozinhas ao iniciar
  database/sqlite.js tabelas + acesso do SQLite (desenvolvimento e testes)
  middlewares/       authMiddleware (login/perfil) e uploadMiddleware (foto da NF)
  routes/            uma rota por assunto, com as permissões de cada perfil
  controllers/       regras de negócio e respostas HTTP
  repositories/      consultas SQL
  services/          ocrService.js  <- ponto de encaixe da leitura da nota (OCR)
                     armazenamento.js <- fotos das notas: Supabase Storage (produção) ou pasta local
  utils/             datas, textos, identificadores (EST-0001...), serializadores, erros
tests/              api.test.js, ocr.test.js e fotos de notas com gabarito (fixtures/notas)
scripts/            avaliar-ocr.js (precisão), verificar-ia.js (chave da IA), testar-leitor-codigo.js,
                    testar-postgres.js, verificar-producao.js, migrar-sqlite-para-postgres.js
```

## O que o sistema faz

- **Estoque simples.** A quantidade fica na coluna `quantidade` do produto. Auditoria em `/api/auditoria`.
- **Produtos:** categoria, quantidade, palavras-chave, limite de estoque baixo e `ativo`. O código de barras é gerado pelo sistema. Não há cadastro avulso nem exclusão física (só desativar e reativar).
- **Usuários:** `/me`, desativar e reativar, `409` para e-mail repetido, bloqueio de auto-desativação e recuperação de senha (3 tentativas por e-mail, bloqueio sem prazo).
- **Sessão:** o middleware consulta o banco a cada requisição; usuário desativado perde o acesso na hora. Token inválido responde `401`.
- **Notas fiscais:** entrada **tudo-ou-nada**. Leitura, confirmação e cadastro dos produtos novos só guardam um *rascunho*; o estoque, a criação dos produtos e a auditoria acontecem juntos, numa única transação, no `/finalizar`. A foto fica no Supabase Storage (bucket privado; em desenvolvimento, em `uploads/notas`) e só é entregue com login.
- **Saídas** com vários itens (registrar, editar e excluir ajustam o estoque) e **dashboard**.
- **Auditoria** completa (setor, antes e depois), só para Administrador.
- **Segurança:** segredo do JWT no `.env`; erros técnicos não vão para o usuário; CORS restrito; `.env` fora do Git.
- Respostas em camelCase e `id` com prefixo (`EST-0001`, `NF-0001`, `SAI-0001`, `LOG-0001`, `USR-0001`), que é o que o frontend mostra na tela. No banco continuam números.

## Leitura da nota (OCR)

**Leitura por IA (principal):** a foto vai para o Gemini, no plano gratuito do Google AI Studio (uma requisição por nota). Crie a chave grátis em https://aistudio.google.com/apikey e coloque no `.env` (passo a passo em "Como rodar a demonstração"):

```
GEMINI_API_KEY=sua-chave
# opcional: modelos em ordem de preferência (padrão: gemini-flash-lite-latest,gemini-4-hydrogen,gemini-3.8-flash)
# GEMINI_MODELOS=gemini-flash-lite-latest,gemini-4-hydrogen
# GEMINI_ENABLED=false   desliga a IA e usa só a leitura local
```

A IA devolve, para cada item e para a nota, a **certeza** (0 a 100) que ela mesma tem da leitura; a resposta da rota traz `certeza` em cada item e em `dadosNota`, além de `dadosNota.leitura` (`ia` ou `local`). Se o modelo estiver sobrecarregado ou a cota grátis acabar, o sistema tenta o próximo modelo da lista; se nenhum responder (ou sem chave/sem internet), lê a foto localmente com o Tesseract, descrito abaixo, e a certeza passa a ser a confiança do próprio Tesseract. Nesse caso `dadosNota.motivoSemIa` diz o porquê (`desligada`, `chave`, `cota`, `sobrecarga`, `conexao`, `naoNota`, `erro`) e o primeiro aviso explica em texto; a tela mostra esse aviso em destaque. No plano grátis o Google pode usar o conteúdo enviado para melhorar os produtos dele.

**PDF:** cada página é convertida em imagem (`src/services/ocr/pdf.js`, até 4 páginas) e lida como foto; as páginas vão juntas numa única requisição. O texto embutido no PDF não é usado.

**Tela de conferência (frontend):** mostra a certeza da nota e de cada item; itens abaixo de 85% ficam destacados (amarelo de 70 a 84%, vermelho abaixo de 70%), junto com os avisos da leitura.

**Leitura local (reserva):**

A leitura usa Tesseract (`tesseract.js`, idioma português) e `sharp` para preparar a imagem. O ponto de entrada continua sendo `lerNota()` em `src/services/ocrService.js`; o trabalho fica em `src/services/ocr/`:

- `imagem.js` prepara a foto (rotação, contraste, remoção de linhas de tabela)
- `leitor.js` roda o Tesseract e devolve as linhas com posição
- `extrator.js` acha CNPJ, fornecedor, número, chave e itens (DANFE e cupom/NFC-e)
- `unidades.js` padroniza as unidades (UN, PCT, KG...)
- `vinculo.js` liga cada item a um produto já cadastrado (abreviações, erros de OCR, medidas)
- `leitura.js` tenta mais de uma preparação de imagem e fica com a melhor

Foto que não dá para ler gera erro e o usuário vê "Não foi possível ler a nota. Tente outra foto.". Cada item volta com `avisos` (ex.: valor não lido, quantidade com vírgula arredondada) e a resposta traz `dadosNota` (tipo, número, série, chave, data).

Comandos: `npm test` (rápido, sem OCR real), `npm run verificar:ia` (confere a chave lendo uma nota de exemplo), `npm run test:ocr` (mede a precisão nas fotos de `tests/fixtures/notas`, leva alguns minutos) e `npm run test:codigo` (leitor de código de barras com imagens degradadas).

Medição (`npm run test:ocr`): o gabarito fica em `tests/fixtures/notas/esperado.json` (26 notas, 124 itens: DANFE, NFC-e, SAT, ECF e um PDF). Opções: `--so danfe` (só algumas fotos), `--detalhe` (item por item, o que faltou ou veio errado), `--texto` (guarda o texto lido em `tests/ocr-resultados/texto/`), `--salvar nome` e `--comparar nome` (guarda e compara resultados em `tests/ocr-resultados/`). Para acrescentar uma nota: coloque a foto na pasta e a entrada correspondente no `esperado.json`.

## Pontos para ter em mente

- Se o usuário abandonar uma entrada no meio, nada muda no estoque: o rascunho fica parado e é apagado (junto com a foto) na próxima entrada iniciada depois de 24 horas. O código de barras reservado para a etiqueta daquela entrada simplesmente não é usado.
- No SQLite (desenvolvimento) há **uma** conexão e uma fila interna para que duas requisições simultâneas não se misturem. No PostgreSQL cada transação usa sua própria conexão e os produtos lidos dentro dela ficam travados (`FOR UPDATE`) até o fim, para a conferência de estoque nunca usar uma quantidade desatualizada.
- Mudanças na estrutura do banco de produção: crie um novo arquivo em `src/database/migrations/` (ex.: `003_...sql`). Ele é aplicado uma única vez, na próxima inicialização. Nunca edite uma migration que já foi aplicada.
- Fuso horário das datas gravadas: `TZ` no `.env` (padrão `America/Sao_Paulo`).
- `npm audit --omit=dev` (dependências de produção): 0 vulnerabilidades. Os avisos restantes de `npm audit` são de ferramentas de desenvolvimento (`nodemon` e o `tar` usado na instalação do `sqlite3`, que agora é só dependência de desenvolvimento e não é instalado no Render com `NODE_ENV=production`). 
