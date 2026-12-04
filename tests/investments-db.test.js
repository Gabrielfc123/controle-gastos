const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');

test('investment database isolates users, prevents cross-account cost links and keeps reports immutable', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      grant usage on schema auth to authenticated;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      alter default privileges in schema public grant all on tables to anon, authenticated;
    `);
    await db.exec(fs.readFileSync('supabase/migrations/20261202202805_investments.sql', 'utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261203010000_investment_reconciliation.sql', 'utf8'));
    const a = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
    const b = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
    await db.query('insert into auth.users values ($1),($2)', [a,b]);
    const setUser = user => db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
    await db.exec('set role authenticated');
    await setUser(a);
    const data = {period:'2026-11',positions:[{
      key:'fixture',symbol:'TEST3',name:'Ativo de teste',kind:'Ações',institution:'Corretora',
      valueCents:200,quantity:2,
    }],income:[],trades:[]};
    const createReport = 'insert into public.investment_reports (period,fingerprint,data) values ($1,$2,$3) returning id, user_id';
    const report = (await db.query(createReport, [data.period,'a'.repeat(64),data])).rows[0];
    assert.equal(report.user_id, a);
    await assert.rejects(db.query(createReport, [data.period,'b'.repeat(64),data]), {code:'23505'});
    await assert.rejects(db.query('update public.investment_reports set data = $1', [data]), {code:'42501'});
    await assert.rejects(db.query('insert into public.investment_reports (user_id,period,fingerprint,data) values ($1,$2,$3,$4)',
      [b,data.period,'a'.repeat(64),data]), {code:'42501'});
    const createCost = "insert into public.investment_records (report_id,kind,data) values ($1,'cost',$2) returning id";
    const cost = {reportId:report.id,positionKey:'fixture',valueCents:150};
    const record = (await db.query(createCost, [report.id,cost])).rows[0];
    const addManualPosition = "insert into public.investment_records (kind,data) values ('position',$1) returning id";
    const manualPosition = {kind:'Ações',symbol:'TEST3',date:'2026-11-28',institution:'Corretora',valueCents:200,quantity:2};
    const manual = (await db.query(addManualPosition, [manualPosition])).rows[0];
    const addLink = "insert into public.investment_records (report_id,kind,data) values ($1,'reconciliation',$2) returning id";
    const link = {reportId:report.id,manualRecordId:manual.id,section:'positions',sourceKey:'fixture'};
    const linked = (await db.query(addLink, [report.id,link])).rows[0];
    await assert.rejects(db.query(addLink, [report.id,link]), {code:'23505'});
    await assert.rejects(db.query(addLink, [report.id,{...link, sourceKey:'missing'}]), {code:'23503'});
    await assert.rejects(db.query(createCost, [report.id,{...cost,positionKey:'missing'}]), {code:'23503'});
    await assert.rejects(db.query(createReport, ['2026-12','d'.repeat(64),{
      ...data,period:'2026-12',positions:[{...data.positions[0],leakedContent:'ignored bytes'}],
    }]), {code:'23514'});
    await assert.rejects(db.query(createCost, [report.id,cost]), {code:'23505'});
    await setUser(b);
    const someoneElsesManual = (await db.query(addManualPosition, [manualPosition])).rows[0];
    await setUser(a);
    await assert.rejects(db.query(addLink, [report.id,{...link, manualRecordId:someoneElsesManual.id}]), {code:'23503'});
    await setUser(b);
    assert.deepEqual((await db.query('select * from public.investment_reports')).rows, []);
    assert.deepEqual((await db.query('select id from public.investment_records')).rows, [someoneElsesManual]);
    assert.deepEqual((await db.query('delete from public.investment_records where id=$1 returning id', [record.id])).rows, []);
    assert.deepEqual((await db.query('delete from public.investment_reports where id=$1 returning id', [report.id])).rows, []);
    await assert.rejects(db.query(createCost, [report.id,cost]), {code:'23503'});
    assert.equal((await db.query(createReport, [data.period,'a'.repeat(64),data])).rows[0].user_id, b);
    await setUser(a);
    await db.query('delete from public.investment_reports where id=$1', [report.id]);
    assert.deepEqual((await db.query('select id from public.investment_records')).rows, [manual]);
    assert.equal((await db.query('select id from public.investment_records where id=$1', [linked.id])).rows.length, 0);
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from public.investment_reports'), {code:'42501'});
  } finally {
    await db.close();
  }
});
