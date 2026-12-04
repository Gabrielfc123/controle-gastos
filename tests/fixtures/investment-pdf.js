const { writeFileSync } = require('node:fs');

const TITLE = 'Relatório mensal consolidado';
const EMPTY = 'Você não possui dados disponíveis no período selecionado.';
const row = (y, columns) => columns.map(([x, value]) => [x, y, value]);

function makePdf(pages) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  for (const [index, lines] of pages.entries()) {
    const stream = lines.map(([x, y, value]) => {
      const hex = Buffer.from(value, 'latin1').toString('hex');
      const fontSize = y === 776 ? 17 : x === 37 && value.includes(' - ') && y > 670 ? 12 : 9;
      return `BT /F1 ${fontSize} Tf 1 0 0 1 ${x} ${y} Tm <${hex}> Tj ET\n`;
    }).join('');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  }
  let contents = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(contents.length);
    contents += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = contents.length;
  contents += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) contents += `${String(offset).padStart(10, '0')} 00000 n \n`;
  contents += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(contents, 'latin1');
}

function consolidatedPdf({
  reverseCdb = false,
  stockQuantity = '1,23456789',
  stockTotal = 'R$ 74,45',
  paymentDate = '13/02/2024',
  incomePeriod = 'Fevereiro de 2024',
  netQuantity = '-2',
  reimbursements = EMPTY,
  extraPosition = '',
  omitPage = false,
  continuation = '',
} = {}) {
  const cdbRows = [
    [[37, 'CDB - BANCO TESTE S.A.'], [192, 'BANCO TESTE S.A.'], [265, '29/02/2028'], [341, '8'], [454, 'R$ 1,20'], [520, 'R$ 9,63']],
    [[37, 'CDB - BANCO TESTE S.A.'], [192, 'BANCO TESTE S.A.'], [265, '29/02/2028'], [341, '3'], [454, 'R$ 2,11'], [520, 'R$ 6,38']],
  ];
  if (reverseCdb) cdbRows.reverse();
  const pages = [
    [
      ...row(746, [[37, 'DADOS SINTÉTICOS | CPF/CNPJ:'], [191, '00000000000']]),
      [37, 727, 'Data: 02/2024'], [37, 695, 'Posição'], [37, 653, 'Posição - Ações'],
      ...row(618, [[37, 'Produto'], [152, 'Tipo'], [184, 'Instituição'], [331, 'Quantidade'], [398, 'Preço de fechamento'], [498, 'Valor Atualizado']]),
      ...row(592, [[37, 'ORIG3 - EMPRESA MODELO'], [152, 'ON'], [184, 'CORRETORA EXEMPLO'], [339, stockQuantity], [442, 'R$ 60,00'], [520, 'R$ 74,45']]),
      [541, 559, 'Total'], [520, 542, stockTotal],
      [37, 484, 'Posição - CDB - Certificado de Depósito Bancário'],
      ...row(449, [[37, 'Produto'], [192, 'Instituição'], [265, 'Vencimento'], [327, 'Quantidade'], [390, 'Preço unitário atualizado'], [499, 'Valor atualizado']]),
      ...row(424, cdbRows[0]), ...row(398, cdbRows[1]),
      [541, 365, 'Total'], [520, 348, 'R$ 16,01'],
      ...(extraPosition ? [[37, 287, extraPosition]] : []),
    ],
    [
      [37, 724, 'Posição - FII - Fundo de Investimento Imobiliário'],
      ...row(689, [[469, 'Preço de'], [538, 'Valor']]),
      ...row(684, [[37, 'Produto'], [254, 'Tipo'], [290, 'Instituição'], [394, 'Quantidade']]),
      ...row(678, [[459, 'fechamento'], [520, 'Atualizado']]),
      ...row(652, [[37, 'MODL11 - FUNDO MODELO'], [290, 'CORRETORA'], [547, 'R$']]),
      ...row(647, [[254, 'Cotas'], [409, '3'], [475, 'R$ 18,34']]),
      ...row(642, [[37, 'IMOBILIÁRIO'], [290, 'EXEMPLO'], [527, '55,03']]),
      [541, 609, 'Total'], [520, 592, 'R$ 55,03'],
    ],
    [
      [37, 733, 'Proventos recebidos'], [37, 697, `Proventos recebidos - ${incomePeriod}`],
      ...row(662, [[300, 'Tipo de'], [497, 'Preço'], [538, 'Valor']]),
      ...row(657, [[37, 'Produto'], [243, 'Pagamento'], [359, 'Instituição'], [437, 'Quantidade']]),
      ...row(651, [[300, 'evento'], [493, 'unitário'], [534, 'líquido']]),
      ...row(626, [[359, 'CORRETORA']]),
      ...row(621, [[37, 'MODL11 - FUNDO MODELO'], [510, 'R$'], [547, 'R$']]),
      ...row(615, [[245, paymentDate], [300, 'Rendimento'], [451, '3']]),
      ...row(610, [[37, 'IMOBILIÁRIO'], [505, '0,43'], [538, '1,30']]),
      [359, 605, 'EXEMPLO'], [541, 575, 'Total'], [520, 558, 'R$ 1,30'],
    ],
    [],
    [[37, 733, 'Reembolsos de empréstimos de ativos'], [37, 705, 'Reembolsos de empréstimos de ativos - Fevereiro de 2024'], [37, 685, reimbursements]],
    [
      [37, 733, 'Negociação'],
      [37, 720, 'Contempla apenas os valores de investimentos em renda variável como ações, BDRs, ETFs, FIIs e derivativos.'],
      [37, 677, 'Resumo dos negócios no período'],
      ...row(642, [[268, 'Quantidade'], [325, 'Quantidade'], [382, 'Quantidade'], [440, 'Preço médio'], [502, 'Preço médio']]),
      ...row(637, [[37, 'Código'], [81, 'Período'], [135, 'Instituição']]),
      ...row(631, [[268, 'de compra'], [329, 'de venda'], [392, 'líquida'], [448, 'de compra'], [517, 'de venda']]),
      [135, 606, 'CORRETORA'],
      ...row(601, [[37, 'ORIG3F'], [81, '29/02/2024'], [284, '3'], [344, '5'], [399, netQuantity], [455, 'R$ 6,55'], [523, 'R$ 7,77']]),
      [135, 595, 'EXEMPLO'],
    ],
  ];
  if (continuation) {
    const stockHeader = pages[0].filter(([, y]) => y === 618).map(([x, , value]) => [x, 720, value]);
    const cdb = pages[0].filter(([, y]) => y < 500);
    pages[0] = pages[0].filter(([, y]) => y > 570);
    pages.splice(1, 0, [
      ...(continuation === 'with-header' ? stockHeader : []),
      ...row(690, [[37, 'TEST4 - COMÉRCIO EXEMPLO'], [152, 'PN'], [184, 'CORRETORA EXEMPLO'], [339, '2'], [442, 'R$ 4,11'], [520, 'R$ 8,22']]),
      [541, 657, 'Total'], [520, 640, stockTotal],
      ...cdb,
    ]);
  }
  const numbered = pages.map((body, index) => [
    [36, 776, TITLE], ...body, [29, 32, 'acesse investidor.B3.com.br'], [557, 32, `${index + 1}/${pages.length}`],
  ]);
  if (omitPage) numbered.splice(3, 1);
  return makePdf(numbered);
}

if (require.main === module) writeFileSync(process.argv[2], consolidatedPdf());
module.exports = { consolidatedPdf, makePdf };
