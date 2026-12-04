const { requireAuth, sendAuthError } = require('../../lib/auth');
const { requireFields, sendError } = require('../../lib/validate');
const { expenseChanges } = require('../../lib/expenses');
const { sendExpensePaymentError } = require('../../lib/expense-payments');
const { expenseColumns, listExpenses } = require('../../lib/list');

module.exports = async function handler(req, res) {
  let user;
  try { user = await requireAuth(req); }
  catch (error) { return sendAuthError(res, error); }
  const { supabase, userId } = user;

  try {
    if (req.method === 'GET') {
      const { data, error } = await listExpenses(user, req.query?.year);
      if (error) return sendError(res, error);
      return res.status(200).json(data);
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      requireFields(body, ['name', 'amount', 'category', 'month', 'year']);
      const { data, error } = await supabase.from('expenses')
        .insert({ ...expenseChanges(body), user_id: userId }).select(expenseColumns).single();
      if (error) return sendExpensePaymentError(res, error);
      return res.status(201).json(data);
    }
  } catch (error) {
    return sendError(res, error);
  }
  return res.status(405).json({ error: 'Método não permitido' });
};
