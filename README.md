# Agrega

ERP para construtoras: obras, engenharia (orçamento, composições, planejamento), suprimentos e financeiro.

## Estrutura

```
apps/api   Servidor Node.js (TypeScript executado direto pelo Node 22), Fastify e PostgreSQL
apps/web   Telas em React (PWA instalável), compiladas pelo Vite e servidas pela API
apps/mcp   Servidor MCP: conecta assistentes de IA (Claude, ChatGPT) à API, com OAuth (serviço à parte)
```

A documentação da API é gerada do código: `npm run docs` grava `apps/api/docs/API.md` e `apps/api/docs/openapi.json`. O servidor MCP está descrito em `apps/mcp/README.md`.

A API serve as telas compiladas, então o sistema roda como **um único serviço** no Railway, ao lado do PostgreSQL.

## Rodar no computador

Requisitos: Node 22.18 ou superior e um PostgreSQL.

```bash
npm install
cp apps/api/.env.example apps/api/.env   # preencha DATABASE_URL
npm run dev:api                           # API em http://localhost:3000
npm run dev:web                           # telas em http://localhost:5173
npm test                                  # testes automáticos
```

As migrações do banco (`apps/api/migrations/*.sql`) são aplicadas automaticamente quando a API inicia.

## Variáveis do serviço (Railway)

| Variável | Para quê |
|---|---|
| `DATABASE_URL` | Conexão com o PostgreSQL (referência ao serviço Postgres) |
| `JWT_SECRET` | Segredo das sessões, com pelo menos 32 caracteres |
| `ACESSO_MINUTOS_SEM_USO` | Opcional. Minutos sem uso para o login poder entrar em outro aparelho (acesso único por login). Padrão: 15 |
| `ADMIN_EMAIL`, `ADMIN_SENHA` | Cria o administrador do sistema no primeiro início, se ainda não existir. Depois a senha é a da tela |
| `DEV_EMAIL` | Opcional: e-mail do desenvolvedor. Se ainda não tem login, a cada início sai no log um link de 14 dias para criar a senha. O login fica só no ambiente de teste |
| `ADMIN_REDEFINIR` | `1` redefine a senha do administrador para `ADMIN_SENHA` na próxima subida. Tire depois de usar |
| `SEED_DEMO`, `DEMO_SENHA` | Só no ambiente de teste: cria a Concreteira Exemplo |
| `RESEND_API_KEY`, `EMAIL_FROM` | E-mails automáticos pelo Resend (ex.: `Agrega <avisos@agregaerp.com.br>`). Sem os dois, nenhum e-mail sai |
| `EMAIL_AVISOS` | Quem recebe os avisos do sistema (novo interessado, proposta aceita). Padrão: `ADMIN_EMAIL` |
| `APP_URL` | Endereço do app nos links e no logo dos e-mails. Padrão: `https://app.agregaerp.com.br` |
| `EMAIL_CONTATO`, `SITE_URL` | Contato e site na assinatura dos e-mails. Padrão: `contato@agregaerp.com.br` e `https://agregaerp.com.br` |

## Ambiente de teste

Com `SEED_DEMO=true`, a API cria a **Concreteira Exemplo** com três usuários, todos com a senha definida em `DEMO_SENHA`:

- `dono@demo.agrega.test`
- `gestor@demo.agrega.test`
- `motorista@demo.agrega.test`

## Perfis

| Perfil | Acesso |
|---|---|
| Administrador do sistema | Cadastra as concreteiras clientes e seus donos |
| Dono | Tudo na sua empresa, inclusive dados fiscais e usuários |
| Gestor | Frota e financeiro; cadastra motoristas |
| Motorista | Lançamentos da frota pelo celular (abastecimento a partir da Etapa 2) |

## Etapas da versão 1

0. Base: login, perfis, empresa e usuários ✔
1. Cadastros da frota
2. Abastecimento
3. Manutenção
4. Financeiro base
5. Nota fiscal: lançamento manual e importação de XML
6. Conciliação bancária (OFX)
7. Relatórios e painel
