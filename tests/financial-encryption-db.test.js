const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');

const owner = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const sealed = `v1.${'a'.repeat(16)}.${'b'.repeat(22)}.c2VhbGVk`;

test('financial encryption migration preserves legacy links and rejects inconsistent sealed writes', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      grant usage on schema auth to anon, authenticated;
      create table auth.users (id uuid primary key, email text not null);
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function public.uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
      alter default privileges in schema public grant all on tables to anon, authenticated;
    `);
    for (const filename of ['migrations.sql', 'migrations_v2.sql', 'migrations_v3.sql', 'migrations_v4.sql']) {
      await db.exec(fs.readFileSync(`supabase/${filename}`, 'utf8').replace('create extension if not exists "uuid-ossp";', ''));
    }
    const encryption = '20261204180000_financial_encryption.sql';
    for (const filename of fs.readdirSync('supabase/migrations').filter(name => name.endsWith('.sql') && name < encryption).sort()) {
      await db.exec(fs.readFileSync(`supabase/migrations/${filename}`, 'utf8'));
    }
    await db.query('insert into auth.users values ($1,$2),($3,$4)', [owner,'owner@example.test',other,'other@example.test']);
    const identify = id => db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    await db.exec('set role authenticated');
    await identify(owner);
    const legacyExpense = await db.query(`insert into public.expenses
      (user_id,name,amount,category,is_fixed,payment_method,payment_description,month,year)
      values ($1,'Legacy',42,'Test',true,'other','Old details',0,2026) returning id`, [owner]);
    const expenseId = legacyExpense.rows[0].id;
    const report = await db.query(`insert into public.investment_reports (period,fingerprint,data)
      values ('2026-01', $1, $2) returning id`, ['f'.repeat(64), JSON.stringify({
      period:'2026-01', positions:[{key:'old-key',symbol:'TEST3',name:'Synthetic',kind:'Ações',
        institution:'Example',valueCents:42,quantity:1}], income:[{symbol:'TEST3',name:'Synthetic',
        institution:'Example',date:'2026-01-01',type:'Dividend',valueCents:21,quantity:1}], trades:[],
    })]);
    const reportId = report.rows[0].id;
    const legacyCost = await db.query(`insert into public.investment_records (kind,report_id,data)
      values ('cost',$1,$2) returning id`, [reportId, JSON.stringify({reportId,positionKey:'old-key',valueCents:42})]);
    const received = {symbol:'TEST3',date:'2026-01-01',type:'Dividend',valueCents:21,status:'received'};
    const manual = await db.query(`insert into public.investment_records (kind,data)
      values ('income',$1) returning id`, [JSON.stringify(received)]);
    const manualRecordId = manual.rows[0].id;
    const reconciliation = {reportId,manualRecordId,section:'income',sourceKey:'0'};
    const legacyMatch = await db.query(`insert into public.investment_records (kind,report_id,data)
      values ('reconciliation',$1,$2) returning id`, [reportId, JSON.stringify(reconciliation)]);
    await db.query('update public.investment_records set data=$1 where id=$2',
      [JSON.stringify({...received,status:'expected'}),manualRecordId]);

    await db.exec('reset role');
    await db.exec(fs.readFileSync(`supabase/migrations/${encryption}`, 'utf8'));
    assert.equal((await db.query('select source_slot from public.investment_records where id=$1', [legacyCost.rows[0].id])).rows[0].source_slot, 0);
    await db.exec('set role authenticated');
    await identify(owner);
    const revision = (await db.query('select financial_revision from public.expenses where id=$1', [expenseId])).rows[0].financial_revision;
    await db.query(`update public.expenses set name=null,amount=null,category=null,payment_description=null,
      name_sealed=$1,amount_sealed=$1,category_sealed=$1,payment_description_sealed=$1 where id=$2 and financial_revision=$3`,
    [sealed, expenseId, revision]);
    assert.deepEqual((await db.query(`select name,amount,category,payment_description,name_sealed,amount_sealed,
      payment_description_sealed from public.expenses where id=$1`, [expenseId])).rows, [{
      name:null, amount:null, category:null, payment_description:null, name_sealed:sealed, amount_sealed:sealed,
      payment_description_sealed:sealed,
    }]);
    assert.equal((await db.query('update public.expenses set day=1 where id=$1 and financial_revision=$2 returning id',
      [expenseId, revision])).rows.length, 0);
    await assert.rejects(db.query("update public.expenses set amount=42 where id=$1", [expenseId]), {code:'23514'});
    await assert.rejects(db.query("update public.expenses set name_sealed='clear string' where id=$1", [expenseId]), {code:'23514'});
    await db.query(`insert into public.expense_overrides
      (expense_id,user_id,month,year,amount_sealed,payment_method,payment_description_sealed)
      values ($1,$2,1,2026,$3,'other',$3)`, [expenseId,owner,sealed]);
    await db.query("select public.set_sealed_expense_payment_from($1,1,2026,'other',$2,null)", [expenseId,sealed]);
    assert.deepEqual((await db.query(`select payment_description,payment_description_sealed from public.expense_payment_changes
      where expense_id=$1`, [expenseId])).rows, [{payment_description:null,payment_description_sealed:sealed}]);
    assert.deepEqual((await db.query(`select payment_method,payment_description_sealed,amount_sealed from public.expense_overrides
      where expense_id=$1`, [expenseId])).rows, [{payment_method:null,payment_description_sealed:null,amount_sealed:sealed}]);
    await db.query("select public.set_sealed_expense_payment_from($1,1,2026,'pix',null,null)", [expenseId]);
    assert.deepEqual((await db.query(`select payment_method,payment_description_sealed from public.expense_payment_changes
      where expense_id=$1`, [expenseId])).rows, [{payment_method:'pix',payment_description_sealed:null}]);

    const cost = positionKey => JSON.stringify({sealed, reportId, positionKey});
    await assert.rejects(db.query("insert into public.investment_records(kind,report_id,data) values ('cost',$1,$2)",
      [reportId,cost('0')]), {code:'23505'});
    await assert.rejects(db.query("insert into public.investment_records(kind,report_id,data) values ('cost',$1,$2)",
      [reportId,cost('3')]), {code:'23503'});
    await db.exec('reset role');
    const sealedReport = {sealed,positionCount:1,incomeCount:1};
    await db.query('update public.investment_reports set data=$1 where id=$2', [JSON.stringify(sealedReport),reportId]);
    await db.exec('set role authenticated');
    await identify(owner);
    assert.deepEqual((await db.query('select data from public.investment_reports where id=$1',[reportId])).rows,
      [{data:sealedReport}]);
    await db.query('update public.investment_records set data=$1 where id=$2', [cost('0'),legacyCost.rows[0].id]);
    await db.query('update public.investment_records set data=$1 where id=$2',
      [JSON.stringify({sealed,...reconciliation}),legacyMatch.rows[0].id]);
    const otherManual = await db.query(`insert into public.investment_records (kind,data)
      values ('income',$1) returning id`, [JSON.stringify({sealed,status:'received'})]);
    await assert.rejects(db.query(`insert into public.investment_records(kind,report_id,data) values ('reconciliation',$1,$2)`,
      [reportId,JSON.stringify({sealed,...reconciliation,manualRecordId:otherManual.rows[0].id})]), {code:'23505'});

    await db.query(`insert into public.expense_cards (user_id,name_sealed,name_index) values ($1,$2,$3)`,
      [owner,sealed,'a'.repeat(64)]);
    await assert.rejects(db.query(`insert into public.expense_cards (user_id,name_sealed,name_index) values ($1,$2,$3)`,
      [owner,sealed,'a'.repeat(64)]), {code:'23505'});
    assert.deepEqual((await db.query('select name,name_sealed,in_use from public.list_sealed_expense_cards()')).rows,
      [{name:null,name_sealed:sealed,in_use:false}]);
    await identify(other);
    assert.deepEqual((await db.query('select name_sealed from public.expenses where id=$1', [expenseId])).rows, []);
    assert.deepEqual((await db.query('select * from public.list_sealed_expense_cards()')).rows, []);
    await assert.rejects(db.query("insert into public.investment_records(kind,report_id,data) values ('cost',$1,$2)",
      [reportId,cost('0')]), {code:'23503'});
  } finally {
    await db.close();
  }
});
