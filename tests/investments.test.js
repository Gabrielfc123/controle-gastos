const assert = require('node:assert/strict');
const { test } = require('node:test');
const { validateInvestmentRecord, reportFingerprint, decodeInvestmentPdf } = require('../lib/investments');

const reportId = '055e7db9-5061-4b01-a2ab-9eb4c8af1b37';

test('positions preserve exact cents and currency valuation and reject invalid amounts and dates', () => {
  const input = {
    symbol: ' VOO ', kind: 'ETFs', institution: 'Exemplo', date: '2026-11-30',
    valueCents: 872130, quantity: 0.02123, currency: 'USD', nativeValue: 1600.8,
    fxDate: '2026-11-30', costCents: 810000, user_id: reportId,
  };
  const data = validateInvestmentRecord('position', input);
  assert.equal(data.symbol, 'VOO');
  assert.equal(data.user_id, undefined);
  assert.equal(data.quantity, 0.02123);
  assert.equal(data.nativeValue, 1600.8);
  for (const change of [
    { valueCents: 9.2 }, { fxDate: undefined }, { date: '2026-02-30' },
    { fxDate: '2026-12-01' }, { quantity: 1.000000001 }, { currency: 'US' },
    { currency: 'ZZZ' }, { nativeValue: 0 }, { quantity: -1 },
  ]) assert.throws(() => validateInvestmentRecord('position', { ...input, ...change }), {status:400});
});

test('payment status and linked cost are validated before persistence', () => {
  const income = { symbol:'HGLG11', date:'2026-11-26', type:'Rendimento', valueCents:1397, status:'expected' };
  assert.deepEqual(validateInvestmentRecord('income', income), income);
  assert.throws(() => validateInvestmentRecord('income', {...income, status:'pending'}), {status:400});
  assert.throws(() => validateInvestmentRecord('income', {...income, valueCents:0}), {status:400});
  assert.deepEqual(validateInvestmentRecord('cost', {reportId,positionKey:'lot-01',valueCents:1250}),
    {reportId,positionKey:'lot-01',valueCents:1250});
  assert.throws(() => validateInvestmentRecord('cost', {reportId:'invalid',positionKey:'lot-01',valueCents:0}), {status:400});
});

test('report fingerprint is deterministic and preserves duplicates within a report', () => {
  const start = {period:'2026-11',positions:[{symbol:'CDB',valueCents:100}],income:[{valueCents:10},{valueCents:7}],trades:[]};
  assert.equal(reportFingerprint(start), reportFingerprint({...start,income:[...start.income].reverse()}));
  assert.notEqual(reportFingerprint(start), reportFingerprint({...start,income:[...start.income,start.income[0]]}));
  assert.notEqual(reportFingerprint(start), reportFingerprint({...start,period:'2026-12'}));
});

test('base64 boundary rejects invalid and oversized inputs before decoding', () => {
  const bytes = Buffer.from('%PDF-1.7\nfixture');
  assert.deepEqual(decodeInvestmentPdf(bytes.toString('base64')), bytes);
  for (const candidate of ['', 'data:application/pdf;base64,xxx', 'AAAA*===', 'abcd=a==']) {
    assert.throws(() => decodeInvestmentPdf(candidate), {status:400});
  }
  assert.throws(() => decodeInvestmentPdf('A'.repeat(1_500_000)), {status:413});
});
