'use strict';

const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { createClient } = require('@supabase/supabase-js');
const { createServer } = require('../server');
const { consolidatedPdf } = require('../tests/fixtures/investment-pdf');

async function main() {
  const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const url = new URL(config.API_URL);
  assert.equal(url.protocol, 'http:');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use apenas o Supabase descartável do runner');
  const apiKey = config.PUBLISHABLE_KEY || config.ANON_KEY;
  const adminKey = config.SECRET_KEY || config.SERVICE_ROLE_KEY;
  assert.ok(apiKey && adminKey, 'O Supabase local precisa fornecer uma chave pública e uma administrativa');
  process.env.SUPABASE_URL = url.origin;
  process.env.SUPABASE_PUBLISHABLE_KEY = apiKey;
  process.env.FINANCIAL_DATA_KEY_V1 = randomBytes(32).toString('base64');

  const supabase = createClient(url.origin, adminKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const password = `Test-${randomBytes(20).toString('base64url')}!`;
  const emails = ['ci-first@example.test', 'ci-second@example.test'];
  for (const email of emails) {
    const { error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
    assert.ifError(error);
  }

  const server = createServer({ built: false });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.APP_URL = base;

  async function request(path, method, token, body, status = 200) {
    const response = await fetch(`${base}/api${path}`, {
      method,
      signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    assert.equal(response.status, status, `${method} ${path}`);
    return response.json();
  }

  try {
    const [owner, other] = await Promise.all(emails.map(email =>
      request('/auth/login', 'POST', null, { email, password })));
    assert.notEqual(owner.user.id, other.user.id);
    const card = await request('/expense-cards', 'POST', owner.token, { name: 'Cartão fictício' }, 201);
    const expense = await request('/expenses', 'POST', owner.token, {
      name: 'Mensalidade de teste', amount: 50, category: 'Casa', month: 0, year: 2026,
      is_fixed: true, payment_method: 'debit', card_id: card.id,
    }, 201);
    assert.equal(expense.payment_card.name, card.name);
    assert.deepEqual(await request('/expense-cards', 'GET', other.token), []);
    assert.deepEqual((await request('/cashflow?year=2026', 'GET', other.token)).expenses, []);
    await request('/expenses', 'POST', other.token, {
      name: 'Conta de teste', amount: 3, category: 'Casa', month: 1, year: 2026,
      payment_method: 'credit', card_id: card.id,
    }, 409);

    await request('/expense-payments', 'POST', owner.token, {
      expense_id: expense.id, month: 3, year: 2026, payment_method: 'other', payment_description: 'Transferência interna',
    });
    await request('/expense-overrides', 'POST', owner.token, {
      expense_id: expense.id, month: 4, year: 2026, payment_method: 'other', payment_description: 'Vale',
    }, 201);
    await request('/expense-overrides', 'POST', owner.token, {
      expense_id: expense.id, month: 4, year: 2026, obs: 'Mudança no comentário',
    }, 201);
    await request(`/expense-cards/${card.id}`, 'DELETE', owner.token, null, 409);
    await request(`/expense-cards/${card.id}`, 'PUT', owner.token, { action: 'archive' });
    const data = await request('/cashflow?year=2026', 'GET', owner.token);
    const saved = data.expenses.find(item => item.id === expense.id);
    assert.equal(saved.payment_method, 'debit');
    assert.ok(saved.payment_card.archived_at);
    assert.deepEqual(saved.payment_changes.map(item => [item.month, item.payment_method, item.payment_description]),
      [[3, 'other', 'Transferência interna']]);
    assert.equal(data.expenseOverrides[0].payment_description, 'Vale');
    assert.equal(data.expenseOverrides[0].obs, 'Mudança no comentário');
    const rawExpense = await supabase.from('expenses').select('name,amount,category,obs,name_sealed,amount_sealed,obs_sealed').eq('id', expense.id).single();
    assert.ifError(rawExpense.error);
    for (const field of ['name', 'amount', 'category', 'obs']) assert.equal(rawExpense.data[field], null);
    for (const field of ['name_sealed', 'amount_sealed', 'obs_sealed']) assert.match(rawExpense.data[field], /^v1\./);
    const rawCard = await supabase.from('expense_cards').select('name,name_sealed').eq('id', card.id).single();
    assert.ifError(rawCard.error);
    assert.equal(rawCard.data.name, null);
    assert.match(rawCard.data.name_sealed, /^v1\./);
    assert.equal((await request('/expense-cards', 'GET', owner.token))[0].name, card.name);

    const types = await request('/income-types', 'GET', owner.token);
    const input = { name: 'Receita de teste', amount: 17.05, type_id: types[0].id, month: 5, year: 2026, request_key: randomUUID() };
    const income = await request('/incomes', 'POST', owner.token, input, 201);
    assert.equal((await request('/incomes', 'POST', owner.token, input)).id, income.id);
    await request('/incomes', 'POST', owner.token, { ...input, amount: 99 }, 409);
    await request(`/incomes/${income.id}`, 'PUT', owner.token, { amount: 17.06 });
    assert.equal((await request('/cashflow?year=2026', 'GET', owner.token)).incomes[0].amount, 17.06);

    const pdf = consolidatedPdf().toString('base64');
    assert.equal((await request('/investments', 'POST', owner.token, { action: 'import', pdf })).alreadyImported, false);
    assert.equal((await request('/investments', 'POST', owner.token, { action: 'import', pdf })).alreadyImported, true);
    const { reports } = await request('/investments', 'GET', owner.token);
    const cost = { reportId: reports[0].id, positionKey: reports[0].positions[0].key, valueCents: 4137 };
    const investment = await request('/investments', 'POST', owner.token, { action: 'save', kind: 'cost', data: cost }, 201);
    assert.deepEqual(investment.data, cost);
    const updated = await request('/investments', 'POST', owner.token, { action: 'save', kind: 'cost', id: investment.id,
      data: { ...cost, valueCents: 4199 } });
    assert.equal(updated.data.valueCents, 4199);
    const rawReport = await supabase.from('investment_reports').select('data').eq('id', cost.reportId).single();
    assert.ifError(rawReport.error);
    assert.deepEqual(Object.keys(rawReport.data.data).sort(), ['incomeCount', 'positionCount', 'sealed']);
    assert.deepEqual((await request('/investments', 'GET', other.token)).reports, []);
    console.log('Supabase isolado validado: sessão, isolamento, cartões, vigência, receitas, criptografia e importação de investimentos.');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
