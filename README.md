# GymRetention — Setup

Sistema de retenção de alunos para academias com contato ativo inteligente via WhatsApp.

## Stack

| Camada | Tecnologia |
|---|---|
| Frontend + Backend | Next.js 14 (App Router) |
| Estilo | Tailwind CSS |
| ORM | Prisma |
| Banco | PostgreSQL via Supabase |
| Auth | NextAuth.js |
| WhatsApp | Z-API |
| Deploy | Vercel |
| Jobs agendados | Vercel Cron Jobs |

---

## Setup local (passo a passo)

### 1. Clone e instale

```bash
git clone https://github.com/seu-usuario/gymretention.git
cd gymretention
npm install
```

### 2. Configure o Supabase

1. Acesse [supabase.com](https://supabase.com) e crie um projeto
2. Vá em **Settings → Database → Connection string**
3. Copie a connection string (modo **Transaction** para `DATABASE_URL` e **Session** para `DIRECT_URL`)

### 3. Configure as variáveis de ambiente

```bash
cp .env.example .env.local
```

Preencha os valores no `.env.local`:

```
DATABASE_URL="postgresql://..."
DIRECT_URL="postgresql://..."
NEXTAUTH_SECRET="gere com: openssl rand -base64 32"
NEXTAUTH_URL="http://localhost:3000"
ZAPI_INSTANCE_ID="..."
ZAPI_TOKEN="..."
CRON_SECRET="gere com: openssl rand -hex 32"
```

### 4. Crie o banco e rode o seed

```bash
npm run db:generate   # gera o Prisma Client
npm run db:push       # cria as tabelas no Supabase
npm run db:seed       # popula com dados de desenvolvimento
```

### 5. Rode o servidor

```bash
npm run dev
```

Acesse [http://localhost:3000](http://localhost:3000)

**Login de desenvolvimento:**
- Email: `gestor@academia.com`
- Senha: `senha123`

---

## Estrutura do projeto

```
gymretention/
├── app/
│   ├── (auth)/login/          # Tela de login
│   ├── (dashboard)/           # Todas as telas do produto
│   │   ├── page.tsx           # Dashboard
│   │   ├── alunos/            # Lista + perfil
│   │   ├── regras/            # Regras de risco
│   │   ├── automacao/         # Automações
│   │   ├── integracoes/       # Configuração de conectores
│   │   └── relatorios/        # Análises
│   └── api/
│       ├── members/           # CRUD de alunos
│       ├── risk/              # Endpoints do motor de risco
│       ├── contacts/          # Histórico de contatos
│       ├── automations/       # Gerenciamento de automações
│       ├── integrations/      # Configuração de integrações
│       └── cron/
│           ├── sync/          # Sincronização com sistemas (1x/hora)
│           ├── risk-engine/   # Motor de risco (1x/dia, 06h)
│           └── automations/   # Processa fila (1x/15min)
├── components/
│   ├── ui/                    # Botões, badges, cards, tabelas
│   ├── layout/                # Sidebar, topbar
│   └── charts/                # Gráficos reutilizáveis
├── lib/
│   ├── prisma.ts              # Client Prisma singleton
│   ├── risk-engine.ts         # Motor de classificação de risco
│   ├── whatsapp.ts            # Cliente Z-API
│   └── connectors/
│       ├── index.ts           # Router de conectores
│       ├── nextfit.ts         # Conector Next Fit
│       ├── tecnofit.ts        # Conector Tecnofit (Fase 2)
│       └── evo.ts             # Conector Evo (Fase 2)
├── prisma/
│   ├── schema.prisma          # Modelo de dados
│   └── seed.ts                # Dados de desenvolvimento
├── .env.example               # Template de variáveis
└── vercel.json                # Configuração de cron jobs
```

---

## Cron jobs

| Job | Rota | Frequência | O que faz |
|---|---|---|---|
| Sync | `/api/cron/sync` | A cada hora | Busca novos check-ins, pagamentos e alunos dos sistemas externos |
| Motor de risco | `/api/cron/risk-engine` | 06h diariamente | Reclassifica todos os alunos ativos |
| Automações | `/api/cron/automations` | A cada 15min | Processa mensagens pendentes na fila |

Para testar os crons localmente:

```bash
curl -H "Authorization: Bearer SEU_CRON_SECRET" http://localhost:3000/api/cron/sync
curl -H "Authorization: Bearer SEU_CRON_SECRET" http://localhost:3000/api/cron/risk-engine
```

---

## Deploy na Vercel

1. Crie um projeto na [Vercel](https://vercel.com) e conecte ao repositório GitHub
2. Configure as variáveis de ambiente no painel da Vercel (**Settings → Environment Variables**)
3. Altere `NEXTAUTH_URL` para a URL de produção
4. Faça push na branch `main` — deploy automático

---

## Adicionando um novo conector

1. Crie `lib/connectors/novoSistema.ts` implementando a interface `GymConnector`
2. Exporte o conector em `lib/connectors/index.ts`
3. Adicione o valor no enum `Connector` do `schema.prisma`
4. Rode `npm run db:migrate`

O motor de risco e o cron de sync funcionam automaticamente com o novo conector.

---

## Variáveis de ambiente

| Variável | Obrigatória | Descrição |
|---|---|---|
| `DATABASE_URL` | Sim | Connection string Supabase (pooler) |
| `DIRECT_URL` | Sim | Connection string Supabase (direta, para migrations) |
| `NEXTAUTH_SECRET` | Sim | Secret de sessão |
| `NEXTAUTH_URL` | Sim | URL base da aplicação |
| `ZAPI_INSTANCE_ID` | Sim (prod) | ID da instância Z-API |
| `ZAPI_TOKEN` | Sim (prod) | Token Z-API |
| `CRON_SECRET` | Sim (prod) | Secret para proteger rotas de cron |
| `CONNECTOR_ENCRYPTION_KEY` | Sim (prod) | Chave para criptografar credenciais dos conectores |
