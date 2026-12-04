const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createFinancialPrivacy } = require('../lib/financial-encryption');
const { sealReport, openInvestment, sealRecord, investmentSourceSlot } = require('../lib/investment-privacy');

const key = Buffer.alloc(32, 7).toString('base64');
const owner = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const id = 'cccccccc-cccc-4ccc-cccc-cccccccccccc';
const secondId = 'dddddddd-dddd-4ddd-dddd-dddddddddddd';

test('financial fields are sealed independently and bind the account, record, table and field', () => {
  const privacy = createFinancialPrivacy(key);
  const input = { id, user_id: owner, name: 'Lançamento particular', amount: 42.01, obs: '', payment_description: null };
  const stored = privacy.sealFields('expenses', input);
  assert.equal(stored.name, null);
  assert.equal(stored.amount, null);
  assert.equal(stored.obs, null);
  assert.equal(stored.payment_description_sealed, null);
  assert.doesNotMatch(JSON.stringify(stored), /particular|42\.01/);
  assert.notEqual(stored.name_sealed, privacy.sealFields('expenses', input).name_sealed);
  assert.deepEqual(privacy.openFields('expenses', stored), input);
  for (const identity of [{...stored, user_id: other}, {...stored, id: secondId}]) {
    assert.throws(() => privacy.openFields('expenses', identity), /cifra/);
  }
  assert.throws(() => privacy.openFields('incomes', stored), /cifra/);
  assert.throws(() => privacy.openFields('expenses', {...stored, name_sealed: stored.amount_sealed}), /cifra/);
  const pieces = stored.name_sealed.split('.');
  pieces[3] = (pieces[3][0] === 'A' ? 'B' : 'A') + pieces[3].slice(1);
  assert.throws(() => privacy.openFields('expenses', {...stored, name_sealed: pieces.join('.')}), /cifra/);
  assert.throws(() => createFinancialPrivacy('invalid'), /FINANCIAL_DATA_KEY_V1/);
});

test('legacy and partially updated rows preserve the response and natural-month identity', () => {
  const privacy = createFinancialPrivacy(key);
  const legacy = { id, user_id: owner, name: 'Receita antiga', amount: 0.03 };
  assert.deepEqual(privacy.openFields('incomes', legacy), legacy);
  const patch = privacy.sealFields('incomes', { amount: 0.13 }, legacy);
  assert.deepEqual(privacy.openFields('incomes', {...legacy, ...patch}), {...legacy, amount: 0.13});
  const row = { expense_id: id, user_id: owner, year: 2026, month: 11, payment_description: 'Carteira digital' };
  const stored = privacy.sealFields('expense_payment_changes', row);
  assert.deepEqual(privacy.openFields('expense_payment_changes', stored), row);
  assert.throws(() => privacy.openFields('expense_payment_changes', {...stored, month: 10}), /cifra/);
  const original = 'a'.repeat(64);
  assert.equal(privacy.blind(owner, 'income-request', original), privacy.blind(owner, 'income-request', original));
  assert.notEqual(privacy.blind(owner, 'income-request', original), privacy.blind(other, 'income-request', original));
  assert.notEqual(privacy.blind(owner, 'income-request', original), privacy.blind(owner, 'investment-report', original));
});

test('investment reports and link records expose only the metadata needed for integrity', () => {
  const privacy = createFinancialPrivacy(key);
  const report = { id, user_id: owner, data: { period: '2026-11', positions: [{ key: 'PRIVATE_TICKER', valueCents: 12345 }], income: [{valueCents: 6666}], trades: [] } };
  const sealedReport = sealReport(privacy, report);
  assert.deepEqual(Object.keys(sealedReport).sort(), ['incomeCount', 'positionCount', 'sealed']);
  assert.doesNotMatch(JSON.stringify(sealedReport), /PRIVATE_TICKER|12345|6666/);
  assert.deepEqual(openInvestment(privacy, 'investment_reports', {...report, data: sealedReport}), report.data);
  const cost = { id: secondId, user_id: owner, kind: 'cost', data: { reportId: id, positionKey: 'PRIVATE_TICKER', valueCents: 9876 } };
  const capsule = sealRecord(privacy, cost, investmentSourceSlot(cost.data, report.data, cost.kind));
  assert.equal(capsule.positionKey, '0');
  assert.doesNotMatch(JSON.stringify(capsule), /PRIVATE_TICKER|9876/);
  assert.deepEqual(openInvestment(privacy, 'investment_records', {...cost, data: capsule}), cost.data);
  assert.throws(() => openInvestment(privacy, 'investment_reports', {...report, user_id: other, data: sealedReport}), /cifra/);
  assert.equal(investmentSourceSlot({...cost.data, positionKey: 'MISSING'}, report.data, cost.kind), -1);
});
