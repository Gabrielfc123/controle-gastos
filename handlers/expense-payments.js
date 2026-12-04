const { requireAuth, sendAuthError } = require('../lib/auth');
const { paymentChanges, sendExpensePaymentError } = require('../lib/expense-payments');
const { requireFields, requireUuid, requireValidMonth, requireValidYear, sendError } = require('../lib/validate');

module.exports = async function expensePayments(req, res) {
  let user;
  try { user = await requireAuth(req); }
  catch (error) { return sendAuthError(res, error); }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  try {
    const body = req.body || {};
    requireFields(body, ['expense_id', 'month', 'year', 'payment_method']);
    const payment = paymentChanges(body);
    const { error } = await user.supabase.rpc('set_expense_payment_from', {
      target_expense: requireUuid(body.expense_id, 'Gasto'),
      target_month: requireValidMonth(body.month),
      target_year: requireValidYear(body.year),
      method: payment.payment_method,
      description: payment.payment_description,
      target_card: payment.card_id,
    });
    if (error) return sendExpensePaymentError(res, error);
    return res.status(200).json({ success: true });
  } catch (error) {
    return sendError(res, error);
  }
};
