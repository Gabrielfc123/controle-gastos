const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const vm = require('node:vm');
const { test, before, after } = require('node:test');
const route = require('../api/router');
const { expenseChanges } = require('../lib/expenses');
const { listRows } = require('../lib/list');
const { consolidatedPdf } = require('./fixtures/investment-pdf');

const owner = { id: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', email: 'owner@example.com' };
const other = { id: 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb', email: 'other@example.com' };
const expense = { id: 'cccccccc-cccc-4ccc-cccc-cccccccccccc', user_id: owner.id, amount: 25 };
const calls = [];
const storedReports = [];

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
    const renewing = url.searchParams.get('grant_type') === 'refresh_token';
    if (renewing && !['test-refresh', 'rotated-refresh'].includes(body.refresh_token)) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' }));
    }
    return res.end(JSON.stringify({ access_token: 'owner.user.token', refresh_token: renewing ? 'rotated-refresh' : 'test-refresh', expires_in: 3600,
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
  if (url.pathname === '/rest/v1/investment_reports') {
    if (req.method === 'POST') {
      if (storedReports.some(row => row.owner === user.id && row.period === body.period)) {
        res.statusCode = 409;
        return res.end(JSON.stringify({code:'23505',message:'Unique period constraint'}));
      }
      storedReports.push({...body,owner:user.id,id:expense.id});
      res.statusCode = 201;
      return res.end();
    }
    const visible = storedReports.filter(row => row.owner === user.id && url.searchParams.get('user_id') === `eq.${user.id}`);
    const period = url.searchParams.get('period');
    return res.end(JSON.stringify(period ? visible.filter(row => `eq.${row.period}` === period) : visible));
  }
  if (url.pathname === '/rest/v1/investment_records') return res.end('[]');
  if (url.pathname === '/rest/v1/rpc/reorder_categories') {
    if (!user || body.category_ids.some(id => id !== expense.id) || user.id !== owner.id) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ code: '22023', message: 'Category list does not match' }));
    }
    return res.end('null');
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

function sessionCookies(response) {
  return [].concat(response.headers['Set-Cookie'] ?? []);
}

test('login in the browser uses a protected cookie and scopes database queries to its owner', async () => {
  const login = await request('/api/auth/login', {
    method: 'POST', headers: { origin: process.env.APP_URL }, body: { email: owner.email, password: 'test-password' },
  });
  assert.equal(login.code, 200);
  assert.equal(login.payload.token, undefined);
  const [access, refresh] = sessionCookies(login);
  assert.match(access, /HttpOnly; SameSite=Lax; Secure/);
  assert.doesNotMatch(access, /Max-Age=/);
  assert.match(refresh, /Path=\/api\/auth; HttpOnly; SameSite=Lax; Max-Age=0; Secure/);
  const cookie = access.split(';')[0];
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
  assert.equal(sessionCookies(logout).length, 2);
  assert.ok(sessionCookies(logout).every(value => value.includes('Max-Age=0')));
  assert.equal((await request('/api/auth/session')).code, 401);
});

test('browser login keeps tokens in cookies when the request omits Origin', async () => {
  const body = { email: owner.email, password: 'test-password' };
  const browser = await request('/api/auth/login', { method:'POST', headers:{ 'sec-fetch-site':'same-origin' }, body });
  assert.equal(browser.code, 200);
  assert.deepEqual(browser.payload, { user:owner });
  const existingClient = await request('/api/auth/login', { method:'POST', body });
  assert.equal(existingClient.payload.token, 'owner.user.token');
});

test('the auth gateway sheds repetitive recovery requests before mailing', async () => {
  const previous = process.env.VERCEL;
  process.env.VERCEL = '1';
  try {
    const body = { email: owner.email };
    const recover = address => request('/api/auth/forgot-password', {
      method:'POST', headers:{ 'x-vercel-forwarded-for':address }, body,
    });
    const before = calls.filter(call => call.path === '/auth/v1/recover').length;
    const results = await Promise.all(Array.from({ length:10 }, () => recover('192.0.2.10')));
    assert.equal(results.filter(result => result.code === 202).length, 8);
    assert.equal(results.filter(result => result.code === 429 && Number(result.headers['Retry-After']) > 0).length, 2);
    assert.equal(calls.filter(call => call.path === '/auth/v1/recover').length - before, 8);
    assert.equal((await recover('192.0.2.11')).code, 202);
  } finally {
    if (previous === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previous;
  }
});

test('remembered sessions renew without the password and stay tied to the expected account', async () => {
  const origin = process.env.APP_URL;
  const login = await request('/api/auth/login', {
    method:'POST', headers:{origin}, body:{email:owner.email, password:'test-password', remember:true},
  });
  assert.equal(login.code, 200);
  assert.deepEqual(login.payload, { user:owner });
  const [access, refresh] = sessionCookies(login);
  assert.match(access, /controle_gastos_session=.*Max-Age=[1-9]\d*/);
  assert.match(refresh, /controle_gastos_refresh=test-refresh; Path=\/api\/auth; HttpOnly; SameSite=Lax; Max-Age=7776000; Secure/);
  const cookie = refresh.split(';')[0];
  assert.equal((await request('/api/auth/session',{headers:{cookie}})).code, 401);
  assert.equal((await request('/api/auth/refresh',{method:'POST',headers:{origin:'https://other.example.com',cookie}})).code,403);
  const wrong = await request('/api/auth/refresh', {method:'POST',headers:{origin,cookie,'x-expected-user':other.id}});
  assert.equal(wrong.code,409);
  assert.deepEqual(sessionCookies(wrong),[]);
  const result = await request('/api/auth/refresh', {method:'POST',headers:{origin,cookie,'x-expected-user':owner.id}});
  assert.equal(result.code,200);
  assert.deepEqual(result.payload,{user:owner});
  assert.match(sessionCookies(result)[1],/controle_gastos_refresh=rotated-refresh/);
  assert.deepEqual(calls.at(-1).body,{refresh_token:'test-refresh'});
  assert.equal((await request('/api/auth/refresh',{method:'POST',headers:{origin}})).code,401);
  const logout = await request('/api/auth/logout',{method:'POST',headers:{origin,cookie}});
  assert.equal(logout.code,204);
  assert.ok(sessionCookies(logout).every(value=>value.includes('Max-Age=0')));
  assert.equal(calls.at(-1).path,'/auth/v1/logout');
  assert.equal(calls.at(-1).token,'Bearer owner.user.token');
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

test('investment reports and records reject unauthenticated requests and stale browser sessions', async () => {
  const routes = [
    ['/api/investments', 'GET'],
    ['/api/investments', 'POST'],
    [`/api/investments/${expense.id}`, 'DELETE'],
    [`/api/investments-report/${expense.id}`, 'DELETE'],
  ];
  for (const [route, method] of routes) {
    const unauthenticated = await request(route, {method});
    assert.equal(unauthenticated.code, 401);
    assert.equal(unauthenticated.headers['Cache-Control'], 'no-store');
    const previousAccount = await request(route, {
      method, headers:{cookie:'controle_gastos_session=other.user.token', 'x-expected-user':owner.id},
    });
    assert.equal(previousAccount.code, 409);
    assert.equal(previousAccount.payload.code, 'session_changed');
  }
});

test('B3 preview is read-only and concurrent uploads are idempotent per account and month', async () => {
  const headers = {authorization:'Bearer owner.user.token'};
  const pdf = consolidatedPdf().toString('base64');
  const upload = (action, encoded = pdf) => request('/api/investments', {
    method:'POST', headers, body:{action,pdf:encoded},
  });
  const preview = await upload('preview');
  assert.equal(preview.code,200);
  assert.equal(preview.payload.report.period,'2024-02');
  assert.equal(preview.payload.alreadyImported,false);
  assert.equal(storedReports.length,0);
  const imports = await Promise.all([upload('import'),upload('import')]);
  assert.deepEqual(imports.map(result=>result.code),[200,200]);
  assert.deepEqual(imports.map(result=>result.payload.alreadyImported).sort(),[false,true]);
  assert.equal(storedReports.length,1);
  assert.deepEqual(Object.keys(storedReports[0].data).sort(),['income','period','positions','trades']);
  assert.equal((await upload('preview',consolidatedPdf({reverseCdb:true}).toString('base64'))).payload.alreadyImported,true);
  assert.equal((await upload('import',consolidatedPdf({paymentDate:'14/02/2024'}).toString('base64'))).code,409);
  const otherWallet = await request('/api/investments',{headers:{authorization:'Bearer other.user.token'}});
  assert.deepEqual(otherWallet.payload,{reports:[],records:[],hasMore:false});
});

test('an old tab cannot read or write private data under the new account cookie', async () => {
  const headers = { cookie: 'controle_gastos_session=other.user.token', 'x-expected-user': owner.id };
  for (const [url, method, body] of [
    ['/api/expenses', 'GET'],
    ['/api/categories', 'PUT', { ids: [expense.id] }],
  ]) {
    const result = await request(url, { method, headers, body });
    assert.equal(result.code, 409);
    assert.equal(result.payload.code, 'session_changed');
    assert.equal(calls.at(-1).path, '/auth/v1/user');
  }
});

test('category reordering validates the list and uses only the authenticated user token', async () => {
  const url = '/api/categories';
  const body = { ids: [expense.id] };
  const headers = { authorization: 'Bearer owner.user.token' };
  assert.equal((await request(url, { method: 'PUT', headers, body: { ids: [expense.id, expense.id] } })).code, 400);
  assert.equal((await request(url, { method: 'PUT', headers, body })).code, 200);
  assert.equal(calls.at(-1).token, 'Bearer owner.user.token');
  assert.deepEqual(calls.at(-1).body, { category_ids: body.ids });
  assert.equal((await request(url, { method: 'PUT', body, headers: { authorization: 'Bearer other.user.token' } })).code, 409);
});

test('confirmation and recovery redirect to the configured site and recovery tokens remain scoped', async () => {
  const body = { email: owner.email, password: 'test-password' };
  const registration = { ...body, emailConfirm:' OWNER@example.com ', passwordConfirm:body.password };
  const beforeSignup = calls.length;
  for (const invalid of [body, {...registration,emailConfirm:other.email}, {...registration,passwordConfirm:'Test-password'}]) {
    assert.equal((await request('/api/auth/register',{method:'POST',body:invalid})).code,400);
  }
  assert.equal(calls.length,beforeSignup);
  assert.equal((await request('/api/auth/register', { method: 'POST', body:registration })).code, 202);
  assert.equal(calls.at(-1).body.emailConfirm,undefined);
  assert.equal(calls.at(-1).body.passwordConfirm,undefined);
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

function frontendContext() {
  const script = fs.readFileSync('frontend/app.js', 'utf8').replaceAll('\r\n', '\n');
  const context = vm.createContext({
    location: { hash: '', pathname: '/' }, URLSearchParams,
    document: { querySelectorAll: () => [], querySelector: () => ({ classList: { add() {} } }),
      getElementById: () => ({ addEventListener() {}, style: {} }) },
  });
  new vm.Script(script.slice(0, script.lastIndexOf('\ntry {\n  localStorage.removeItem'))).runInContext(context);
  return context;
}

test('the expenses tab opens with recent registration first and still allows sorting by day', () => {
  const actual = vm.runInContext(`
    const fixture = [
      { id: 'early', day: 2, created_at: '2026-12-01T21:00:00Z' },
      { id: 'unknown', day: 1, created_at: null },
      { id: 'late', day: 19, created_at: '2026-12-02T10:00:00-03:00' },
      { id: 'middle', day: 3, created_at: '2026-12-02T12:00:00Z' },
    ];
    const order = () => sortExpenses([...fixture], expenseSort.key, expenseSort.direction).map(item => item.id);
    const onStartup = order();
    renderExpensesTab = () => {};
    setExpenseSort('day', 'ascending');
    const byDay = order();
    renderDashboard = () => {};
    switchTab('dashboard');
    switchTab('expenses');
    [onStartup, byDay, order()];
  `, frontendContext());
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), [
    ['late', 'middle', 'early', 'unknown'],
    ['unknown', 'early', 'middle', 'late'],
    ['late', 'middle', 'early', 'unknown'],
  ]);
});

test('the dashboard shows readable category shares and the ten latest and largest monthly expenses', () => {
  const rendered = vm.runInContext(`
    viewMonth = 10;
    viewYear = 2026;
    expenses = [
      { id:'split', name:'Compra parcelada', category:'Casa', amount:10000, month:9, year:2026,
        installments:4, spread_installments:true, created_at:'2026-10-20T00:00:00Z' },
      { id:'recent', name:'Compra recente', category:'Mercado', amount:200, month:10, year:2026,
        created_at:'2026-11-29T00:00:00Z', day:1 },
      { id:'fixed', name:'Aluguel', category:'Casa', amount:1800, month:0, year:2026,
        is_fixed:true, created_at:'2026-01-02T00:00:00Z', day:30 },
      { id:'legacy', name:'Parcela antiga', category:'Mercado', amount:100, month:10, year:2026,
        installments:3, created_at:'2026-11-20T00:00:00Z', day:28 },
      { id:'other', name:'Fora do mês', category:'Mercado', amount:7000, month:11, year:2026,
        created_at:'2026-11-30T00:00:00Z' },
      ...Array.from({length:9}, (_,i)=>({ id:'item-'+i, name:'Outro '+i, category:'Mercado', amount:100, month:10, year:2026,
        created_at:'2026-11-02T00:00:00Z' })),
    ];
    const panels = {};
    document.getElementById = id => panels[id] ||= {};
    renderDashboard();
    Object.fromEntries(Object.entries(panels).map(([id,el])=>[id,el.innerHTML]));
  `, frontendContext());
  const categories = rendered['dashboard-categories'];
  const recent = rendered['recent-expenses-body'];
  const largest = rendered['largest-expenses-body'];
  assert.match(categories, /Casa[\s\S]*4\.300,00[\s\S]*78,2\s*%[\s\S]*Mercado/);
  assert.ok(recent.indexOf('Compra recente') < recent.indexOf('Parcela antiga'));
  assert.ok(largest.indexOf('Compra parcelada') < largest.indexOf('Aluguel'));
  assert.match(largest, /2\.500,00[\s\S]*Parcela 2 de 4[\s\S]*10\.000,00/);
  assert.match(largest, /Parcela antiga[\s\S]*3 parcelas/);
  assert.doesNotMatch(recent + largest, /Fora do mês/);
  assert.equal((recent.match(/class="expense-name"/g) || []).length, 10);
  assert.equal((largest.match(/class="expense-name"/g) || []).length, 10);
});

test('the dashboard donut groups the remaining categories without dropping their bars', () => {
  const result = vm.runInContext(`
    const fixture = [
      ['Moradia', 2400], ['Alimentação', 1200], ['Transporte', 1020],
      ['Lazer', 780], ['Serviços', 360], ['Saúde <extra>', 240],
    ].map(([category, amount]) => ({ category, amount }));
    const container = {};
    document.getElementById = () => container;
    const model = buildDashboardCategoryData(fixture);
    renderDashboardCategories(fixture);
    ({ rows: model.rows, segments: model.segments, html: container.innerHTML });
  `, frontendContext());
  assert.equal(result.rows.length, 6);
  assert.equal(result.segments.length, 5);
  assert.equal(result.segments[4].cents, 60000);
  assert.equal(result.rows[4].group, result.segments[4].group);
  assert.equal(result.rows[5].group, result.segments[4].group);
  assert.equal(result.segments.reduce((sum, slice) => sum + slice.cents, 0), 600000);
  assert.match(result.html, /Saúde &lt;extra&gt;/);
  assert.match(result.html, /Outras \(2\)/);
});

test('dashboard history reconciles fixed overrides and installment cents across December and January', () => {
  const result = vm.runInContext(`
    viewMonth = 0;
    viewYear = 2027;
    const rent = { id:'rent', year:2026, month:10, amount:20, is_fixed:true };
    const purchase = { id:'purchase', year:2026, month:11, amount:100, installments:3, spread_installments:true };
    expenses = [rent, purchase];
    expenseExceptions = [{ expense_id:'rent', month:0, year:2027 }];
    yearCache[2026] = {
      expenses:[rent, purchase], expenseExceptions:[],
      expenseOverrides:[{ expense_id:'rent', month:11, year:2026, amount:30 }],
    };
    dashboardCompositionHistory(viewMonth, viewYear).map(({ month, year, spending }) =>
      [month, year, spending.fixedCents, spending.variableCents]);
  `, frontendContext());
  assert.deepEqual(JSON.parse(JSON.stringify(result)), [[10, 2026, 2000, 0], [11, 2026, 3000, 3334], [0, 2027, 0, 3333]]);
});

test('invalidating the cache prevents an in-flight dashboard history request from rendering old data', async () => {
  const result = await vm.runInContext(`(async () => {
    let complete;
    API.getExpenses = () => new Promise(resolve => { complete = resolve; });
    API.getExpenseExceptions = API.getExpenseOverrides = async () => [];
    let renders = 0;
    renderDashboardHistory = () => { renders += 1; };
    const pending = loadDashboardHistoryYear(2026);
    invalidateAllCache();
    complete([{ id:'old', name:'Private expense' }]);
    await pending;
    return [renders, dashboardHistoryYears.has(2026)];
  })()`, frontendContext());
  assert.deepEqual(Array.from(result), [0, false]);
});

test('monthly totals are independent of the combined recurrence and credit filters', () => {
  const result = vm.runInContext(`
    viewMonth = 10;
    viewYear = 2026;
    expenses = [
      {id:'fixed',name:'Assinatura no cartão',category:'Casa',is_fixed:true,is_credit:true,amount:25.11,year:2026,month:0},
      {id:'credit',name:'Compra parcelada',category:'Casa',is_credit:true,amount:100,year:2026,month:9,
        installments:3,spread_installments:true},
      {id:'variable',name:'Mercado',category:'Mercado',amount:1.01,year:2026,month:10},
      {id:'other',name:'Outro mês',category:'Casa',amount:50,year:2026,month:11},
    ];
    const panels = {};
    document.getElementById = id => panels[id] ||= {value:'',options:[{}]};
    const filter = document.getElementById('expense-filter-type');
    renderDashboard();
    filter.value = 'variable';
    renderExpensesTab();
    const variableTable = panels['expenses-table-body'].innerHTML;
    const monthlySummary = panels['expenses-monthly-summary']?.innerHTML;
    const payment = document.getElementById('expense-filter-payment');
    payment.value = 'credit';
    renderExpensesTab();
    const variableCreditTable = panels['expenses-table-body'].innerHTML;
    filter.value = '';
    renderExpensesTab();
    const creditTable = panels['expenses-table-body'].innerHTML;
    document.getElementById('expense-search').value = 'sem resultado';
    renderExpensesTab();
    [panels['stats-grid'].innerHTML + panels['dashboard-composition'].innerHTML, monthlySummary, variableTable, variableCreditTable, creditTable,
      panels['expenses-monthly-summary']?.innerHTML, panels['expenses-table-body'].innerHTML];
  `, frontendContext());
  const [dashboard, summary, variable, variableCredit, credit, emptySummary, emptyTable] = result;
  for (const totals of [dashboard, summary]) {
    assert.match(totals, /59,45[\s\S]*Fixos[\s\S]*25,11[\s\S]*Variáveis[\s\S]*34,34/);
    assert.match(totals, /Fixos[\s\S]*42,2\s*%[\s\S]*25,11[\s\S]*Variáveis[\s\S]*57,8\s*%[\s\S]*34,34/);
  }
  assert.doesNotMatch(summary, /class="expense-composition"/);
  assert.match(variable, /Compra parcelada/);
  assert.doesNotMatch(variable, /Assinatura no cartão/);
  assert.match(variable, /Total filtrado[\s\S]*34,34/);
  assert.match(variableCredit, /Compra parcelada/);
  assert.doesNotMatch(variableCredit, /Assinatura no cartão|Mercado/);
  assert.match(variableCredit, /Total filtrado[\s\S]*33,33/);
  assert.match(credit, /Compra parcelada/);
  assert.match(credit, /Assinatura no cartão/);
  assert.match(credit, /Total filtrado[\s\S]*58,44/);
  assert.equal(emptySummary, summary);
  assert.match(emptyTable, /Total filtrado[\s\S]*0,00/);
});

test('the expenses summary displays zero totals and omits percentages for a month with no expenses', () => {
  const result = vm.runInContext(`
    const panels = {};
    document.getElementById = id => panels[id] ||= {value:'',options:[{}]};
    renderExpensesTab();
    panels['expenses-monthly-summary'].innerHTML;
  `, frontendContext());
  assert.match(result, /Total do mês[\s\S]*0,00[\s\S]*Fixos[\s\S]*—[\s\S]*0,00[\s\S]*Variáveis[\s\S]*—[\s\S]*0,00/);
});

test('deleting an expense requires an explicit confirmation in the app dialog', async () => {
  const ctx = frontendContext();
  ctx.EventTarget = EventTarget;
  ctx.Event = Event;
  const result = await vm.runInContext(`(async () => {
    const dialog = Object.assign(new EventTarget(), {
      open: false, returnValue: '',
      showModal() { this.open = true; },
      close(value) {
        this.returnValue = value ?? this.returnValue;
        this.open = false;
        this.dispatchEvent(new Event('close'));
      },
      querySelector() { return null; },
    });
    const elements = {
      'modal-confirm': dialog, 'modal-confirm-title': {}, 'modal-confirm-message': {}, 'modal-confirm-action': {},
    };
    document.getElementById = id => elements[id];
    const calls = [];
    API.deleteExpense = async id => calls.push(id);
    setSyncBadge = showToast = render = () => {};
    expenses = [{ id: 'expense', name: 'Compra parcelada', spread_installments: true }];
    const cancelled = deleteExpense('expense');
    const opened = dialog.open;
    const prompt = elements['modal-confirm-message'].textContent;
    dialog.close('cancel');
    await cancelled;
    const callsAfterCancel = calls.length;
    const approved = deleteExpense('expense');
    dialog.close('confirm');
    await approved;
    return { opened, prompt, callsAfterCancel, calls };
  })()`, ctx);
  assert.equal(result.opened, true);
  assert.match(result.prompt, /todas as parcelas/);
  assert.equal(result.callsAfterCancel, 0);
  assert.deepEqual(Array.from(result.calls), ['expense']);
});

test('installments reconcile in cents across years while legacy entries retain their totals', () => {
  const actual = vm.runInContext(`
    expenses = [
      { id: 'p', amount: 100, installments: 3, spread_installments: true, month: 11, year: 2026 },
      { id: 'l', amount: 70, installments: 3, month: 11, year: 2026 },
      { id: 'f', amount: 20, is_fixed: true, month: 11, year: 2026 },
    ];
    expenseExceptions = [{ expense_id: 'f', month: 0, year: 2027 }];
    [getMonthExpenses(11, 2026), getMonthExpenses(0, 2027), getMonthExpenses(1, 2027), getMonthExpenses(2, 2027)]
      .map(items => items.map(item => item.amount));
  `, frontendContext());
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
