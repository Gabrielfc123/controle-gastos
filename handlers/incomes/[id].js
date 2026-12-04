const { requireAuth, sendAuthError } = require('../../lib/auth');
const { checkOwnership, requirePositiveNumber, requireText, requireUuid, sendError } = require('../../lib/validate');
const { incomeColumns } = require('../../lib/list');
const { financialColumns, openFinancialRow } = require('../../lib/financial-encryption');

module.exports = async function handler(req, res) {
  let user;
  try {
    user = await requireAuth(req);
  } catch (error) {
    return sendAuthError(res, error);
  }
  const { supabase, userId } = user;

  const { id } = req.query;

  let existing;
  try {
    existing = await checkOwnership(supabase, 'incomes', id, user.userId);
  } catch (err) {
    return sendError(res, err);
  }

  if (req.method === 'PUT') {
    const { name, amount, type_id } = req.body || {};
    const updates = {};
    try {
      const { privacy } = user;
      if (name !== undefined) updates.name = requireText(name, 'name', 150);
      if (amount !== undefined) updates.amount = requirePositiveNumber(amount, 'amount');
      if (type_id !== undefined && type_id !== existing.type_id) {
        updates.type_id = requireUuid(type_id, 'type_id');
        await checkOwnership(supabase, 'income_types', updates.type_id, userId);
      }
      if (!Object.keys(updates).length) {
        const { request_key, request_fingerprint, ...income } = existing;
        return res.status(200).json(openFinancialRow(privacy, 'incomes', income, userId));
      }
      const stored = privacy ? privacy.sealFields('incomes', updates, existing) : updates;
      const { data, error } = await supabase.from('incomes').update(stored)
        .eq('id', id).eq('user_id', userId).select(financialColumns(privacy, 'incomes', incomeColumns)).single();
      if (error) return sendError(res, error);
      return res.status(200).json(openFinancialRow(privacy, 'incomes', data, userId));
    } catch (error) {
      return sendError(res, error);
    }
  }

  if (req.method === 'DELETE') {
    const { data: deleted, error } = await supabase
      .from('incomes')
      .delete()
      .eq('id', id).eq('user_id', user.userId)
      .select('id');

    if (error) return sendError(res, error);
    if (!deleted || deleted.length === 0) return res.status(404).json({ error: 'Nenhum registro deletado' });
    return res.status(200).json({ success: true });
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
