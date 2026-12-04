# Formas de pagamento e cartões nos gastos

Proposta aprovada em 4 de dezembro de 2026. O fluxo de cadastro segue o protótipo. As trocas de pagamento de um gasto fixo valem somente para o mês escolhido ou a partir dele.

## O que a aplicação registra hoje

- O gasto guarda uma marcação de crédito. Essa marcação permite reconhecer um gasto antigo no crédito, mas não identifica o cartão nem distingue Pix, débito, dinheiro, boleto, transferência e outros meios.
- O cálculo atual aceita compras parceladas independentes dessa marcação. Alguns lançamentos antigos representam uma compra projetada ao longo dos meses e outros já representam o valor lançado em um mês.
- A edição mensal de um gasto fixo hoje grava descrição, valor, categoria, dia e observação. Alterar o cadastro original muda a base usada para projetar todos os meses da série.

## Regras propostas

1. Gasto antigo marcado como crédito aparece como **Cartão de crédito**, com o cartão por identificar. Os demais ficam como **Forma de pagamento não informada** até serem classificados. Editar descrição, observação ou outro campo existente mantém o pagamento e o parcelamento originais.
2. Gasto novo permite escolher Pix, cartão de crédito, cartão de débito, dinheiro, boleto, transferência ou **Outro meio**. A descrição livre de **Outro meio** é opcional. Trocar o meio antes de salvar pode preservar o texto no rascunho, mas o gasto salvo guarda apenas os detalhes do meio confirmado.
3. Crédito e débito usam a mesma lista de cartões da conta. Um vínculo novo exige um cartão ativo. Parcelas aparecem no crédito avulso. Compras parceladas antigas continuam editáveis e preservam o total, a divisão em centavos e os meses de projeção enquanto o parcelamento não for alterado.
4. O cadastro abre junto ao botão, acima da lista. O novo cartão volta selecionado no gasto. Renomear abre junto ao item e mantém seu identificador. A lista guarda somente apelidos de cartões. Os nomes são únicos por conta após remover espaços nas pontas e sem distinguir maiúsculas de minúsculas. Um nome de cartão arquivado pode ser recuperado reativando o cartão.
5. Um cartão sem vínculo pode ser removido. Um cartão citado por um gasto, inclusive por uma alteração mensal ou futura, deve ser arquivado. Ele sai da seleção de novos vínculos e continua visível nos registros que já o usam. Se o cartão estiver selecionado em um rascunho e for removido ou arquivado antes de salvar, o formulário pede outro cartão e mantém os demais dados.
6. Na edição de pagamento de um gasto fixo, oferecer **Só neste mês** e **Deste mês em diante**. A troca permanente mostra o pagamento da série e vale desde a ocorrência escolhida, até outra troca programada. Ela substitui uma troca pontual existente no mês escolhido e preserva as alterações pontuais dos meses posteriores. Os pagamentos dos meses anteriores são preservados. A edição do cadastro original dos demais campos segue a regra atual.
7. Na lista e nos detalhes, a forma de pagamento considera a ocorrência exibida. O filtro **Crédito** continua incluindo o histórico marcado como crédito. Registros sem forma conhecida só entram no filtro **Não informada** ou na visão **Todas**. Alterar o filtro não muda os totais gerais do mês.

## Critérios de aceite

| Cenário | Resultado verificável |
| --- | --- |
| Legado com e sem crédito, inclusive com parcelas | A abertura do detalhe e uma edição de observação preservam forma conhecida, total, meses e valor de cada parcela. |
| Crédito, débito e Outro meio no celular | O cadastro fica visível antes de uma lista de 20 cartões. Crédito avulso mostra parcelas. Débito usa o mesmo seletor e Outro meio apresenta texto opcional. |
| Cadastro, erro e cancelamento | Um nome vazio ou duplicado recebe indicação no campo. Salvar seleciona o cartão criado. Cancelar ou pressionar Esc devolve o foco ao botão e preserva o rascunho do gasto. |
| Renomear e arquivar | A mesma referência aparece nos gastos já vinculados. Após arquivar, ela some da seleção para novos vínculos e segue legível no histórico. |
| Cartão já vinculado ou arquivado durante a edição | Uma tentativa simultânea de remover e vincular não deixa registro órfão. Se o cartão ficou indisponível, o formulário preserva os campos e pede outra seleção. |
| Edição de gasto fixo | Uma troca pontual em abril afeta abril. Uma troca permanente em abril preserva janeiro a março e respeita alterações pontuais de meses posteriores. |
| Isolamento com duas contas | Cada conta lê e altera somente seus cartões. O banco recusa vínculo de um gasto ou alteração com um cartão pertencente à outra conta, inclusive fora da interface. |

O aceite combina testes de API e banco com duas contas, regressão de valores e projeções, e testes de navegador nos temas claro e escuro. A validação com teclado virtual em celular físico verifica a visibilidade do campo, dos erros e das ações do editor.

## Sequência de implementação

1. Rodar as regressões de histórico e isolamento contra o banco local. Adicionar a persistência dos cartões, do meio de pagamento e da vigência sem preencher retroativamente lançamentos antigos.
2. Integrar a API e aplicar a projeção por período na aba Gastos. Exercitar a troca mensal, a troca permanente, a recuperação de cartão indisponível e as compras legadas.
3. Integrar o formulário do protótipo e validar a navegação móvel com uma lista longa, testando cadastro, seleção, cancelamento e a posição do editor.
4. Revisar os vínculos e o fluxo de edição. Rodar as suítes do projeto e do navegador antes da validação em homologação.
