# Entrada do valor de compra parcelada

Aprovado no protótipo local. No cadastro de um gasto avulso no crédito, a pessoa informa o valor total ou o valor de uma parcela. A tela mostra o total e a distribuição em centavos antes de salvar.

- O total é o modo inicial. Na entrada por parcela, o total é calculado em centavos. A API continua recebendo o valor total e a quantidade de parcelas.
- Crédito e débito continuam compartilhando o cadastro e o gerenciamento de cartões. As telas de cartão usam o mesmo modal e preservam o rascunho. A edição de gastos existentes conserva as regras de recorrência, vigência e parcelamento.
- Campos equivalentes usam a mesma largura e altura. Seletores usam o mesmo recuo para a seta. Em telas estreitas os campos de pagamento e cartão empilham.
- Verificar a distribuição de sobra de centavos, conversão dos modos, mudança de pagamento, rascunho entre telas, criação de cartão em lista longa, ações de cartões, vigência de gastos fixos e leitura de lançamentos antigos.

## Design System

Na próxima revisão do Design System, incorporar o seletor com seta recuada e espaço reservado para o texto, a escolha de modo de valor, o resumo de total e parcelas sem moldura e a navegação entre telas de um modal que preserva o formulário. Documentar os tokens e os estados de foco, erro e responsividade antes de replicar nas demais telas.
