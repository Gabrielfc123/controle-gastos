const { requireAuth, sendAuthError } = require('../../lib/auth');
const { checkOwnership, requireUuid, sendError } = require('../../lib/validate');
const { expenseChanges } = require('../../lib/expenses');
const { sendExpensePaymentError } = require('../../lib/expense-payments');
const { expenseSelect, readExpense } = require('../../lib/list');

module.exports = async function handler(req, res) {
  let user;
  try { user = await requireAuth(req); }
  catch (error) { return sendAuthError(res, error); }
  const { supabase, userId } = user;

  try {
    const id = requireUuid(req.query.id, 'id');
    if (req.method === 'PUT') {
      const { privacy } = user;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const storedExpense = await checkOwnership(supabase, 'expenses', id, userId);
        const existing = readExpense(privacy, 'expenses', storedExpense, userId);
        const updates = expenseChanges(req.body || {}, existing);
        if (!Object.keys(updates).length) {
          const { installment_end_year, ...expense } = existing;
          return res.status(200).json(expense);
        }
        const stored = privacy ? privacy.sealFields('expenses', updates, existing) : updates;
        const mutation = supabase.from('expenses').update(stored).eq('id', id).eq('user_id', userId);
        const scoped = privacy ? mutation.eq('financial_revision', storedExpense.financial_revision) : mutation;
        const selected = scoped.select(expenseSelect(privacy, 'expenses'));
        const { data, error } = await (privacy ? selected.maybeSingle() : selected.single());
        if (error) return sendExpensePaymentError(res, error);
        if (data) return res.status(200).json(readExpense(privacy, 'expenses', data, userId));
      }
      return res.status(409).json({ error: 'O gasto foi atualizado. Tente novamente.' });
    }

    if (req.method === 'DELETE') {
      const { data, error } = await supabase.from('expenses').delete()
        .eq('id', id).eq('user_id', userId).select('id');
      if (error) return sendError(res, error);
      if (!data?.length) return res.status(404).json({ error: 'Gasto não encontrado' });
      return res.status(200).json({ success: true });
    }
  } catch (error) {
    return sendError(res, error);
  }
  return res.status(405).json({ error: 'Método não permitido' });
};
