# Proposta de design system para o Controle de Gastos

Esta é uma proposta para revisão. A [prévia navegável](../prototypes/design-system.html) usa números fictícios e mostra Gastos e Dashboard nos dois temas. O plano descreve a adoção posterior na aplicação.

## Objetivos

- Permitir que a pessoa entenda quanto gastou no mês, encontre o último lançamento e abra seus detalhes sem interpretar colunas desnecessárias.
- Dar a cada tela uma responsabilidade clara, com os mesmos padrões de navegação, leitura de valores, formulários e feedback.
- Fazer claro e escuro funcionarem com a mesma hierarquia, incluindo foco, erros, estados vazios e controles nativos.
- Preservar os cálculos, o histórico e o isolamento entre contas durante a adoção. Alterações de regra financeira exigem decisão própria e cenários de regressão.

## Diagnóstico da interface atual

| Onde | O que encontrei | O que proponho |
| --- | --- | --- |
| [Gastos](../frontend/index.html#L631) | Já tem total do mês, divisão entre fixos e variáveis, filtros, ordenação por cadastro e detalhes. O filtro de tipo coloca Crédito junto de Fixo e Variável. | Manter os recursos e oferecer filtros independentes de recorrência e cartão. Exibir o total mensal acima da busca e o subtotal filtrado ao lado dos resultados. |
| [Formulário de gasto](../frontend/index.html#L723) | Dia, parcelas e observação aparecem junto dos dados essenciais. Vários rótulos dos formulários de gasto e receita estão visualmente próximos do campo, sem associação programática. | Priorizar descrição, valor total e categoria. Usar rótulos associados, erros no campo e mostrar os detalhes opcionais por demanda. |
| [Dashboard](../frontend/index.html#L607) | Já inclui barras por categoria, recortes por tipo e duas listas com critérios diferentes. | Dar uma posição principal para saldo e totais do mês, manter barras com valor e porcentagem e fazer as duas listas abrirem o mesmo detalhe de Gastos. |
| [Configurações](../frontend/index.html#L687) | Categorias de gasto e tipos de receita ficam na mesma tela, com a ordenação de categorias já disponível por botões. | Dar um bloco a cada assunto, explicar onde a ordem é usada e tornar tema e preferências identificáveis. |
| [Estilos gerais](../frontend/index.html#L15) e [Investimentos](../frontend/investments.css) | O tema principal usa valores escuros e há estilos locais para Investimentos. Há controles principais com remoção de contorno e tratamento de foco parcial. | Compartilhar tokens por finalidade e estilos de foco, integrar os estilos de Investimentos por etapas e testar o tema nos componentes carregados dinamicamente. |

O diagnóstico foi feito no código do workspace. A validação com fluxos reais e a auditoria completa de acessibilidade fazem parte do plano de implementação.

## Responsabilidade de cada tela

| Tela | Pergunta principal | Ações e critérios |
| --- | --- | --- |
| Dashboard | Como fechou o mês? | Receita, gastos, saldo e taxa de poupança. A composição fixo/variável fica junto de Gastos. Barras de categoria, 10 últimos cadastrados do período e 10 maiores valores que pesam no mês. |
| Gastos | O que saiu e como encontro ou corrijo um lançamento? | Adicionar, buscar, filtrar, ordenar, abrir detalhes, editar e excluir. Ordenação inicial pelo cadastro mais recente. Separar valor do mês, valor total e parcela; manter dias e observações disponíveis no detalhe e na visão completa. |
| Receitas | O que entrou no mês e de onde veio? | Cadastrar e editar entradas, distinguir recorrência e tipo de receita e manter descrições individuais, como as fontes de salário registradas. Um total do mês ajuda a conferir os itens. |
| Investimentos | O que tenho e o que mudou na carteira? | Manter Carteira, Movimentações e Proventos, com referência de data e origem dos registros. Importar B3 em duas etapas, revisão e confirmação, com indicação de relatório histórico ou posição atualizada. Manter a gestão da carteira separada do fluxo de caixa mensal. |
| Anual | Como os meses se comparam? | Comparar receita, despesa, saldo e poupança ao longo do ano. Destacar o período em leitura. Propor atalho para abrir o mês no Dashboard e preservar a tabela completa para comparação. |
| Configurações | Como personalizo o aplicativo? | Gerir categorias e ordem, tipos de receita e preferência de aparência. Explicar o impacto ao editar ou excluir opções usadas por lançamentos. |
| Acesso | Como entro, cadastrei minha conta ou recupero o acesso? | Unificar o padrão dos campos, manter instruções específicas em cada fluxo e testar login, recuperação e redefinição com preenchimento por gerenciador de senhas. |

## Fluxos e campos que merecem revisão

**Novo gasto.** Começar com descrição, valor total e categoria. A recorrência aparece como “Avulso” ou “Fixo mensal”. “Cartão de crédito” é uma marcação independente dentro de pagamento. “Parcelado” abre quantidade de parcelas e mostra uma estimativa por mês, com o cálculo final vindo da regra em centavos. Opcionais ficam acessíveis em “Mais detalhes”. A regra atual impede fixo com parcelamento. O formulário deve explicar isso no momento da escolha, sem apagar dados digitados em silêncio.

**Dia e datas.** A base atual usa dia opcional e período de referência, além da data técnica de cadastro. Proponho “Dia do mês” no cadastro e “Cadastrado em” na ordenação e nos detalhes. Uma data completa de compra ou de vencimento exige confirmar a semântica, tratar dados antigos e decidir como interage com o período antes de alterar o formato.

**Parcela.** Uma compra de R$ 10.000,00 em 4 parcelas entra no ranking do mês por R$ 2.500,00 quando essa é a parcela daquele mês. A linha mostra “3 de 4” e “Total da compra de R$ 10.000,00”. O detalhe mostra as três informações juntas. Preservar centavos, virada do ano e registros antigos.

**Filtros.** Categoria e recorrência podem ser combinadas com cartão. O total do mês permanece visível e, quando há filtro, aparece um subtotal identificado. O estado “Nenhum resultado para os filtros” oferece limpar filtros. O estado “Nenhum gasto no mês” oferece adicionar um gasto.

**Receitas e investimentos.** Em Receitas, padronizar descrição, valor e tipo sem fundir fontes de renda. Em Investimentos, revisar a linguagem de data, origem, posição manual, disponibilidade do custo e estado da importação. A proposta depende de conferir cada campo contra o funcionamento atual antes de mudar sua apresentação.

## Direção visual proposta

Evoluir o índigo que o aplicativo já usa e dar prioridade aos números, ao período e às relações entre totais. Superfícies neutras, bordas discretas e barras proporcionais deixam as ações e a composição dos valores identificáveis. O modo claro usa cinza azulado no fundo e superfícies brancas. O escuro usa fundo azul-marinho e superfícies elevadas um pouco mais claras.

| Finalidade | Claro | Escuro |
| --- | --- | --- |
| Fundo | `#F3F5FA` | `#0E1321` |
| Superfície | `#FFFFFF` | `#181F31` |
| Texto principal | `#20243A` | `#EDF0FB` |
| Texto secundário | `#515A70` | `#AEB9D1` |
| Ação principal | `#4B43CE` | `#B5B2FF` |
| Positivo | `#17684F` | `#75D9B5` |
| Atenção | `#8A5015` | `#F5C179` |
| Erro ou remoção | `#A33749` | `#FFA5B2` |

- **Tipografia.** Inter para títulos, navegação, campos e valores. Usar pesos de 400 a 700 para distinguir texto de apoio, ações e títulos. Escala proposta de 12, 14, 16, 20, 24, 32 e 48 px, em unidades relativas na interface. Em valores e porcentagens, usar algarismos tabulares para dar a todos os dígitos a mesma largura e alinhar os valores à direita nas tabelas.
- **Espaçamento e forma.** Escala de 4, 8, 12, 16, 24, 32 e 48 px. Controles com raio de 8 px, superfícies de resumo com 12 px e diálogos com 16 px. Alvos de interação de 44 px no celular.
- **Componentes.** Botões primário, secundário e destrutivo; campos com rótulo, ajuda e erro; navegação; seletor de período; tabela ordenável; lista compacta; barras de categoria e composição; detalhe de lançamento; avisos e estados de carregamento, vazio e falha.
- **Temas.** Proponho “Seguir dispositivo” como padrão, com escolha explícita de claro ou escuro salva no navegador. O protótipo mostra os dois temas e permite isolá-los. Na aplicação, aplicar a escolha antes da primeira pintura, observar a mudança do sistema quando em automático e manter uma revisão de contraste por componente.
- **Celular.** Priorizar descrição, valor do mês e informação de parcela. Preservar o acesso aos outros dados pelo detalhe. Manter ordenação acessível no celular e usar pouco espaço vertical nos filtros. Verificar de 320 px até desktop e com ampliação.
- **Acessibilidade.** Usar texto junto a indicadores de cor, foco visível, estados anunciados e diálogos com fechamento por Escape e retorno de foco. Buscar WCAG 2.2 AA, com contraste de pelo menos 4,5:1 para texto comum. [Contraste](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) · [Refluxo](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)

## Abordagens consideradas

| Abordagem | Consequência |
| --- | --- |
| Adoção gradual no frontend atual, recomendada | Criar tokens CSS e componentes compartilhados, pilotar em Gastos e Dashboard e aplicar os padrões às demais telas após a validação. Permite validar os cálculos e a usabilidade a cada etapa. |
| Projeto paralelo para redesenhar todas as telas | Permite rever a navegação como um conjunto desde o começo, mas exige manter duas interfaces durante a transição e aumenta a quantidade de fluxos financeiros que precisam ser revalidados juntos. |

## Plano de adoção

Os estilos compartilhados definem aparência e estados. Cada tela controla seus filtros, período e ações. Os componentes exibem os valores já calculados pelo aplicativo. As regras de recorrência, parcelas, acesso e importação permanecem nos pontos que já são responsáveis por elas.

| Etapa | Trabalho | Critério de saída |
| --- | --- | --- |
| 1. Validar a proposta | Comparar temas e densidade, testar a prévia e confirmar termos de cadastro. Inventariar estados das telas a migrar. | Direção visual e escopo do piloto aprovados, com decisões sobre data e forma de pagamento registradas. |
| 2. Criar a fundação de UI | Extrair escala e tokens semânticos do CSS principal. Criar componentes compartilhados no HTML/CSS/JS existente, com tema, foco e estados. Registrar exemplos e casos de uso no repositório. | Ambos os temas passam nas verificações de contraste e teclado nos componentes de referência. |
| 3. Pilotar em Gastos e Dashboard | Aplicar os componentes, revisar agrupamento do formulário, separar filtros e padronizar período, composição e detalhe. | Testar registro, edição, ordenação, filtros e valores do mês, inclusive parcelas, virada de ano e registros antigos sem dia. Conferir equivalência dos totais antes e depois. |
| 4. Migrar as outras telas | Levar o padrão a Receitas, Anual, Configurações, Investimentos e acesso. Conferir os fluxos de reordenação, importação B3 e recuperação de conta. | Cenários de teclado, tela estreita, estados de falha e fluxos existentes verificados em claro e escuro. |
| 5. Validar e publicar | Rodar os testes locais existentes e os testes de interface necessários para proteger as mudanças. Validar em homologação com dados de teste e duas contas quando houver mudanças de API ou persistência. | Checar sem regressões de cálculo, login, importação ou isolamento entre contas e registrar como reverter a versão publicada. |

## Decisões para revisar

- A direção proposta mantém o índigo do aplicativo e adota Inter como família tipográfica do design system. A prévia usa fundos mais claros no modo claro e um escuro azulado com maior distinção entre os níveis.
- A preferência inicial por seguir o dispositivo, a organização do formulário e o piloto em Gastos e Dashboard foram escolhas desta proposta.
- A decisão de produto mais importante é o que “Dia do mês” deve representar no uso diário. A primeira versão pode manter a semântica atual e revisar o rótulo junto com você.
