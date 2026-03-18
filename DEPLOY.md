# Guia de Deploy — Controle de Gastos

## Pré-requisitos
- Conta no [Supabase](https://supabase.com) (gratuito)
- Conta no [Vercel](https://vercel.com) (gratuito)
- Repositório Git (GitHub, GitLab ou Bitbucket)

---

## 1. Configurar o Supabase

1. Acesse **supabase.com** → **New project**
2. Defina nome, senha do banco e região (preferencialmente `sa-east-1` para Brasil)
3. Aguarde o projeto inicializar (~1 min)
4. Vá em **SQL Editor** (menu lateral) → clique em **New query**
5. Cole o conteúdo completo do arquivo `supabase/migrations.sql`
6. Clique em **Run** (▶)

### Copiar as credenciais

1. Vá em **Project Settings** → **API**
2. Copie:
   - **Project URL** → será o valor de `SUPABASE_URL`
   - Em "Project API keys", copie a chave **`service_role`** (clique em "Reveal") → será `SUPABASE_SERVICE_KEY`

> ⚠️ **Nunca exponha a `service_role` key no frontend.** Ela só vai para variáveis de ambiente do Vercel.

---

## 2. Gerar o JWT_SECRET

Gere uma string aleatória forte. Opções:

```bash
# Linux/Mac
openssl rand -hex 32

# Windows PowerShell
[System.Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))

# Node.js (qualquer OS)
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 3. Deploy na Vercel

### Via GitHub (recomendado)

1. Faça push do projeto para um repositório GitHub
2. Acesse **vercel.com** → **Add New Project**
3. Importe o repositório
4. Na tela de configuração, **não altere** o framework (deixe "Other")
5. Abra **Environment Variables** e adicione:

   | Nome | Valor |
   |------|-------|
   | `SUPABASE_URL` | `https://xxxx.supabase.co` |
   | `SUPABASE_SERVICE_KEY` | `eyJ...` (service_role) |
   | `JWT_SECRET` | string gerada no passo 2 |

6. Clique em **Deploy**

### Via CLI Vercel

```bash
npm install -g vercel
vercel login
vercel

# Adicionar variáveis de ambiente
vercel env add SUPABASE_URL
vercel env add SUPABASE_SERVICE_KEY
vercel env add JWT_SECRET

# Fazer novo deploy com as variáveis
vercel --prod
```

---

## 4. Desenvolvimento local

```bash
# Instalar dependências
npm install

# Copiar template de variáveis de ambiente
cp .env.example .env.local
# Preencha .env.local com os valores reais

# Iniciar servidor de desenvolvimento Vercel
npx vercel dev
```

O app ficará disponível em `http://localhost:3000`.

---

## 5. Estrutura de URLs em produção

| URL | Destino |
|-----|---------|
| `https://seu-app.vercel.app/` | `frontend/index.html` |
| `https://seu-app.vercel.app/api/auth/login` | `api/auth/login.js` |
| `https://seu-app.vercel.app/api/expenses` | `api/expenses/index.js` |
| `https://seu-app.vercel.app/api/expenses/123` | `api/expenses/[id].js` |

---

## 6. Limites dos planos gratuitos

### Supabase (Free tier)
- 500 MB de banco de dados
- 2 GB de transferência/mês
- 50.000 usuários autenticados

### Vercel (Hobby)
- 100 GB de bandwidth/mês
- 100 horas de serverless functions/mês
- Deploy ilimitado

Para uso pessoal, esses limites são mais que suficientes.

---

## 7. Solução de problemas

### "Não autorizado" ao fazer login
- Verifique se `JWT_SECRET` está igual em todas as variáveis de ambiente
- Confirme que o deploy foi refeito após adicionar as variáveis

### Erro ao criar usuário
- Confirme que as migrations foram executadas corretamente no Supabase
- Verifique se está usando a `service_role` key (não a `anon` key)

### Dados não aparecem
- Abra o console do navegador (F12) e verifique erros de rede
- Confirme que as políticas RLS foram criadas (SQL Editor → verifique se não houve erros)
