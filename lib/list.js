const { requireValidYear } = require('./validate');
const { paymentColumns } = require('./expense-payments');

const expenseColumns = 'id,user_id,name,amount,category,is_fixed,is_credit,installments,day,month,year,obs,created_at,spread_installments,'
  + paymentColumns + ',payment_card:expense_cards!expenses_payment_card_fk(id,name,archived_at),'
  + 'payment_changes:expense_payment_changes!expense_payment_changes_expense_fk(month,year,' + paymentColumns
  + ',payment_card:expense_cards!expense_payment_changes_card_fk(id,name,archived_at))';
const expenseOverrideColumns = 'id,user_id,expense_id,month,year,name,amount,category,day,obs,' + paymentColumns
  + ',payment_card:expense_cards!expense_overrides_payment_card_fk(id,name,archived_at)';
const incomeColumns = 'id,user_id,name,amount,type_id,month,year,created_at';
const categoryColumns = 'id,user_id,name,color,created_at,position';

async function listRows(buildQuery) {
  const rows = [];
  const size = 250;
  for (let start = 0; ; start += size) {
    const { data, error } = await buildQuery().order('id').range(start, start + size - 1);
    if (error) return { error };
    rows.push(...data);
    if (data.length < size) return { data: rows };
  }
}

function listYearRows(supabase, table, userId, input, columns = '*') {
  const year = input === undefined ? null : requireValidYear(input);
  return listRows(() => {
    const query = supabase.from(table).select(columns).eq('user_id', userId);
    return year === null ? query : query.eq('year', year);
  });
}

function listExpenses({ supabase, userId }, input) {
  const year = input === undefined ? null : requireValidYear(input);
  return listRows(() => {
    const query = supabase.from('expenses').select(expenseColumns).eq('user_id', userId).order('created_at');
    if (year === null) return query;
    return query.or(`year.eq.${year},and(is_fixed.eq.true,year.lt.${year}),and(spread_installments.eq.true,installments.gt.1,year.lt.${year},installment_end_year.gte.${year})`);
  });
}

function listIncomes({ supabase, userId }, input) {
  const year = input === undefined ? null : requireValidYear(input);
  return listRows(() => {
    const source = year === null ? supabase.from('incomes') :
      supabase.rpc('cashflow_incomes_for_year', { target_year: year }, { get: true });
    return source.select(incomeColumns).eq('user_id', userId).order('created_at');
  });
}

function listCategories({ supabase, userId }) {
  return listRows(() => supabase.from('categories').select(categoryColumns).eq('user_id', userId)
    .order('position', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true }));
}

function listIncomeTypes({ supabase, userId }) {
  return listRows(() => supabase.from('income_types')
    .select('id,user_id,label,behavior,deletable,created_at').eq('user_id', userId)
    .order('created_at', { ascending: true }));
}

module.exports = { listRows, listYearRows, listExpenses, listIncomes, listCategories, listIncomeTypes, expenseColumns, expenseOverrideColumns, incomeColumns };
