const { requireValidYear } = require('./validate');
const { paymentColumns } = require('./expense-payments');
const { financialColumns, openFinancialRow } = require('./financial-encryption');

const expenseColumns = 'id,user_id,name,amount,category,is_fixed,is_credit,installments,day,month,year,obs,created_at,spread_installments,'
  + paymentColumns + ',payment_card:expense_cards!expenses_payment_card_fk(id,name,archived_at),'
  + 'payment_changes:expense_payment_changes!expense_payment_changes_expense_fk(month,year,' + paymentColumns
  + ',payment_card:expense_cards!expense_payment_changes_card_fk(id,name,archived_at))';
const expenseOverrideColumns = 'id,user_id,expense_id,month,year,name,amount,category,day,obs,' + paymentColumns
  + ',payment_card:expense_cards!expense_overrides_payment_card_fk(id,name,archived_at)';
const incomeColumns = 'id,user_id,name,amount,type_id,month,year,created_at';
const categoryColumns = 'id,user_id,name,color,created_at,position';

function expenseSelect(privacy, table) {
  if (!privacy) return table === 'expenses' ? expenseColumns : expenseOverrideColumns;
  const columns = table === 'expenses' ? expenseColumns : expenseOverrideColumns;
  return financialColumns(privacy, table, columns
    .replaceAll('(id,name,archived_at)', '(id,name,archived_at,name_sealed)')
    .replace(`(month,year,${paymentColumns},`, `(month,year,${paymentColumns},payment_description_sealed,`));
}

function readExpense(privacy, table, row, userId) {
  const expense = openFinancialRow(privacy, table, row, userId);
  if (!expense) return expense;
  if (expense.payment_card) expense.payment_card = openFinancialRow(privacy, 'expense_cards', expense.payment_card, userId);
  if (expense.payment_changes) expense.payment_changes = expense.payment_changes.map(change => {
    const result = openFinancialRow(privacy, 'expense_payment_changes', change, userId, { ...change, expense_id: expense.id });
    if (result.payment_card) result.payment_card = openFinancialRow(privacy, 'expense_cards', result.payment_card, userId);
    return result;
  });
  return expense;
}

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

async function listYearRows(supabase, table, userId, input, columns = '*', privacy = null) {
  const year = input === undefined ? null : requireValidYear(input);
  const selected = table === 'expense_overrides' ? expenseSelect(privacy, table) : financialColumns(privacy, table, columns);
  const result = await listRows(() => {
    const query = supabase.from(table).select(selected).eq('user_id', userId);
    return year === null ? query : query.eq('year', year);
  });
  if (result.error) return result;
  return { data: result.data.map(row => table === 'expense_overrides' ? readExpense(privacy, table, row, userId)
    : openFinancialRow(privacy, table, row, userId)) };
}

async function listExpenses({ supabase, userId, privacy }, input) {
  const year = input === undefined ? null : requireValidYear(input);
  const result = await listRows(() => {
    const query = supabase.from('expenses').select(expenseSelect(privacy, 'expenses')).eq('user_id', userId).order('created_at');
    if (year === null) return query;
    return query.or(`year.eq.${year},and(is_fixed.eq.true,year.lt.${year}),and(spread_installments.eq.true,installments.gt.1,year.lt.${year},installment_end_year.gte.${year})`);
  });
  return result.error ? result : { data: result.data.map(row => readExpense(privacy, 'expenses', row, userId)) };
}

async function listIncomes({ supabase, userId, privacy }, input) {
  const year = input === undefined ? null : requireValidYear(input);
  const result = await listRows(() => {
    const source = year === null ? supabase.from('incomes') :
      supabase.rpc('cashflow_incomes_for_year', { target_year: year }, { get: true });
    return source.select(financialColumns(privacy, 'incomes', incomeColumns)).eq('user_id', userId).order('created_at');
  });
  return result.error ? result : { data: result.data.map(row => openFinancialRow(privacy, 'incomes', row, userId)) };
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

module.exports = { listRows, listYearRows, listExpenses, listIncomes, listCategories, listIncomeTypes,
  expenseSelect, readExpense, expenseOverrideColumns, incomeColumns };
