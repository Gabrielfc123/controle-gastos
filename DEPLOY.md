# Homologação e publicação

## Fluxo de entrega

- Abra cada mudança em uma branch de trabalho e envie um pull request para `main`. Exija os checks **Build and tests** e **Supabase integration**. O primeiro roda build, Playwright e auditoria. O segundo aplica todas as migrações em um Supabase descartável no runner e verifica Auth, PostgREST e isolamento com duas contas fictícias.
- Use o Preview da Vercel para homologar o PR. Configure somente as credenciais do Supabase de homologação no ambiente Preview. Antes de executar testes de integração, confirme a identidade do projeto e use duas contas descartáveis.
- Após validar o PR, integre a mudança em `main`. A integração Git da Vercel usa essa branch para preparar o deploy de produção. Registre no PR o SHA do deploy e o resultado da verificação. Quando a publicação estiver em etapas, promova o build verificado; depois, confira o domínio oficial.
- Em uma entrega com migração, confirme o backup e aplique as mudanças compatíveis no banco do ambiente antes de ativar o build que depende delas. Compare a estrutura e o histórico já aplicado antes de habilitar `supabase db push` automático. [Migrações no Supabase](https://supabase.com/docs/guides/deployment/database-migrations)

## Preparar Supabase e Vercel

1. Separe projetos Supabase para homologação e produção. Faça backup do banco que contém lançamentos reais e confirme o procedimento de restauração antes de atualizá-lo.
2. Em um banco novo, aplique `supabase/migrations.sql`, `supabase/migrations_v2.sql`, `supabase/migrations_v3.sql` e `supabase/migrations_v4.sql`, nessa ordem. Em banco existente, aplique as versões pendentes antes do deploy. Ao migrar para v3 com a versão antiga do app em uso, faça a troca na mesma janela para evitar categorias duplicadas no cadastro.
3. Aplique também as migrações em `supabase/migrations/` em ordem cronológica. As tabelas de investimentos são aditivas e não dependem de carregar carteiras de teste em produção.
4. Na Vercel, use **Other** e Node.js 24. `npm run build` gera `dist` com assets versionados. A API continua em uma única função. Configure estas variáveis em Preview e Production com os valores de cada ambiente.

| Variável | Valor esperado |
| --- | --- |
| `SUPABASE_URL` | URL do projeto Supabase daquele ambiente |
| `SUPABASE_PUBLISHABLE_KEY` | Chave publishable do projeto, ou `anon` legado durante a migração |
| `APP_URL` | Origem HTTPS estável usada para acessar o ambiente, sem caminho |

As requisições comuns usam sessões do usuário e a chave publicável. `JWT_SECRET` e a chave administrativa deixam de ser necessários nos ambientes publicados. Após a migração, usuários que mantinham sessões da versão anterior devem entrar novamente.

Confirme o projeto Supabase de cada ambiente pelas configurações efetivas e por um teste controlado de autenticação. Use os dois ambientes conforme o vínculo verificado, mesmo quando o nome histórico de um projeto indicar outro destino. Para testes repetíveis, o CI usa dados fictícios em loopback e Postgres embutido.

Para atualizar um ambiente ativo, confirme `APP_URL`, o projeto do Supabase e a restauração de backup. Aplique as migrações antes da versão que depende delas. A migração de fluxo de caixa adiciona uma coluna gerada em gastos e pode adquirir bloqueio durante a atualização. Execute em uma janela adequada e confira os índices e as restrições depois.

## Confirmar cadastro e recuperação de senha

Em **Authentication → URL Configuration** do Supabase, configure a **Site URL** do ambiente e autorize `<APP_URL>/confirm-email` e `<APP_URL>/reset-password`. Para desenvolvimento, autorize as mesmas rotas em `http://localhost:3000`. Mantenha a variável `{{ .ConfirmationURL }}` nos templates **Confirm signup** e **Reset Password**. Habilite confirmação de e-mail e configure um provedor SMTP para enviar mensagens aos usuários reais. [Guia de redirects](https://supabase.com/docs/guides/auth/redirect-urls) · [Guia de SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

Se houver HTTP 500 ao solicitar ou gerar um link, consulte **Logs → Auth** e, se necessário, **Logs → Postgres** do projeto. Confirme a causa antes de mudar SMTP, templates ou o esquema Auth. [Diagnóstico de erros 500 do Supabase](https://supabase.com/kb/troubleshooting/resolving-500-status-authentication-errors-7bU5U8)

## Validar o Preview

1. Rode `npm ci`, `npm test`, `npm run test:browser` e `npm audit --omit=dev`. Faça o build e publique em Preview usando as configurações de um ambiente separado.
2. Crie duas contas descartáveis pelo app e confirme os e-mails recebidos. Rode `npm run test:integration` com as credenciais de teste e `TEST_BASE_URL` apontando para o Preview. Confirme que uma conta não consegue ler, editar ou excluir os registros da outra.
3. Solicite uma recuperação, abra o e-mail, defina uma nova senha e valide o login. Confira também links vencidos, logout e acesso com sessão expirada.
4. Confira no painel um gasto fixo ocultado em um único mês e uma compra em três parcelas iniciada em dezembro. Compare o total mensal, anual e a soma de todas as parcelas.
5. Com a migração de formas de pagamento aplicada, altere o cartão de um gasto fixo só no mês e depois desse mês em diante. Confira o histórico anterior, arquive o cartão e confirme que o vínculo continua visível nos gastos existentes.

## Publicar

Publique a partir de um commit revisado com arquivos de aplicação, migrações e testes. Mantenha planilhas, relatórios, dumps e arquivos de ambiente fora do commit. Promova a versão depois de validar o Preview e rode `node scripts/check-deployment.js <origem HTTPS>` no domínio estável.

Na transição inicial, capture o deploy que atende ao domínio oficial e desligue a atribuição automática temporariamente. Prepare o primeiro build Git da `main`, compare o SHA, confira a configuração de produção e valide o login e a leitura de dados com contas de teste. Promova o build e verifique o domínio. Se precisar reverter o aplicativo, volte ao deploy anterior na Vercel e valide a compatibilidade com o esquema atual. [Promoção e rollback na Vercel](https://vercel.com/docs/deployments/promoting-a-deployment)

No Supabase, valide limites de autenticação e recuperação, SMTP e preferências de sessão. O aplicativo limita tentativas por origem em cada processo. Avalie as regras de Firewall da Vercel antes de configurar um limite de borda, incluindo limites do plano e eventual cobrança. [Limites do Supabase](https://supabase.com/docs/guides/auth/rate-limits) · [Rate limiting na Vercel](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting)

Nos logs da Vercel, acompanhe eventos `api_request` por tipo de rota, duração e status. As respostas da API têm `X-Request-ID` e `Server-Timing`. Confira alertas do Supabase e o procedimento de backup e restauração. Para rollback, reutilize um deploy conhecido e confira a compatibilidade da API com o esquema atualizado.
