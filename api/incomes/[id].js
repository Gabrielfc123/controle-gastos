const supabase = require('../../lib/supabase');
const { requireAuth } = require('../../lib/auth');
const { setCors } = require('../../lib/cors');
const { checkOwnership, sendError } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  let user;
  try {
    user = requireAuth(req);
  } catch {
    return res.status(401).json({ error: 'Não autorizado' });
  }

  const { id } = req.query;

  try {
    await checkOwnership('incomes', id, user.userId);
  } catch (err) {
    return sendError(res, err);
  }

  if (req.method === 'PUT') {
    const { name, amount, type_id } = req.body || {};
    const updates = {};
    if (name    !== undefined) updates.name    = String(name).trim();
    if (amount  !== undefined) updates.amount  = parseFloat(amount);
    if (type_id !== undefined) updates.type_id = String(type_id);

    const { data, error } = await supabase
      .from('incomes')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json(data);
  }

  if (req.method === 'DELETE') {
    const { data: deleted, error } = await supabase
      .from('incomes')
      .delete()
      .eq('id', id)
      .select();

    if (error) return res.status(500).json({ error: error.message });
    if (!deleted || deleted.length === 0) return res.status(404).json({ error: 'Nenhum registro deletado' });
    return res.status(200).json({ success: true });
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
