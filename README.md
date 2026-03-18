# Controle de Gastos

Sistema de controle de gastos pessoais multiusuário, com dashboard mensal, registro de receitas e despesas, categorias personalizáveis e visão anual.

## Stack

| Camada | Tecnologia |
|--------|-----------|
| Frontend | HTML + CSS + JavaScript vanilla (arquivo único) |
| Backend | Node.js — Vercel Serverless Functions |
| Banco de dados | Supabase (PostgreSQL) |
| Autenticação | JWT via `jsonwebtoken` — token armazenado no `localStorage` |
| Deploy | Vercel (plano gratuito) |

---

## Funcionalidades

- Cadastro e login de usuários
- Dashboard mensal com resumo de receitas, gastos e saldo
- Registro de gastos com suporte a parcelamento, crédito e gastos fixos
- Registro de receitas por tipo (salário, investimento, extra)
- Categorias de gastos personalizáveis com cor
- Tipos de receita personalizáveis
- Visão anual consolidada
- Dados isolados por usuário via Row Level Security (RLS)

---

## Estrutura do projeto

```
.
├── api/
│   ├── auth/
│   │   ├── login.js          # POST /api/auth/login
│   │   └── register.js       # POST /api/auth/register
│   ├── expenses/
│   │   ├── index.js          # GET / POST /api/expenses
│   │   └── [id].js           # GET / PUT / DELETE /api/expenses/:id
│   ├── incomes/
│   │   ├── index.js          # GET / POST /api/incomes
│   │   └── [id].js           # GET / PUT / DELETE /api/incomes/:id
│   ├── categories/
│   │   ├── index.js          # GET / POST /api/categories
│   │   └── [id].js           # PUT / DELETE /api/categories/:id
│   └── income-types/
│       ├── index.js          # GET / POST /api/income-types
│       └── [id].js           # PUT / DELETE /api/income-types/:id
├── lib/
│   ├── supabase.js           # Cliente Supabase (service_role)
│   ├── auth.js               # Middleware JWT
│   └── cors.js               # Headers CORS
├── frontend/
│   └── index.html            # UI completa (SPA vanilla)
├── supabase/
│   └── migrations.sql        # Tabelas, RLS e triggers
├── .env.example              # Template de variáveis de ambiente
├── vercel.json               # Configuração de rotas Vercel
├── package.json
└── DEPLOY.md                 # Guia detalhado de deploy
```

---

## Banco de dados

### Tabelas

| Tabela | Descrição |
|--------|-----------|
| `profiles` | Perfil de cada usuário (espelho do `auth.users`) |
| `categories` | Categorias de gastos por usuário |
| `income_types` | Tipos de receita por usuário |
| `incomes` | Receitas mensais |
| `expenses` | Gastos mensais |

Todas as tabelas possuem **Row Level Security (RLS)** ativado — cada usuário acessa apenas seus próprios dados.

Ao registrar um novo usuário, são criados automaticamente:
- 8 categorias padrão (Alimentação, Moradia, Transporte, Saúde, etc.)
- 3 tipos de receita padrão (Salário/Fixo, Investimento, Extra/Eventual)

---

## API — Endpoints

Todos os endpoints (exceto `/api/auth/*`) exigem o header:

```
Authorization: Bearer <token>
```

### Autenticação

| Método | Endpoint | Descrição |
|--------|----------|-----------|
| `POST` | `/api/auth/register` | Cadastrar novo usuário |
| `POST` | `/api/auth/login` | Autenticar e receber token JWT |

**Body de registro/login:**
```json
{ "email": "usuario@email.com", "password": "senha123" }
```

**Resposta:**
```json
{ "token": "eyJ...", "user": { "id": "uuid", "email": "..." } }
```

### Gastos

| Método | Endpoint | Descrição |
|--------|----------|-----------|
| `GET` | `/api/expenses?year=2026` | Listar gastos (filtro por ano opcional) |
| `POST` | `/api/expenses` | Criar gasto |
| `PUT` | `/api/expenses/:id` | Atualizar gasto |
| `DELETE` | `/api/expenses/:id` | Remover gasto |

**Campos do gasto:**
```json
{
  "name": "Aluguel",
  "amount": 1500.00,
  "category": "Moradia",
  "is_fixed": true,
  "is_credit": false,
  "installments": 1,
  "day": 5,
  "month": 2,
  "year": 2026,
  "obs": ""
}
```

### Receitas

| Método | Endpoint | Descrição |
|--------|----------|-----------|
| `GET` | `/api/incomes?year=2026` | Listar receitas |
| `POST` | `/api/incomes` | Criar receita |
| `PUT` | `/api/incomes/:id` | Atualizar receita |
| `DELETE` | `/api/incomes/:id` | Remover receita |

### Categorias

| Método | Endpoint | Descrição |
|--------|----------|-----------|
| `GET` | `/api/categories` | Listar categorias |
| `POST` | `/api/categories` | Criar categoria |
| `PUT` | `/api/categories/:id` | Atualizar categoria |
| `DELETE` | `/api/categories/:id` | Remover categoria |

### Tipos de receita

| Método | Endpoint | Descrição |
|--------|----------|-----------|
| `GET` | `/api/income-types` | Listar tipos |
| `POST` | `/api/income-types` | Criar tipo |
| `PUT` | `/api/income-types/:id` | Atualizar tipo |
| `DELETE` | `/api/income-types/:id` | Remover tipo |

---

## Desenvolvimento local

### Pré-requisitos

- Node.js 18+
- Conta no [Supabase](https://supabase.com) (gratuito)
- Vercel CLI (instalado abaixo)

### 1. Clonar o repositório

```bash
git clone <url-do-repositorio>
cd controle-gastos
```

### 2. Instalar dependências

```bash
npm install
```

### 3. Configurar o banco de dados

1. Crie um projeto no [Supabase](https://supabase.com)
2. Vá em **SQL Editor** → **New query**
3. Cole o conteúdo de `supabase/migrations.sql` e execute

### 4. Configurar variáveis de ambiente

```bash
cp .env.example .env.local
```

Preencha o arquivo `.env.local` com os valores do seu projeto Supabase:

```env
SUPABASE_URL=https://xxxx.supabase.co
SUPABASE_SERVICE_KEY=eyJ...   # service_role key (não a anon key)
JWT_SECRET=uma-string-secreta-aleatoria
```

> As credenciais ficam em **Project Settings → API** no painel do Supabase.

### 5. Gerar o JWT_SECRET

```bash
# Linux/Mac
openssl rand -hex 32

# Windows PowerShell
[System.Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))

# Node.js (qualquer OS)
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 6. Iniciar o servidor local

```bash
npx vercel dev
```

O app ficará disponível em `http://localhost:3000`.

---

## Deploy na Vercel

Consulte o [DEPLOY.md](DEPLOY.md) para o guia completo. Resumo:

1. Faça push para um repositório GitHub
2. Importe o projeto na [Vercel](https://vercel.com)
3. Configure as variáveis de ambiente:

   | Variável | Valor |
   |----------|-------|
   | `SUPABASE_URL` | URL do projeto Supabase |
   | `SUPABASE_SERVICE_KEY` | Chave `service_role` do Supabase |
   | `JWT_SECRET` | String aleatória gerada |

4. Clique em **Deploy**

### URLs em produção

| URL | Descrição |
|-----|-----------|
| `https://seu-app.vercel.app/` | Frontend |
| `https://seu-app.vercel.app/api/auth/login` | API de login |
| `https://seu-app.vercel.app/api/expenses` | API de gastos |

---

## Segurança

- A `service_role` key do Supabase **nunca** é exposta no frontend
- Todas as requisições autenticadas validam o JWT no backend antes de qualquer operação
- O RLS do Supabase garante isolamento total entre usuários no nível do banco
- Senhas são armazenadas com hash via `bcryptjs`
- Tokens JWT expiram em 7 dias

---

## Limites dos planos gratuitos

### Supabase (Free tier)
- 500 MB de banco de dados
- 2 GB de transferência/mês

### Vercel (Hobby)
- 100 GB de bandwidth/mês
- 100 horas de serverless functions/mês

Para uso pessoal, esses limites são amplamente suficientes.
