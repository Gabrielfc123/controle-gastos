# Controle de Gastos

Sistema multiusuário para controle de receitas e despesas. Inclui painel mensal, visão anual, categorias, recorrência, exceções por mês e compras parceladas.

## Desenvolvimento

Use Node.js 24. Copie `.env.example` para `.env.local` e preencha `SUPABASE_URL` e `SUPABASE_PUBLISHABLE_KEY` de um projeto Supabase de desenvolvimento. Use `APP_URL=http://localhost:3000` com o servidor local.

```sh
npm ci
npm run dev
npm test
```

O app abre em `http://localhost:3000`. Para preparar um banco vazio, execute `supabase/migrations.sql`, `supabase/migrations_v2.sql` e `supabase/migrations_v3.sql`, nessa ordem. Para atualizar um banco existente, aplique somente as migrações pendentes.

## Regras de lançamento

- Gastos fixos e receitas de tipo recorrente aparecem a partir do mês de origem. É possível editar ou ocultar um mês específico.
- Para novas compras parceladas, informe o valor total e o número de parcelas. Os centavos restantes são distribuídos nas primeiras parcelas. A edição da compra afeta todas as suas parcelas.
- Lançamentos anteriores à terceira migração mantêm o total no mês de origem. Alterar a quantidade de parcelas de um lançamento antigo passa a usar a distribuição mensal. Revise esses casos com o histórico em mãos.
- Os campos `month` da API usam `0` para janeiro e `11` para dezembro.

## Arquitetura e testes

- `frontend/index.html` contém a interface. `handlers/` contém as rotas da API usadas pelo servidor local e pela função em `api/router.js`.
- A autenticação usa o Supabase Auth. O navegador recebe um cookie `HttpOnly` e o banco executa operações sob as políticas RLS do usuário. A sessão local expira no prazo do token do Supabase e o usuário pode entrar novamente.
- `npm test` testa o contrato da API e os cálculos com fixtures locais. `npm run test:integration` grava lançamentos de teste em homologação. Configure `TEST_BASE_URL`, `TEST_EMAIL`, `TEST_PASSWORD`, `TEST_OTHER_EMAIL` e `TEST_OTHER_PASSWORD` com duas contas confirmadas e descartáveis.

O procedimento de homologação e publicação está em [DEPLOY.md](DEPLOY.md).
