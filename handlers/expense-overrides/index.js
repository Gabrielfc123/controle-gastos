const { expenseFields } = require('../../lib/expenses');
const { listYearRows, expenseOverrideColumns, readExpense } = require('../../lib/list');
const { paymentChanges, sendExpensePaymentError } = require('../../lib/expense-payments');
const { requireAuth, sendAuthError } = require('../../lib/auth');
const { requireFields, requireUuid, requireValidMonth, requireValidYear, sendError } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  let user;
  try {
    user = await requireAuth(req);
  } catch (error) {
    return sendAuthError(res, error);
  }
  const { supabase } = user;

  if (req.method === 'GET') {
    try {
      const { data, error } = await listYearRows(supabase, 'expense_overrides', user.userId, req.query.year, expenseOverrideColumns, user.privacy);
      if (error) return sendError(res, error);
      return res.status(200).json(data);
    } catch (error) {
      return sendError(res, error);
    }
  }

  if (req.method === 'POST') {
    try {
      const body = req.body || {};
      requireFields(body, ['expense_id', 'month', 'year']);
      const month = requireValidMonth(body.month);
      const year  = requireValidYear(body.year);
      const parentId = requireUuid(body.expense_id, 'expense_id');

      const { data: expense } = await supabase
        .from('expenses').select('id, user_id').eq('id', parentId).eq('user_id', user.userId).single();
      if (!expense || expense.user_id !== user.userId) {
        return res.status(404).json({ error: 'Gasto não encontrado' });
      }

      const record = {
        user_id:    user.userId,
        expense_id: body.expense_id,
        month,
        year,
        name: body.name == null ? null : expenseFields.name(body.name),
        amount: body.amount == null ? null : expenseFields.amount(body.amount),
        category: body.category == null ? null : expenseFields.category(body.category),
        day: body.day == null ? null : expenseFields.day(body.day),
        obs: body.obs == null ? null : expenseFields.obs(body.obs),
        ...paymentChanges(body),
      };

      const { privacy } = user;
      const stored = privacy ? privacy.sealFields('expense_overrides', record) : record;
      const { data, error } = await supabase
        .from('expense_overrides')
        .upsert(stored, { onConflict: 'expense_id,month,year' })
        .select()
        .single();

      if (error) return sendExpensePaymentError(res, error);
      return res.status(201).json(readExpense(privacy, 'expense_overrides', data, user.userId));
    } catch (err) {
      return sendError(res, err);
    }
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
