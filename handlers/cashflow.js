const { requireAuth, sendAuthError } = require('../lib/auth');
const { listCategories, listIncomeTypes, listExpenses, listIncomes, listYearRows, expenseOverrideColumns } = require('../lib/list');
const { requireValidYear, sendError } = require('../lib/validate');

module.exports = async function cashflow(req, res) {
  let user;
  try { user = await requireAuth(req); }
  catch (error) { return sendAuthError(res, error); }
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método não permitido' });

  try {
    const year = requireValidYear(req.query?.year);
    const { supabase, userId, privacy } = user;
    const data = await Promise.all([
      listCategories(user),
      listIncomeTypes(user),
      listIncomes(user, year),
      listExpenses(user, year),
      listYearRows(supabase, 'expense_exceptions', userId, year, 'id,user_id,expense_id,month,year'),
      listYearRows(supabase, 'expense_overrides', userId, year, expenseOverrideColumns, privacy),
      listYearRows(supabase, 'income_exceptions', userId, year, 'id,user_id,income_id,month,year'),
      listYearRows(supabase, 'income_overrides', userId, year, 'id,user_id,income_id,month,year,name,amount', privacy),
    ]);
    const failure = data.find(result => result.error);
    if (failure) return sendError(res, failure.error);
    const [categories, incomeTypes, incomes, expenses, expenseExceptions, expenseOverrides, incomeExceptions, incomeOverrides] =
      data.map(result => result.data);
    return res.status(200).json({ categories, incomeTypes, incomes, expenses, expenseExceptions, expenseOverrides, incomeExceptions, incomeOverrides });
  } catch (error) {
    return sendError(res, error);
  }
};
