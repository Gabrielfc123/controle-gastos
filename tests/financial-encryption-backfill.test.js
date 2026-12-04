'use strict';

const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { backfill, countPending, finalize, migrationConnection, verify } = require('../scripts/backfill-financial-encryption');
const { createFinancialPrivacy } = require('../lib/financial-encryption');

const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const requestKey = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const hash = 'd'.repeat(64);

async function database() {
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
    for (const name of ['migrations.sql', 'migrations_v2.sql', 'migrations_v3.sql', 'migrations_v4.sql']) {
      await db.exec(readFileSync(`supabase/${name}`, 'utf8').replace('create extension if not exists "uuid-ossp";', ''));
    }
    const namedMigrations = readdirSync('supabase/migrations').filter(name => name.endsWith('.sql')).sort();
    for (const name of namedMigrations) await db.exec(readFileSync(`supabase/migrations/${name}`, 'utf8'));
    await db.query('insert into auth.users values ($1,$2),($3,$4)', [owner, 'one@example.test', other, 'two@example.test']);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

async function one(db, sql, args) {
  return (await db.query(sql, args)).rows[0];
}

test('financial backfill keeps history, retries a competing edit and removes readable values', async () => {
  const db = await database();
  const privacy = createFinancialPrivacy(Buffer.alloc(32, 17).toString('base64'));
  try {
    const expense = await one(db, `insert into public.expenses
      (user_id,name,amount,category,month,year,is_fixed,payment_method,payment_description,obs)
      values ($1,'Expense fixture',42.03,'Private category',11,2023,true,'other','Private voucher','') returning id`, [owner]);
    await db.query(`insert into public.expenses (user_id,name,amount,category,month,year)
      values ($1,'Second account',69.95,'Private category',0,2024)`, [other]);
    await db.query(`insert into public.expense_overrides (user_id,expense_id,month,year,amount,obs)
      values ($1,$2,0,2024,81.01,'')`, [owner, expense.id]);
    await db.query(`insert into public.expense_payment_changes
      (user_id,expense_id,month,year,payment_method,payment_description)
      values ($1,$2,1,2024,'other','Future private voucher')`, [owner, expense.id]);
    await db.query(`insert into public.expense_cards(user_id,name) values ($1,'Travel card')`, [owner]);
    const type = await one(db, 'select id from public.income_types where user_id = $1 limit 1', [owner]);
    const income = await one(db, `insert into public.incomes (user_id,name,amount,type_id,month,year,request_key,request_fingerprint)
      values ($1,'Edited income name',200001.83,$2,10,2023,$3,$4) returning *`, [owner, type.id, requestKey, hash]);
    await assert.rejects(backfill(db, privacy, {requireCiphertext:true}), {code:'FINANCIAL_BACKFILL_CANARY_MISSING'});
    // An online edit can seal a field before the old idempotency fingerprint has been migrated.
    const edited = privacy.sealFields('incomes', {name:income.name}, income);
    await db.query('update public.incomes set name = null, name_sealed = $2 where id = $1', [income.id, edited.name_sealed]);
    await db.query(`insert into public.income_overrides (user_id,income_id,month,year,name)
      values ($1,$2,7,2024,'Historical raise')`, [owner, income.id]);
    const reportData = {period:'2026-11', positions:[{
      key:'fixture-only-held-by-customer', symbol:'TEST3', name:'Private holding', kind:'Ações',
      institution:'Private institution', valueCents:20000, quantity:2,
    }], income:[], trades:[]};
    const report = await one(db, `insert into public.investment_reports (user_id,period,fingerprint,data)
      values ($1,$2,$3,$4) returning id`, [owner, reportData.period, hash, reportData]);
    const recordData = {reportId:report.id,positionKey:reportData.positions[0].key,valueCents:9903};
    await db.query(`insert into public.investment_records (user_id,report_id,kind,data)
      values ($1,$2,'cost',$3)`, [owner, report.id, recordData]);
    const wrongKey = createFinancialPrivacy(Buffer.alloc(32, 18).toString('base64'));
    await assert.rejects(backfill(db, wrongKey, {requireCiphertext:true}));

    const before = await countPending(db);
    assert.equal(before.expenses, 2);
    assert.equal(before.incomes, 1);
    assert.equal(before.investment_records, 1);
    await assert.rejects(finalize(db, privacy), {code:'FINANCIAL_BACKFILL_PENDING'});
    let competed = false;
    const concurrent = {
      query: async (sql, args) => {
        if (!competed && sql.startsWith('update public.expenses ') && args.includes(expense.id)) {
          competed = true;
          // Update the exact row selected by the migrator after its read. The stale patch must miss.
          await db.query('update public.expenses set amount = amount + 1 where id = $1', [expense.id]);
        }
        return db.query(sql, args);
      },
    };
    const migrated = await backfill(concurrent, privacy, {batchSize:1, requireCiphertext:true});
    assert.equal(competed, true);
    assert.equal(migrated.expenses, 2);
    assert.ok(Object.values(await countPending(db)).every(count => count === 0));
    assert.ok(Object.values(await backfill(db, privacy)).every(count => count === 0));
    assert.deepEqual(await verify(db, privacy), await finalize(db, privacy));
    assert.deepEqual(await verify(db, privacy), await finalize(db, privacy));

    const stored = await one(db, 'select * from public.expenses where id = $1', [expense.id]);
    assert.deepEqual([stored.name,stored.amount,stored.category,stored.obs,stored.payment_description], Array(5).fill(null));
    const visible = privacy.openFields('expenses', stored);
    assert.equal(visible.name, 'Expense fixture');
    assert.equal(visible.category, 'Private category');
    assert.equal(visible.amount, 43.03);
    assert.equal(visible.obs, '');
    assert.equal(visible.payment_description, 'Private voucher');
    const savedIncome = await one(db, 'select * from public.incomes where id = $1', [income.id]);
    assert.equal(savedIncome.request_fingerprint_keyed, true);
    assert.equal(savedIncome.request_fingerprint, privacy.blind(owner, 'income-request', hash));
    assert.equal(privacy.openFields('incomes', savedIncome).name, 'Edited income name');
    const storedReport = await one(db, 'select * from public.investment_reports where id = $1', [report.id]);
    const storedCost = await one(db, 'select * from public.investment_records where report_id = $1', [report.id]);
    assert.deepEqual(Object.keys(storedReport.data).sort(), ['incomeCount','positionCount','sealed']);
    assert.equal(storedCost.data.positionKey, '0');
    assert.equal(storedReport.fingerprint, privacy.blind(owner, 'investment-report', hash));
    assert.ok(!JSON.stringify(storedCost.data).includes(recordData.positionKey));
    await assert.rejects(db.query(`insert into public.expenses (user_id,name,amount,category,month,year)
      values ($1,'plaintext restored',5,'private',0,2024)`, [owner]), {code:'23514'});
    await assert.rejects(verify(db, wrongKey));
  } finally {
    await db.close();
  }
});

test('financial migration connections enforce the target project and cloud certificate checks', () => {
  const project = 'abcdabcdefghijklmnop';
  const config = {
    FINANCIAL_MIGRATION_PROJECT_REF:project,
    FINANCIAL_MIGRATION_DATABASE_URL:`postgresql://postgres:p@db.${project}.supabase.co:5432/postgres?sslmode=require`,
  };
  const connection = migrationConnection(config);
  assert.equal(connection.ssl.rejectUnauthorized, true);
  assert.equal(new URL(connection.connectionString).search, '');
  assert.throws(() => migrationConnection({...config,FINANCIAL_MIGRATION_PROJECT_REF:'zzzzzzzzzzzzzzzzzzzz'}));
  assert.throws(() => migrationConnection({...config,FINANCIAL_MIGRATION_DATABASE_URL:
    config.FINANCIAL_MIGRATION_DATABASE_URL.replace('require','disable')}));
  const pooler = `postgresql://postgres.${project}:p@aws-0-us-east-1.pooler.supabase.com:5432/postgres`;
  assert.equal(migrationConnection({...config,FINANCIAL_MIGRATION_DATABASE_URL:pooler}).ssl.rejectUnauthorized, true);
  assert.throws(() => migrationConnection({...config,FINANCIAL_MIGRATION_DATABASE_URL:pooler.replace('5432','6543')}));
  const local = {FINANCIAL_MIGRATION_DATABASE_URL:'postgresql://postgres:p@127.0.0.1:54322/postgres'};
  assert.throws(() => migrationConnection(local));
  assert.equal(migrationConnection({...local,FINANCIAL_MIGRATION_ALLOW_LOOPBACK:'1'}).ssl, false);
});
