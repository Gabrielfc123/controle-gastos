'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const { createClient } = require('@supabase/supabase-js');
const { createServer } = require('../server');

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
      expense_id: expense.id, month: 3, year: 2026, payment_method: 'pix',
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
    assert.deepEqual(saved.payment_changes.map(item => [item.month, item.payment_method]), [[3, 'pix']]);
    assert.equal(data.expenseOverrides[0].payment_description, 'Vale');
    assert.equal(data.expenseOverrides[0].obs, 'Mudança no comentário');
    console.log('Supabase isolado validado: Auth, PostgREST, cartões, vigência, alterações pontuais e isolamento entre contas.');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
