const { requireAuth, sendAuthError } = require('../../lib/auth');
const { checkOwnership, requireUuid, sendError } = require('../../lib/validate');
const { expenseChanges } = require('../../lib/expenses');

module.exports = async function handler(req, res) {
  let user;
  try { user = await requireAuth(req); }
  catch (error) { return sendAuthError(res, error); }
  const { supabase, userId } = user;

  try {
    const id = requireUuid(req.query.id, 'id');
    if (req.method === 'PUT') {
      const existing = await checkOwnership(supabase, 'expenses', id, userId);
      const updates = expenseChanges(req.body || {}, existing);
      if (!Object.keys(updates).length) return res.status(200).json(existing);
      const { data, error } = await supabase.from('expenses').update(updates)
        .eq('id', id).eq('user_id', userId).select().single();
      if (error) return sendError(res, error);
      return res.status(200).json(data);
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
