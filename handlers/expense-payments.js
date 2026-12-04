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
    const identity = {
      user_id: user.userId,
      expense_id: requireUuid(body.expense_id, 'Gasto'),
      month: requireValidMonth(body.month),
      year: requireValidYear(body.year),
    };
    const { privacy } = user;
    const description = privacy ? {
      sealed_description: privacy.sealFields('expense_payment_changes', payment, identity).payment_description_sealed,
    } : { description: payment.payment_description };
    const { error } = await user.supabase.rpc(privacy ? 'set_sealed_expense_payment_from' : 'set_expense_payment_from', {
      target_expense: identity.expense_id,
      target_month: identity.month,
      target_year: identity.year,
      method: payment.payment_method,
      ...description,
      target_card: payment.card_id,
    });
    if (error) return sendExpensePaymentError(res, error);
    return res.status(200).json({ success: true });
  } catch (error) {
    return sendError(res, error);
  }
};
