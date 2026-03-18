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
    await checkOwnership('expenses', id, user.userId);
  } catch (err) {
    return sendError(res, err);
  }

  if (req.method === 'PUT') {
    const {
      name, amount, category, is_fixed, is_credit,
      installments, day, month, year, obs,
    } = req.body || {};

    const updates = {};
    if (name !== undefined)         updates.name = String(name).trim();
    if (amount !== undefined)       updates.amount = parseFloat(amount);
    if (category !== undefined)     updates.category = category;
    if (is_fixed !== undefined)     updates.is_fixed = is_fixed;
    if (is_credit !== undefined)    updates.is_credit = is_credit;
    if (installments !== undefined) updates.installments = parseInt(installments, 10);
    if (day !== undefined)          updates.day = day != null ? parseInt(day, 10) : null;
    if (month !== undefined)        updates.month = parseInt(month, 10);
    if (year !== undefined)         updates.year = parseInt(year, 10);
    if (obs !== undefined)          updates.obs = obs;

    const { data, error } = await supabase
      .from('expenses')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json(data);
  }

  if (req.method === 'DELETE') {
    const { data: deleted, error } = await supabase
      .from('expenses')
      .delete()
      .eq('id', id)
      .select();

    if (error) return res.status(500).json({ error: error.message });
    if (!deleted || deleted.length === 0) return res.status(404).json({ error: 'Nenhum registro deletado' });
    return res.status(200).json({ success: true });
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
