const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const vm = require('node:vm');
const { test, before, after } = require('node:test');
const route = require('../api/router');
const { expenseChanges } = require('../lib/expenses');
const { listRows } = require('../lib/list');

const owner = { id: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', email: 'owner@example.com' };
const other = { id: 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb', email: 'other@example.com' };
const expense = { id: 'cccccccc-cccc-4ccc-cccc-cccccccccccc', user_id: owner.id, amount: 25 };
const calls = [];

const supabase = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'https://example.com');
  const token = req.headers.authorization;
  const user = token === 'Bearer owner.user.token' ? owner : token === 'Bearer other.user.token' ? other : null;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
  calls.push({ path: url.pathname, query: url.searchParams, method: req.method, body, token, key: req.headers.apikey });
  res.setHeader('Content-Type', 'application/json');

  if (url.pathname === '/auth/v1/token') {
    return res.end(JSON.stringify({ access_token: 'owner.user.token', refresh_token: 'test-refresh', expires_in: 3600,
      token_type: 'bearer', user: owner }));
  }
  if (url.pathname === '/auth/v1/user') {
    if (user) return res.end(JSON.stringify(user));
    res.statusCode = 401;
    return res.end(JSON.stringify({ code: 'bad_jwt', msg: 'bad jwt' }));
  }
  if (url.pathname === '/auth/v1/signup') return res.end(JSON.stringify(owner));
  if (url.pathname === '/auth/v1/recover') return res.end('{}');
  if (url.pathname === '/auth/v1/logout') { res.statusCode = 204; return res.end(); }
  if (url.pathname === '/rest/v1/expenses') {
    const visible = user?.id === owner.id && url.searchParams.get('user_id') === `eq.${owner.id}`;
    return res.end(JSON.stringify(visible ? [expense] : []));
  }
  res.statusCode = 404;
  res.end('{}');
});

before(async () => {
  await new Promise(resolve => supabase.listen(0, '127.0.0.1', resolve));
  process.env.SUPABASE_URL = `http://127.0.0.1:${supabase.address().port}`;
  process.env.SUPABASE_PUBLISHABLE_KEY = 'test-publishable';
  process.env.SUPABASE_SERVICE_KEY = 'not-for-normal-requests';
  process.env.APP_URL = 'https://app.example.com';
});
after(() => new Promise((resolve, reject) => supabase.close(error => error ? reject(error) : resolve())));

async function request(url, { method = 'GET', headers = {}, body } = {}) {
  const parsed = new URL(url, process.env.APP_URL);
  const response = { code: 200, headers: {} };
  await route({ url, query: Object.fromEntries(parsed.searchParams), method, headers, body }, {
    setHeader(name, value) { response.headers[name] = value; },
    status(code) { response.code = code; return this; },
    json(payload) { response.payload = payload; },
    end() {},
  });
  return response;
}

test('login in the browser uses a protected cookie and scopes database queries to its owner', async () => {
  const login = await request('/api/auth/login', {
    method: 'POST', headers: { origin: process.env.APP_URL }, body: { email: owner.email, password: 'test-password' },
  });
  assert.equal(login.code, 200);
  assert.equal(login.payload.token, undefined);
  assert.match(login.headers['Set-Cookie'], /HttpOnly; SameSite=Lax; Max-Age=\d+; Secure/);
  const cookie = login.headers['Set-Cookie'].split(';')[0];
  const session = await request('/api/auth/session', { headers: { cookie } });
  assert.deepEqual(session.payload, { user: owner });

  const result = await request('/api/router?_route=expenses&year=2027', { headers: { cookie } });
  assert.equal(result.code, 200);
  assert.deepEqual(result.payload, [expense]);
  assert.equal(calls.at(-1).token, 'Bearer owner.user.token');
  assert.equal(calls.at(-1).key, 'test-publishable');
  assert.match(calls.at(-1).query.get('or'), /installments\.gt\.1/);
  assert.equal(result.headers['Cache-Control'], 'no-store');

  const logout = await request('/api/auth/logout', { method: 'POST', headers: { cookie } });
  assert.equal(logout.code, 204);
  assert.match(logout.headers['Set-Cookie'], /Max-Age=0/);
  assert.equal((await request('/api/auth/session')).code, 401);
});

test('another account cannot read, edit or delete the first account’s rows', async () => {
  const headers = { authorization: 'Bearer other.user.token' };
  assert.deepEqual((await request('/api/expenses', { headers })).payload, []);
  const edit = await request(`/api/expenses/${expense.id}`, { method: 'PUT', headers, body: { amount: 999 } });
  assert.equal(edit.code, 404);
  assert.equal(calls.at(-1).query.get('id'), `eq.${expense.id}`);
  assert.equal(calls.at(-1).query.get('user_id'), `eq.${other.id}`);
  const deletion = await request(`/api/expenses/${expense.id}`, { method: 'DELETE', headers });
  assert.equal(deletion.code, 404);
  assert.equal(calls.at(-1).query.get('user_id'), `eq.${other.id}`);
  const crossSite = await request('/api/auth/logout', { method: 'POST', headers: { origin: 'https://other.example.com' } });
  assert.equal(crossSite.code, 403);
});

test('confirmation and recovery redirect to the configured site and recovery tokens remain scoped', async () => {
  const body = { email: owner.email, password: 'test-password' };
  assert.equal((await request('/api/auth/register', { method: 'POST', body })).code, 202);
  assert.equal(calls.at(-1).query.get('redirect_to'), `${process.env.APP_URL}/confirm-email`);
  assert.equal((await request('/api/auth/forgot-password', { method: 'POST', body: { email: owner.email } })).code, 202);
  assert.equal(calls.at(-1).query.get('redirect_to'), `${process.env.APP_URL}/reset-password`);
  assert.equal((await request('/api/auth/reset-password', { method: 'POST', body })).code, 401);
  const reset = await request('/api/auth/reset-password', {
    method: 'POST', headers: { authorization: 'Bearer owner.user.token' }, body,
  });
  assert.equal(reset.code, 200);
  assert.equal(calls.at(-2).method, 'PUT');
  assert.equal(calls.at(-2).token, 'Bearer owner.user.token');
  assert.deepEqual(calls.at(-2).body, { password: body.password });
  assert.equal(calls.at(-1).query.get('scope'), 'local');
});

test('installments reconcile in cents across years while legacy entries retain their totals', () => {
  const html = fs.readFileSync('frontend/index.html', 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const context = vm.createContext({
    location: { hash: '', pathname: '/' }, URLSearchParams,
    document: { querySelectorAll: () => [], getElementById: () => ({ addEventListener() {} }) },
  });
  new vm.Script(script.slice(0, script.lastIndexOf("localStorage.removeItem('token')"))).runInContext(context);
  const actual = vm.runInContext(`
    expenses = [
      { id: 'p', amount: 100, installments: 3, spread_installments: true, month: 11, year: 2026 },
      { id: 'l', amount: 70, installments: 3, month: 11, year: 2026 },
      { id: 'f', amount: 20, is_fixed: true, month: 11, year: 2026 },
    ];
    expenseExceptions = [{ expense_id: 'f', month: 0, year: 2027 }];
    [getMonthExpenses(11, 2026), getMonthExpenses(0, 2027), getMonthExpenses(1, 2027), getMonthExpenses(2, 2027)]
      .map(items => items.map(item => item.amount));
  `, context);
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), [[33.34, 70, 20], [33.33], [33.33, 20], [20]]);
  assert.equal(expenseChanges({ amount: 10, installments: 2 }).spread_installments, true);
  assert.throws(() => expenseChanges({ amount: 0.01, installments: 2 }), { status: 400 });
  assert.throws(() => expenseChanges({ amount: '3.14xyz' }), { status: 400 });
  assert.equal(expenseChanges({ amount: 50, installments: 2 }, { installments: 2 }).spread_installments, undefined);
});

test('lists read past the database page limit with stable ordering', async () => {
  const ranges = [];
  const rows = Array.from({ length: 700 }, (_, id) => ({ id }));
  const result = await listRows(() => ({
    order(column) { assert.equal(column, 'id'); return this; },
    async range(start, end) { ranges.push([start, end]); return { data: rows.slice(start, end + 1) }; },
  }));
  assert.deepEqual(result.data, rows);
  assert.deepEqual(ranges, [[0, 249], [250, 499], [500, 749]]);
});
