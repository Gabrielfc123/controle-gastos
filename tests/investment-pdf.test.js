const { test } = require('node:test');
const assert = require('node:assert/strict');
const { consolidatedPdf, makePdf } = require('./fixtures/investment-pdf');
const { InvestmentPdfError, parseInvestmentPdf } = require('../lib/investment-pdf');

test('reads B3 positions, received income, and trades as printed', async () => {
  const result = await parseInvestmentPdf(consolidatedPdf());
  assert.equal(result.period, '2024-02');
  const { positions, income, trades } = result;
  assert.deepEqual(positions.map(({ key, ...details }) => details), [
    { kind: 'Ações', symbol: 'ORIG3', name: 'EMPRESA MODELO', institution: 'CORRETORA EXEMPLO', quantity: 1.23456789, valueCents: 7445 },
    { kind: 'Renda fixa', symbol: 'CDB', name: 'BANCO TESTE S.A.', institution: 'BANCO TESTE S.A.', maturity: '2028-02-29', quantity: 8, valueCents: 963 },
    { kind: 'Renda fixa', symbol: 'CDB', name: 'BANCO TESTE S.A.', institution: 'BANCO TESTE S.A.', maturity: '2028-02-29', quantity: 3, valueCents: 638 },
    { kind: 'FIIs', symbol: 'MODL11', name: 'FUNDO MODELO IMOBILIÁRIO', institution: 'CORRETORA EXEMPLO', quantity: 3, valueCents: 5503 },
  ]);
  assert.deepEqual(income, [
    { symbol: 'MODL11', name: 'FUNDO MODELO IMOBILIÁRIO', institution: 'CORRETORA EXEMPLO', date: '2024-02-13', type: 'Rendimento', quantity: 3, valueCents: 130 },
  ]);
  assert.deepEqual(trades, [
    { symbol: 'ORIG3', originalCode: 'ORIG3F', institution: 'CORRETORA EXEMPLO', date: '2024-02-29', buyQuantity: 3, sellQuantity: 5, buyPriceCents: 655, sellPriceCents: 777 },
  ]);
  assert.deepEqual(Object.keys(result).sort(), ['income', 'period', 'positions', 'trades']);
  assert.doesNotMatch(JSON.stringify(result), /DADOS SINTÉTICOS|00000000000|CPF\/CNPJ/);
});

test('preserves duplicate CDB positions with distinct keys stable across row order', async () => {
  const normal = await parseInvestmentPdf(consolidatedPdf());
  const reordered = await parseInvestmentPdf(consolidatedPdf({ reverseCdb: true }));
  const cdbKeys = (positions) => Object.fromEntries(positions.filter(({ symbol }) => symbol === 'CDB').map(({ quantity, key }) => [quantity, key]));
  assert.equal(new Set(normal.positions.map(({ key }) => key)).size, 4);
  assert.deepEqual(cdbKeys(normal.positions), cdbKeys(reordered.positions));
});

test('reads a table across consecutive pages with repeated column headers and a final total', async () => {
  const report = await parseInvestmentPdf(consolidatedPdf({ continuation: 'with-header', stockTotal: 'R$ 82,67' }));
  assert.deepEqual(report.positions.filter(({ kind }) => kind === 'Ações').map(({ symbol, valueCents }) => [symbol, valueCents]),
    [['ORIG3', 7445], ['TEST4', 822]]);
});

test('reads quantities whose JSON representation preserves the printed decimal', async () => {
  const report = await parseInvestmentPdf(consolidatedPdf({ stockQuantity: '123456789,1' }));
  assert.equal(report.positions[0].quantity, 123456789.1);
});

function rejectedPdf(error) {
  return error instanceof InvestmentPdfError && error.status === 422 && !/CPF|00000000000|token/i.test(error.message);
}

test('rejects malformed PDFs, unrelated PDFs, and oversized buffers with a client error', async () => {
  await assert.rejects(parseInvestmentPdf(Buffer.from('private token')), rejectedPdf);
  await assert.rejects(parseInvestmentPdf(makePdf([[[37, 700, 'Unrelated file']]])), rejectedPdf);
  await assert.rejects(parseInvestmentPdf(Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1024 * 1024)])), rejectedPdf);
});

for (const [name, options] of [
  ['mismatched reported totals', { stockTotal: 'R$ 74,46' }],
  ['impossible payment dates', { paymentDate: '30/02/2024' }],
  ['out-of-period payments', { paymentDate: '01/03/2024' }],
  ['inconsistent income section period', { incomePeriod: 'Março de 2024' }],
  ['unsupported nonempty reimbursements', { reimbursements: 'Dados de reembolso' }],
  ['unsupported position categories', { extraPosition: 'Posição - Tesouro Direto' }],
  ['a missing page', { omitPage: true }],
  ['an unrecognized table continuation', { continuation: 'without-header', stockTotal: 'R$ 82,67' }],
  ['a continuation whose final total omits an earlier page', { continuation: 'with-header', stockTotal: 'R$ 8,22' }],
  ['more than eight quantity decimals', { stockQuantity: '0,123456789' }],
  ['quantities outside the persisted field range', { stockQuantity: '100000000000' }],
  ['quantity decimals that cannot round-trip as a Javascript number', { stockQuantity: '90071992547409,12345678' }],
  ['trade quantities that do not reconcile', { netQuantity: '-1' }],
]) {
  test(`rejects ${name}`, async () => {
    await assert.rejects(parseInvestmentPdf(consolidatedPdf(options)), rejectedPdf);
  });
}
