const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');

const owner = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';

test('the legacy financial tables give only authenticated owners access', async () => {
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
    for (const path of ['migrations.sql', 'migrations_v2.sql', 'migrations_v3.sql', 'migrations_v4.sql']) {
      const sql = fs.readFileSync(`supabase/${path}`, 'utf8');
      await db.exec(sql.replace('create extension if not exists "uuid-ossp";', ''));
    }
    for (const name of fs.readdirSync('supabase/migrations').filter(name => name.endsWith('.sql')).sort()) {
      await db.exec(fs.readFileSync(`supabase/migrations/${name}`, 'utf8'));
    }
    await db.query('insert into auth.users values ($1,$2),($3,$4)', [owner,'one@example.test',other,'two@example.test']);
    await db.exec('set role anon');
    await assert.rejects(db.query('select id from public.expenses'), { code:'42501' });
    await assert.rejects(db.query('select id from public.profiles'), { code:'42501' });
    await db.exec('set role authenticated');
    const identify = user => db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
    await identify(owner);
    const expense = await db.query(`insert into public.expenses (user_id,name,amount,category,month,year)
      values ($1,'Synthetic expense',42,'Teste',0,2026) returning id`, [owner]);
    const id = expense.rows[0].id;
    const type = await db.query('select id from public.income_types where user_id=$1 limit 1', [owner]);
    assert.equal(type.rows.length, 1, 'new account kept its initial types');
    await identify(other);
    assert.deepEqual((await db.query('select id from public.expenses where id=$1', [id])).rows, []);
    assert.deepEqual((await db.query('update public.expenses set amount=99 where id=$1 returning id', [id])).rows, []);
    await assert.rejects(db.query(`insert into public.expense_exceptions (user_id,expense_id,month,year)
      values ($1,$2,1,2026)`, [other,id]), { code:'23503' });
    await assert.rejects(db.query(`insert into public.incomes (user_id,name,amount,type_id,month,year)
      values ($1,'Synthetic income',20,$2,1,2026)`, [other,type.rows[0].id]), { code:'23503' });
    await identify(owner);
    await db.query('update public.expenses set amount=45 where id=$1', [id]);
    assert.equal((await db.query('select amount from public.expenses where id=$1', [id])).rows[0].amount, '45.00');
    assert.deepEqual((await db.query('delete from public.income_types where id=$1 returning id', [type.rows[0].id])).rows, []);

    const addCard = user => db.query("insert into public.expense_cards (user_id,name) values ($1,'Pessoal') returning id", [user]);
    const ownCard = (await addCard(owner)).rows[0].id;
    await assert.rejects(db.query("insert into public.expense_cards (user_id,name) values ($1,' pessoal ')", [owner]), { code:'23505' });
    await identify(other);
    const otherCard = (await addCard(other)).rows[0].id;
    assert.deepEqual((await db.query('select id from public.expense_cards where id=$1', [ownCard])).rows, []);
    await identify(owner);
    await assert.rejects(db.query(`insert into public.expenses
      (user_id,name,amount,category,month,year,payment_method,installments,spread_installments)
      values ($1,'Compra nova',10,'Teste',0,2026,'pix',2,true)`, [owner]), { code:'23514' });
    const legacy = await db.query(`insert into public.expenses
      (user_id,name,amount,category,month,year,installments,spread_installments)
      values ($1,'Compra antiga',10,'Teste',0,2026,2,true) returning id`, [owner]);
    await db.query("update public.expenses set payment_method='pix' where id=$1", [legacy.rows[0].id]);
    await assert.rejects(db.query('update public.expenses set installments=3 where id=$1', [legacy.rows[0].id]), { code:'23514' });
    await assert.rejects(db.query("update public.expenses set payment_method='debit',card_id=$1 where id=$2", [otherCard,id]), { code:'23503' });
    await db.query("update public.expenses set is_fixed=true,payment_method='debit',card_id=$1 where id=$2", [ownCard,id]);

    await db.query("insert into public.expense_overrides (expense_id,user_id,month,year,amount,payment_method) values ($1,$2,3,2026,50,'pix'),($1,$2,4,2026,55,'cash')", [id,owner]);
    await db.query("select public.set_expense_payment_from($1,3,2026,'boleto',null,null)", [id]);
    assert.deepEqual((await db.query('select month,amount,payment_method from public.expense_overrides where expense_id=$1 order by month', [id])).rows,
      [{ month:3,amount:'50.00',payment_method:null }, { month:4,amount:'55.00',payment_method:'cash' }]);
    assert.equal((await db.query('select month,payment_method from public.expense_payment_changes where expense_id=$1', [id])).rows[0].month, 3);
    assert.equal((await db.query('select payment_method from public.expenses where id=$1', [id])).rows[0].payment_method, 'debit');
    await assert.rejects(db.query("update public.expenses set payment_method='pix',card_id=null where id=$1", [id]), { code:'23514' });
    await assert.rejects(db.query('update public.expenses set is_fixed=false where id=$1', [id]), { code:'23514' });
    assert.equal((await db.query('select in_use from public.list_expense_cards() where id=$1', [ownCard])).rows[0].in_use, true);
    await assert.rejects(db.query('delete from public.expense_cards where id=$1', [ownCard]), { code:'23503' });
    await db.query('update public.expense_cards set archived_at=now() where id=$1', [ownCard]);
    await assert.rejects(db.query("select public.set_expense_payment_from($1,5,2026,'debit',null,$2)", [id,ownCard]), { code:'23514' });
    await db.query('update public.expenses set amount=46 where id=$1', [id]);
    await identify(other);
    await assert.rejects(db.query("select public.set_expense_payment_from($1,5,2026,'pix',null,null)", [id]), { code:'23503' });
  } finally {
    await db.close();
  }
});
