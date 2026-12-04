# Controle de Gastos

Sistema multiusuário para controle de receitas e despesas. Inclui painel mensal, visão anual, categorias, recorrência, exceções por mês e compras parceladas.

## Desenvolvimento

Use Node.js 24. Copie `.env.example` para `.env.local` e preencha `SUPABASE_URL` e `SUPABASE_PUBLISHABLE_KEY` de um projeto Supabase de desenvolvimento. Use `APP_URL=http://localhost:3000` com o servidor local.

```sh
npm ci
npm run dev
npm test
npm run test:browser
```

O app abre em `http://localhost:3000`. Para preparar um banco vazio, execute `supabase/migrations.sql` e as versões v2, v3 e v4 nessa ordem. Depois aplique os arquivos em `supabase/migrations/` por ordem de nome. Para atualizar um banco existente, compare o catálogo antes de aplicar as migrações pendentes.

## Regras de lançamento

- Gastos fixos e receitas de tipo recorrente aparecem a partir do mês de origem. É possível editar ou ocultar um mês específico.
- Para novas compras parceladas, informe o valor total e o número de parcelas. Os centavos restantes são distribuídos nas primeiras parcelas. A edição da compra afeta todas as suas parcelas.
- Lançamentos anteriores à terceira migração mantêm o total no mês de origem. Alterar a quantidade de parcelas de um lançamento antigo passa a usar a distribuição mensal. Revise esses casos com o histórico em mãos.
- Os campos `month` da API usam `0` para janeiro e `11` para dezembro.

## Arquitetura e testes

- `frontend/` contém a interface. `handlers/` contém as rotas da API usadas pelo servidor local e pela função em `api/router.js`. `npm run build` gera `dist/` com os nomes de arquivos versionados pelo conteúdo.
- O Supabase valida a sessão e aplica as políticas RLS do usuário. A opção **Salvar senha** permite renovar a sessão no mesmo navegador via cookie `HttpOnly`.
- `npm test` testa a API, os cálculos e as migrações com dados fictícios. Instale o Chromium com `npx playwright install chromium` antes de usar `npm run test:browser`, ou indique o executável existente em `CHROME_PATH`. O teste usa o build e um serviço Auth fictício em loopback.
- `npm run test:integration` grava lançamentos de teste em um ambiente isolado. Configure `TEST_BASE_URL`, `TEST_EMAIL`, `TEST_PASSWORD`, `TEST_OTHER_EMAIL` e `TEST_OTHER_PASSWORD` para duas contas confirmadas e descartáveis.

O procedimento de homologação e publicação está em [DEPLOY.md](DEPLOY.md).
