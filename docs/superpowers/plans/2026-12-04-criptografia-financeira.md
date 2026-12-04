# Plano de implementação da criptografia financeira

**Objetivo** Preservar a experiência atual e impedir leitura direta de conteúdo financeiro no Supabase.

**Arquitetura** Criptografia autenticada no backend Node, com chave sensível por ambiente. PostgreSQL mantém o isolamento por conta, as referências e a leitura compatível durante a migração.

**Especificação** [Criptografia dos dados financeiros](../../product/criptografia-financeira.md)

- [x] Testar a criptografia por conta, tipo de registro, identidade e campo. Implementar a cifra e a leitura compatível.
- [x] Adicionar a migração de schema e preservar restrições de integridade. Cobrir representações antiga e nova em PostgreSQL.
- [x] Integrar despesas, receitas, ajustes, cartões e investimentos aos fluxos da API. Comparar os contratos de API e garantir que o conteúdo gravado esteja cifrado.
- [x] Testar migração de histórico, reexecução, concorrência e bloqueio de gravações em claro.
- [ ] Validar CI e ambiente de homologação antes da alteração em produção. Confirmar reversão compatível, preservar chaves e verificar histórico e domínio após a publicação.
