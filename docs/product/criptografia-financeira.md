# Criptografia dos dados financeiros

O administrador do Supabase precisa conseguir operar o banco sem ler os valores, descrições e posições financeiras. A aplicação continua usando a sessão do Supabase Auth e mantém a interface e os contratos atuais de API.

O servidor cifra antes de gravar. A chave de cada ambiente fica em uma variável sensível da Vercel, fora do Supabase. A Vercel continua processando os registros para exibi-los ao titular autenticado. O banco mantém os identificadores, períodos, vínculos e metadados necessários para as regras de negócio.

- Preservar cadastro, leitura, edição, exclusão, totais, saldo, recorrências, parcelas, importação e conciliação B3 e formas de pagamento. Manter login e recuperação de senha.
- Proteger valores e textos de gastos, receitas, ajustes, nomes de cartões, descrições livres de pagamento e conteúdo dos relatórios e registros de investimento. As categorias e tipos de receita configurados pelo usuário continuam como cadastros de referência.
- Conservar as restrições de conta, as chaves de deduplicação de importação e receita, e os vínculos de cartão, relatório e conciliação durante a transição.
- Validar leitura das versões antiga e atual, migração interrompida, edição concorrente, reenvio de receita, transferência de parcela entre anos, cartão arquivado, relatório grande, adulteração de cifra e acesso de outra conta.
- Aplicar esquema compatível, ativar gravações cifradas, migrar os dados existentes com revisão por linha e conferir que registros antigos e novos retornam os mesmos valores. Só então bloquear gravações em claro. Backups anteriores seguem a retenção vigente.
