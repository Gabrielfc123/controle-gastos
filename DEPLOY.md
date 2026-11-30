# Homologação e publicação

## Preparar Supabase e Vercel

1. Separe projetos Supabase para homologação e produção. Faça backup do banco que contém lançamentos reais e confirme o procedimento de restauração antes de atualizá-lo.
2. Em um banco novo, aplique `supabase/migrations.sql`, `supabase/migrations_v2.sql` e `supabase/migrations_v3.sql`, nessa ordem. Em um banco existente com v1 e v2, aplique apenas v3. Se a versão anterior do app estiver em uso, faça a migração e a troca de versão na mesma janela de manutenção para evitar que o cadastro antigo semeie categorias em duplicidade.
3. Na Vercel, use **Other** e Node.js 24. A configuração do repositório indica `frontend` como saída estática e agrupa a API em uma única função. Configure estas variáveis em Preview e Production com os valores de cada ambiente.

| Variável | Valor esperado |
| --- | --- |
| `SUPABASE_URL` | URL do projeto Supabase daquele ambiente |
| `SUPABASE_PUBLISHABLE_KEY` | Chave publishable do projeto, ou `anon` legado durante a migração |
| `APP_URL` | Origem HTTPS estável usada para acessar o ambiente, sem caminho |

As requisições comuns usam sessões do usuário e a chave publicável. `JWT_SECRET` e a chave administrativa deixam de ser necessários nos ambientes publicados. Após a migração, usuários que mantinham sessões da versão anterior devem entrar novamente.

## Confirmar cadastro e recuperação de senha

Em **Authentication → URL Configuration** do Supabase, configure a **Site URL** do ambiente e autorize `<APP_URL>/confirm-email` e `<APP_URL>/reset-password`. Para desenvolvimento, autorize as mesmas rotas em `http://localhost:3000`. Mantenha a variável `{{ .ConfirmationURL }}` nos templates **Confirm signup** e **Reset Password**. Habilite confirmação de e-mail e configure um provedor SMTP para enviar mensagens aos usuários reais. [Guia de redirects](https://supabase.com/docs/guides/auth/redirect-urls) · [Guia de SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

Se houver HTTP 500 ao solicitar ou gerar um link, consulte **Logs → Auth** e, se necessário, **Logs → Postgres** do projeto. Confirme a causa antes de mudar SMTP, templates ou o esquema Auth. [Diagnóstico de erros 500 do Supabase](https://supabase.com/kb/troubleshooting/resolving-500-status-authentication-errors-7bU5U8)

## Validar o Preview

1. Rode `npm ci`, `npm test` e `npm audit --omit=dev`. Faça o build da Vercel e publique em Preview usando as configurações de homologação.
2. Crie duas contas descartáveis pelo app e confirme os e-mails recebidos. Rode `npm run test:integration` com as credenciais de teste e `TEST_BASE_URL` apontando para o Preview. Confirme que uma conta não consegue ler, editar ou excluir os registros da outra.
3. Solicite uma recuperação, abra o e-mail, defina uma nova senha e valide o login. Confira também links vencidos, logout e acesso com sessão expirada.
4. Confira no painel um gasto fixo ocultado em um único mês e uma compra em três parcelas iniciada em dezembro. Compare o total mensal, anual e a soma de todas as parcelas.

## Publicar

Promova a versão depois de validar o Preview. Acompanhe falhas de autenticação e da API nos logs do Supabase e da Vercel. Se o deploy precisar voltar, mantenha o backup e verifique a compatibilidade da versão anterior com a migração antes de voltar a aceitar cadastros.
