# Fluxo de trabalho do Controle de Gastos

Use o fluxo conforme o impacto da solicitação. Ajustes pequenos com escopo claro podem partir direto para a implementação e a verificação. Pedidos de análise ou de protótipo terminam na entrega solicitada.

## 1. Entender o ajuste

- Leia a solicitação, a implementação atual e o protótipo ou decisão aprovada, se houver. Identifique o comportamento esperado, o que está dentro do escopo e as decisões de produto em aberto.
- Preserve as funcionalidades e ações existentes também nos protótipos. O layout pode mudar para acomodar uma melhoria. Remover ou ocultar um recurso exige pedido explícito ou aprovação do usuário.
- Use `superpowers:brainstorming` para funcionalidades novas ou mudanças de comportamento que precisam de desenho. Para mudanças de interface, combine `frontend-design` e `design-system-patterns`. Use `web-design-guidelines` para revisar acessibilidade e uso.
- Reaproveite componentes e tokens do Design System. Alinhe rótulos e mantenha a mesma altura e largura para campos equivalentes na mesma linha. Em telas estreitas, empilhe os campos com a mesma largura quando necessário.
- Em protótipos e evoluções, controles que ocupam a mesma coluna devem compartilhar a grade e o espaçamento entre colunas, inclusive quando misturam rádios, seletores e campos numéricos. Confira a borda inicial de cada controle no navegador em larguras de computador e celular.

## 2. Registrar requisitos e aceite

- Use `deliver-prd` para consolidar as regras de uma mudança relevante em um PRD. Reaproveite a proposta aprovada e indique as decisões ainda pendentes. Guarde PRDs de funcionalidades em `docs/product/`.
- Passe o PRD por `deliver-edge-cases` e depois por `deliver-acceptance-criteria`. Escreva critérios observáveis e vincule cada um ao teste que o comprova.
- Considere os lançamentos existentes, o histórico, a virada de período, a distribuição de centavos e o isolamento por conta quando essas regras forem afetadas. Por exemplo, ao arquivar um cartão usado, ele sai da seleção de novos gastos e continua identificado nos lançamentos antigos.

## 3. Planejar, implementar e revisar

- Use `superpowers:writing-plans` quando houver várias etapas. Para regressões e comportamentos novos, use `superpowers:test-driven-development` com casos que exercitem o fluxo real. Use `superpowers:systematic-debugging` para falhas com causa indefinida.
- Use `supabase:supabase` quando houver mudanças no Supabase e `supabase:supabase-postgres-best-practices` quando o trabalho envolver consultas, políticas RLS ou migrações. Use `security-best-practices` em revisões defensivas de autenticação, permissões, API e tratamento de arquivos.
- Preserve dados existentes e mantenha a revisão concentrada no escopo da solicitação. Use `superpowers:requesting-code-review` nas mudanças de maior impacto.

## 4. Verificar e publicar

- Use `superpowers:verification-before-completion`. Em mudanças de código, rode `npm test` e, para mudanças de interface ou no fluxo de ponta a ponta, `npm run test:browser`. Valide os critérios que envolvem dispositivo, tema, teclado, dados antigos ou duas contas quando se aplicarem.
- Nas solicitações de publicação, use `deployments-cicd` junto com [DEPLOY.md](DEPLOY.md). Confirme o ambiente e o conjunto de mudanças, valide o pacote antes de promover e confira o domínio publicado. Registre o resultado dos testes, o estado da publicação e o que ficou pendente.
