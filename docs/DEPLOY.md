# Deploy do EstoqAI com dados persistentes (Supabase + Render + Vercel)

Este guia leva o EstoqAI do estado "os dados somem" para "os dados ficam guardados", sem plano pago.

## Por que os dados sumiam

- O backend gravava tudo num arquivo SQLite (`src/database/database.sqlite`) e as fotos das notas na pasta `uploads/`, **dentro do servidor do Render**.
- No plano gratuito, o disco do Render é **temporário**: ele é apagado a cada novo deploy, a cada reinício e também quando o serviço "dorme" depois de ~15 minutos sem acesso e acorda de novo.
- A prova está no log: `Admin inicial criado: admin@estoqai.com / admin123`. O sistema só cria o admin quando o banco **não tem nenhum administrador**, ou seja, quando o arquivo do banco acabou de ser criado vazio. Cada vez que essa linha aparecia, o banco anterior tinha sido perdido.
- Por isso os dados que estavam no Render **não podem ser recuperados**: aquele arquivo já não existe.

## Como ficou

| O quê | Antes | Agora |
|---|---|---|
| Banco de dados | SQLite no disco temporário do Render | **PostgreSQL no Supabase** (fora do Render) |
| Fotos/PDFs das notas | pasta `uploads/` no Render | **Supabase Storage**, bucket **privado** |
| Estrutura do banco | criada no código a cada início | **migrations versionadas** (`src/database/migrations/`), aplicadas uma única vez |
| Admin inicial | `admin123`, recriado a cada banco vazio | criado **uma vez**, com a senha que você define em `ADMIN_PASSWORD` |
| Segurança das fotos | arquivo local | sem link público; o backend baixa com a chave secreta e só entrega a quem está logado |

O Render continua rodando o backend e a Vercel o frontend. Só mudou o lugar onde os dados ficam.

### Por que Supabase (e não Neon)

Os dois têm PostgreSQL gratuito. O Supabase foi escolhido porque oferece **banco + armazenamento de arquivos no mesmo projeto**, com uma única conta e um único painel. Com o Neon, seria preciso um segundo serviço só para as fotos.

Limites do plano gratuito do Supabase (confira em <https://supabase.com/pricing>, eles podem mudar):

- Banco de **500 MB** (milhares de produtos e movimentações cabem com folga; cada registro ocupa poucos KB).
- **1 GB** de arquivos (fotos de notas têm em geral de 0,2 a 3 MB, ou seja, de centenas a milhares de notas).
- Até 2 projetos gratuitos.
- **Pausa por inatividade:** se o projeto ficar ~7 dias sem uso, o Supabase o pausa. **Os dados não são apagados**, mas o sistema fica fora do ar até você clicar em "Restore" no painel. Para evitar isso, o repositório tem um "despertador" (`.github/workflows/manter-ativo.yml`) que acessa a API a cada 2 dias. Veja a etapa 5.

---

## Etapa 1 — Criar o projeto no Supabase

1. Acesse <https://supabase.com> e clique em **Start your project** (ou **Sign in**). Entrar com a conta do GitHub é o mais simples.
2. Clique em **New project**.
3. Preencha:
   - **Organization:** a sua (crie uma se for pedido; plano **Free**).
   - **Project name:** `estoqai`
   - **Database Password:** clique em **Generate a password** e **guarde essa senha** num gerenciador de senhas. Se preferir digitar uma senha sua, use só letras e números (símbolos como `@ # / ?` precisam de tratamento especial dentro da URL de conexão).
   - **Region:** `South America (São Paulo)`.
4. Clique em **Create new project** e espere 1–2 minutos até o projeto ficar pronto.

**Como confirmar:** a página do projeto abre com o menu lateral (Table Editor, SQL Editor, Storage...).

## Etapa 2 — Copiar os 3 valores do Supabase

Você vai precisar de três valores. **Não envie nenhum deles em conversas, e-mails ou no GitHub**: eles vão direto para o painel do Render (etapa 3).

### 2.1 `DATABASE_URL` (endereço do banco)

1. No topo da página do projeto, clique no botão **Connect**.
2. Escolha o tipo **Session pooler**. É o compatível com IPv4, necessário para o Render; a opção "Direct connection" **não** funciona a partir do Render gratuito.
3. Copie o endereço no formato **URI**. Ele se parece com:
   `postgresql://postgres.abcdefghijkl:[YOUR-PASSWORD]@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`
4. Troque `[YOUR-PASSWORD]` (incluindo os colchetes) pela senha do banco da etapa 1.

### 2.2 `SUPABASE_URL` (endereço do projeto)

1. Menu lateral: **Project Settings** (ícone de engrenagem) → **Data API** (em algumas versões do painel, **API**).
2. Copie o **Project URL**, no formato `https://abcdefghijkl.supabase.co`.

### 2.3 `SUPABASE_SERVICE_ROLE_KEY` (chave secreta do servidor)

1. **Project Settings** → **API Keys**.
2. Na seção **Secret keys**, copie a chave que começa com `sb_secret_...` (se não houver nenhuma, crie uma).
   - Se o seu painel só mostrar a aba **Legacy API Keys**, a chave `service_role` também funciona (o Supabase planeja descontinuar as chaves antigas, então prefira a `sb_secret_`).
3. Esta chave dá acesso total ao projeto: **nunca** a coloque no frontend (variáveis `VITE_...`), no código ou no GitHub. Ela fica só no Render.

> **Bucket das fotos:** não precisa criar. Na primeira inicialização o backend cria sozinho o bucket **privado** `notas-fiscais`. Se preferir criar manualmente: **Storage → New bucket**, nome `notas-fiscais`, com **Public bucket desligado**.

## Etapa 3 — Configurar as variáveis no Render

> Faça esta etapa **antes** de publicar o código novo. No Render, o backend novo se recusa a subir sem banco e armazenamento externos (e sem `JWT_SECRET`), mesmo que `NODE_ENV` não esteja definida. É de propósito: assim ele nunca mais grava dados no disco temporário.

1. Acesse <https://dashboard.render.com> e abra o serviço do backend (o do endereço `estoqai-73d3.onrender.com`).
2. Menu lateral: **Environment**.
3. Em **Environment Variables**, clique em **Edit** (ou **+ Add Environment Variable**) e deixe assim:

| Key | Value |
|---|---|
| `NODE_ENV` | `production` |
| `TZ` | `America/Sao_Paulo` |
| `CORS_ORIGIN` | `https://estoq-ai.vercel.app` |
| `DATABASE_URL` | o valor da etapa 2.1 (com a senha no lugar de `[YOUR-PASSWORD]`) |
| `SUPABASE_URL` | o valor da etapa 2.2 |
| `SUPABASE_SERVICE_ROLE_KEY` | o valor da etapa 2.3 |
| `JWT_SECRET` | clique em **Generate** no campo de valor (o Render cria um texto aleatório). Se não houver o botão, rode no seu computador `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` e cole o resultado |
| `ADMIN_EMAIL` | `admin@estoqai.com` (ou o e-mail que preferir) |
| `ADMIN_PASSWORD` | uma senha forte escolhida por você (é a senha do primeiro login) |
| `GEMINI_API_KEY` | **já existe, não mexa** |

4. Se existir uma variável `PORT`, **apague-a** (o Render define a porta sozinho). Se existir `DB_PATH` ou `UPLOAD_DIR`, apague também.
5. Clique em **Save Changes**. Se o Render oferecer **Save, rebuild, and deploy**, pode usar.

Observações:
- Se `JWT_SECRET` já existia, gere um novo mesmo assim: todos precisarão entrar de novo uma vez, o que é esperado.
- `ADMIN_PASSWORD` só é usada **uma vez**, quando o banco ainda não tem administrador (primeiro deploy). Depois disso, trocar o valor no Render não muda nada; para trocar a senha, use a tela **Usuários** do sistema.
- Com `NODE_ENV=production`, o `npm install` do Render não instala as ferramentas de desenvolvimento (entre elas o SQLite), o que deixa o deploy mais leve e livre das vulnerabilidades dessas ferramentas.

## Etapa 4 — Publicar o código novo

O Render publica a partir da branch `main` do GitHub. As correções estão na branch `claude/confident-volta-cr8rf3`.

1. No GitHub, abra o repositório `isakawecki/EstoqAi` → aba **Pull requests** → **New pull request**.
2. Escolha **base: `main`** ← **compare: `claude/confident-volta-cr8rf3`** → **Create pull request** → **Merge pull request** → **Confirm merge**.
3. O Render (com o auto-deploy ligado) e a Vercel publicam sozinhos. No Render, se não começar sozinho: **Manual Deploy → Deploy latest commit**.

**Como confirmar (logs do Render, aba Logs):** devem aparecer, nesta ordem:

```
Conectado ao banco de dados PostgreSQL com sucesso.
Migration aplicada: 001_schema_inicial.sql
Migration aplicada: 002_bloquear_acesso_externo.sql
Admin inicial criado: admin@estoqai.com (senha definida em ADMIN_PASSWORD)
Armazenamento das notas: bucket privado "notas-fiscais" criado no Supabase Storage.
Servidor EstoqAI rodando na porta 10000 (banco: postgres, armazenamento: supabase)
Leitura de notas: IA ligada (...)
```

Nos deploys seguintes **não** devem aparecer mais "Migration aplicada" nem "Admin inicial criado". É o sinal de que o banco foi mantido.

Teste rápido no navegador: abra <https://estoqai-73d3.onrender.com/api/saude>. Deve mostrar `{"ok":true,"banco":"postgres"}` (pode levar ~1 minuto se o serviço estava dormindo).

Problemas comuns:
- `DATABASE_URL não definida` → a variável não foi salva no Render.
- `Armazenamento das notas não configurado` → faltou `SUPABASE_URL` ou `SUPABASE_SERVICE_ROLE_KEY`.
- `password authentication failed` → a senha do banco na `DATABASE_URL` está errada (ou ainda tem `[YOUR-PASSWORD]`).
- `ENETUNREACH` ou tempo esgotado ao conectar → foi usada a "Direct connection"; use a URL do **Session pooler**.
- `[ERRO] Armazenamento das notas indisponível` → a chave secreta do Supabase está errada.
- `Nenhum Administrador no banco e ADMIN_PASSWORD não definida` → cadastre `ADMIN_PASSWORD` e reinicie o serviço.

## Etapa 5 — Manter o banco ativo (evitar a pausa do Supabase)

O arquivo `.github/workflows/manter-ativo.yml` chama `https://estoqai-73d3.onrender.com/api/saude` a cada 2 dias. Essa rota é pública, não usa nenhuma senha e só responde se o banco está no ar. Depois do merge:

1. No GitHub, abra a aba **Actions**. Se aparecer um aviso para habilitar workflows, clique para habilitar.
2. Clique em **Manter EstoqAI ativo** → **Run workflow** para testar. Deve terminar com ✅.

Observação: o GitHub desliga tarefas agendadas de repositórios sem nenhum commit por 60 dias; nesse caso, basta reativar na aba Actions. Se mesmo assim o projeto for pausado, entre no painel do Supabase e clique em **Restore project**: os dados continuam lá.

## Etapa 6 — Vercel (frontend)

Nada obrigatório: o merge publica o frontend novo sozinho. Confira só que, em **Project → Settings → Environment Variables**, continuam:

- `VITE_API_URL` = `https://estoqai-73d3.onrender.com/api`
- `VITE_USE_MOCK` = `false`

O frontend novo usa **sempre a API real** no build de produção, mesmo se `VITE_USE_MOCK` faltar. Antes, sem essa variável no momento do build, ele caía no modo de teste, com dados falsos guardados só na memória do navegador: o Dashboard "não mudava" e tudo "sumia" ao recarregar. Se o modo de teste for ligado de propósito, agora aparece uma faixa amarela avisando no topo das telas.

## Etapa 7 — Roteiro de testes de ponta a ponta

Faça no site publicado (<https://estoq-ai.vercel.app>):

**Autenticação**
- [ ] Entrar com `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
- [ ] (Recomendado) Em **Usuários**, criar um segundo administrador seu.

**Notas fiscais e produtos**
- [ ] **Nova entrada (NF)** → enviar a foto de uma nota → conferir os itens lidos (com a IA Gemini ligada).
- [ ] Confirmar, cadastrar os produtos novos e finalizar.
- [ ] Em **Notas fiscais**, abrir a nota e ver a foto.
- [ ] Em **Produtos**, conferir as quantidades; editar um produto; desativar e reativar outro.

**Estoque**
- [ ] **Saída de estoque** de um produto → a quantidade diminui; tentar tirar mais do que existe → recusado.
- [ ] Nova entrada com um produto já cadastrado → a quantidade soma.

**Dashboard**
- [ ] Produtos ativos, estoque baixo, gráfico da semana e atividade recente refletem o que foi feito.
- [ ] Apertar F5: os números continuam iguais.

**Persistência (o teste mais importante)**
- [ ] Anote os números (ou rode o script abaixo).
- [ ] No Render: **Manual Deploy → Deploy latest commit** (ou **Restart service**). Espere ficar "Live".
- [ ] Entre de novo: usuário, produtos, notas, fotos, saídas e Dashboard devem estar **iguais**.
- [ ] No Supabase: **Table Editor** mostra as tabelas com os registros; **Storage → notas-fiscais → notas** mostra as fotos.

Script que tira esse "retrato" automaticamente (rode no seu computador, na pasta do projeto, antes e depois do restart):

```bash
ESTOQAI_EMAIL=admin@estoqai.com ESTOQAI_SENHA='sua senha' npm run verificar:producao
```

**OCR de reserva (Tesseract):** para testar sem a IA, cadastre no Render `GEMINI_ENABLED=false`, faça uma leitura e depois **apague** a variável. O OCR de reserva também é coberto pelos testes automáticos (`npm test`).

## Aproveitar dados de um SQLite antigo (opcional)

Os dados do Render foram perdidos, mas se você tiver um `database.sqlite` com dados no seu computador, dá para copiá-lo para o Supabase. O script só copia para um banco vazio (no máximo com o admin criado automaticamente):

```bash
DATABASE_URL='postgresql://...' node scripts/migrar-sqlite-para-postgres.js caminho/do/database.sqlite
```

Primeiro ele só mostra o que seria copiado. Para copiar de verdade, rode de novo acrescentando `--confirmar`. As fotos antigas da pasta `uploads/` não são migradas pelo script.

## Segurança — resumo

- Segredos (`DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, `ADMIN_PASSWORD`, `GEMINI_API_KEY`) ficam **somente** nas variáveis do Render. Nada disso está no código ou no GitHub.
- No frontend (Vercel) só existem `VITE_API_URL` e `VITE_USE_MOCK`, que não são segredos.
- As tabelas têm RLS ligado (migration `002`): a API pública automática do Supabase não enxerga nenhum dado; só o backend acessa.
- O bucket das notas é privado e as fotos só saem pela API, para usuários logados, sem cache no navegador.
- Opcional (validação extra do certificado do banco): em **Project Settings → Database → SSL Configuration**, baixe o certificado e cole o conteúdo do arquivo na variável `DATABASE_SSL_CA` do Render. Sem ela a conexão já é criptografada, só não valida o certificado do servidor.
