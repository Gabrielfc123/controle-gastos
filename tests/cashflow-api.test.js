const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { after, before, test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { uuid_ossp } = require('@electric-sql/pglite/contrib/uuid_ossp');
const route = require('../api/router');

const owner = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const recurringType = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const otherType = 'bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb';
const requestKey = 'cccccccc-1111-4111-8111-cccccccccccc';
const incomeTables = new Map();
const calls = [];
const collections = {
  categories: 'categories', incomeTypes: 'income_types', expenses: 'expenses', incomes: 'incomes',
  expenseExceptions: 'expense_exceptions', expenseOverrides: 'expense_overrides',
  incomeExceptions: 'income_exceptions', incomeOverrides: 'income_overrides',
};

const supabase = http.createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const user = { 'Bearer owner.user.token': owner, 'Bearer other.user.token': other }[request.headers.authorization];
  const path = url.pathname;
  const query = url.searchParams;
  const method = request.method;
  const fields = query.get('select')?.split(',');
  const project = row => !fields || fields.includes('*') ? row :
    Object.fromEntries(Object.entries(row).filter(([field]) => fields.includes(field)));
  const chunks = await Array.fromAsync(request);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
  calls.push({ path, method, query, user, body });
  response.setHeader('Content-Type', 'application/json');
  const end = (status, value) => { response.statusCode = status; response.end(JSON.stringify(value)); };
  if (!user) return end(401, { code: 'bad_jwt' });
  if (path === '/auth/v1/user') return end(200, { id: user, email: 'test@example.com' });
  if (path === '/rest/v1/incomes' && method === 'POST') {
    if (body.user_id !== user) return end(403, { code: '42501' });
    const rows = incomeTables.get(user) || [];
    if (body.request_key && rows.some(row => row.request_key === body.request_key)) return end(409, { code: '23505' });
    const row = { id: `row-${user}-${rows.length + 1}`, ...body };
    rows.push(row);
    incomeTables.set(user, rows);
    return end(201, request.headers.accept?.includes('vnd.pgrst.object') ? project(row) : [project(row)]);
  }
  const table = path.split('/').at(-1);
  const ownerFilter = query.get('user_id');
  if (ownerFilter !== `eq.${user}`) return end(403, { code: 'OWNER_MISSING' });
  if (table === 'income_types' && query.has('id')) {
    const owned = query.get('id') === `eq.${user === owner ? recurringType : otherType}`;
    return end(200, owned ? [{ id: query.get('id').slice(3), user_id: user }] : []);
  }
  if (table === 'incomes' && query.has('request_key')) {
    return end(200, (incomeTables.get(user) || [])
      .filter(row => query.get('request_key') === `eq.${row.request_key}`).map(project));
  }
  if (table === 'cashflow_incomes_for_year') return end(200, [{ id: 'scoped-income', user_id: user }]);
  if (Object.values(collections).includes(table)) return end(200, [{ id: table, user_id: user }]);
  return end(404, { code: 'PATH_UNKNOWN' });
});

before(async () => {
  await new Promise(resolve => supabase.listen(0, '127.0.0.1', resolve));
  process.env.SUPABASE_URL = `http://127.0.0.1:${supabase.address().port}`;
  process.env.SUPABASE_PUBLISHABLE_KEY = 'test-key';
});
after(() => new Promise(resolve => supabase.close(resolve)));

async function api(path, { token = 'owner.user.token', method = 'GET', body } = {}) {
  const url = new URL(path, 'http://localhost');
  const result = { status: 200, body: null, headers: {} };
  const response = {
    status(status) { result.status = status; return this; },
    json(value) { result.body = value; return this; },
    setHeader(key, value) { result.headers[key] = value; },
  };
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  await route({ url: url.pathname, query: Object.fromEntries(url.searchParams), headers, method, body }, response);
  return result;
}

test('cashflow loads eight owner-scoped collections after one authentication check', async () => {
  const start = calls.length;
  const { status, body, headers } = await api('/api/cashflow?year=2027');
  assert.equal(status, 200);
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.deepEqual(Object.keys(body).sort(), Object.keys(collections).sort());
  assert.ok(Object.values(body).every(rows => rows.length === 1 && rows[0].user_id === owner));
  const trace = calls.slice(start);
  assert.equal(trace.filter(call => call.path === '/auth/v1/user').length, 1);
  assert.equal(trace.filter(call => call.path.startsWith('/rest/')).length, 8);
  assert.equal(trace.find(call => call.path.endsWith('/expense_overrides')).query.get('year'), 'eq.2027');
  assert.equal(trace.find(call => call.path.endsWith('/income_exceptions')).query.get('year'), 'eq.2027');
  assert.equal(trace.find(call => call.path.endsWith('/cashflow_incomes_for_year')).query.get('target_year'), '2027');
  const expenseFilter = trace.find(call => call.path.endsWith('/expenses')).query.get('or');
  assert.match(expenseFilter, /spread_installments\.eq\.true/);
  assert.match(expenseFilter, /installment_end_year\.gte\.2027/);
});

test('cashflow rejects missing, malformed and unauthenticated year requests', async () => {
  assert.equal((await api('/api/cashflow')).status, 400);
  assert.equal((await api('/api/cashflow?year=2027.5')).status, 400);
  assert.equal((await api('/api/cashflow?year=2027', { token: null })).status, 401);
});

test('income reads retain all years for legacy callers and scope requests with a year', async () => {
  const first = await api('/api/incomes');
  const scoped = await api('/api/incomes?year=2027');
  assert.equal(first.status, 200);
  assert.equal(scoped.status, 200);
  assert.equal(first.body[0].id, 'incomes');
  assert.equal(scoped.body[0].id, 'scoped-income');
  assert.equal((await api('/api/incomes?year=3000')).status, 400);
});

test('a keyed income create is idempotent under concurrent retry and keeps requests scoped by account', async () => {
  const body = { name: 'Salário', amount: '102.50', type_id: recurringType, month: 1, year: 2027, request_key: requestKey };
  const create = (data, token) => api('/api/incomes', { method: 'POST', token, body: data });
  const results = await Promise.all([create(body), create({ ...body, amount: 102.5, name: ' Salário ' })]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 201]);
  assert.equal(results[0].body.id, results[1].body.id);
  assert.ok(results.every(result => !('request_fingerprint' in result.body) && !('request_key' in result.body)));
  assert.equal((await create({ ...body, amount: 103 })).status, 409);
  assert.equal((await create({ ...body, type_id: otherType })).status, 404);
  assert.equal((await create({ ...body, request_key: 'not-uuid' })).status, 400);
  // A later edit must not change what payload the original request key represents.
  incomeTables.get(owner)[0].amount = 105;
  assert.equal((await create(body)).status, 200);
  assert.equal((await create({ ...body, amount: 105 })).status, 409);
  const otherResult = await create({ ...body, type_id: otherType }, 'other.user.token');
  assert.equal(otherResult.status, 201);
  assert.notEqual(otherResult.body.id, results[0].body.id);
  const unkeyed = { ...body };
  delete unkeyed.request_key;
  assert.equal((await create(unkeyed)).status, 201);
  assert.equal((await create(unkeyed)).status, 201);
});

test('cashflow migration preserves legacy installments and returns only an owner’s eligible recurring incomes', async () => {
  const migration = fs.readdirSync('supabase/migrations').find(file => file.endsWith('_cashflow.sql'));
  assert.ok(migration, 'cashflow migration exists');
  const db = new PGlite({ extensions: { uuid_ossp } });
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      grant usage on schema auth to authenticated;
      create table auth.users (id uuid primary key, email text);
      create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    `);
    for (const name of ['migrations.sql', 'migrations_v2.sql', 'migrations_v3.sql', 'migrations_v4.sql']) {
      await db.exec(fs.readFileSync(`supabase/${name}`, 'utf8'));
    }
    await db.exec(fs.readFileSync(`supabase/migrations/${migration}`, 'utf8'));
    await db.query('insert into auth.users values ($1::uuid,$1::uuid::text),($2::uuid,$2::uuid::text)', [owner, other]);
    for (const user of [owner, other]) {
      await db.query(`
        insert into public.incomes (user_id, name, amount, type_id, month, year)
        select $1, name, 10, type.id_text, 0, year
        from (values ('prior-recurring','Salário / Fixo',2025),('prior-once','Extra / Eventual',2025),
          ('current-once','Extra / Eventual',2027),('future-recurring','Salário / Fixo',2028)) input(name,label,year)
        join public.income_types type on type.user_id=$1 and type.label=input.label
      `, [user]);
    }
    await db.query(`
      insert into public.expenses (user_id, name, amount, category, is_fixed, month, year, installments, spread_installments)
      values ($1,'december',100,'Casa',false,11,2026,2,true),
        ($1,'already-ended',100,'Casa',false,10,2026,2,true),
        ($1,'legacy',100,'Casa',false,11,2026,3,false)
    `, [owner]);
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
    const {rows} = await db.query('select name, user_id from public.cashflow_incomes_for_year(2027) order by name');
    assert.deepEqual(rows, [{name:'current-once',user_id:owner},{name:'prior-recurring',user_id:owner}]);
    const expenses = await db.query('select name, installment_end_year from public.expenses order by name');
    assert.deepEqual(expenses.rows, [
      {name:'already-ended',installment_end_year:2026},
      {name:'december',installment_end_year:2027},
      {name:'legacy',installment_end_year:null},
    ]);
    const keyed = `
      insert into public.incomes (user_id,name,amount,type_id,month,year,request_key,request_fingerprint)
      select $1,'keyed',10,id_text,0,2027,$2,repeat('a',64) from public.income_types
      where user_id=$1 and label='Extra / Eventual' returning id
    `;
    assert.equal((await db.query(keyed, [owner, requestKey])).rows.length, 1);
    await assert.rejects(db.query(keyed, [owner, requestKey]), { code: '23505' });
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [other]);
    assert.equal((await db.query(keyed, [other, requestKey])).rows.length, 1);
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from public.cashflow_incomes_for_year(2027)'), { code: '42501' });
  } finally {
    await db.close();
  }
});
