const { randomUUID } = require('node:crypto');
const { requireAuth, sendAuthError } = require('../../lib/auth');
const { requireFields, sendError } = require('../../lib/validate');
const { expenseChanges } = require('../../lib/expenses');
const { sendExpensePaymentError } = require('../../lib/expense-payments');
const { expenseSelect, listExpenses, readExpense } = require('../../lib/list');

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
      const { privacy } = user;
      const record = { ...expenseChanges(body), user_id: userId };
      const stored = privacy ? privacy.sealFields('expenses', { id: randomUUID(), obs: '', ...record }) : record;
      const { data, error } = await supabase.from('expenses')
        .insert(stored).select(expenseSelect(privacy, 'expenses')).single();
      if (error) return sendExpensePaymentError(res, error);
      return res.status(201).json(readExpense(privacy, 'expenses', data, userId));
    }
  } catch (error) {
    return sendError(res, error);
  }
  return res.status(405).json({ error: 'Método não permitido' });
};
