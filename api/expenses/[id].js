const supabase = require('../../lib/supabase');
const { requireAuth } = require('../../lib/auth');
const { setCors } = require('../../lib/cors');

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

  // Verificar ownership para PUT e DELETE
  const { data: expense, error: fetchError } = await supabase
    .from('expenses')
    .select('id, user_id')
    .eq('id', id)
    .single();

  if (fetchError || !expense) return res.status(404).json({ error: 'Gasto não encontrado' });
  if (expense.user_id !== user.userId) return res.status(403).json({ error: 'Proibido' });

  // PUT — atualizar gasto
  if (req.method === 'PUT') {
    const {
      name, amount, category, is_fixed, is_credit,
      installments, day, month, year, obs,
    } = req.body || {};

    const updates = {};
    if (name !== undefined)         updates.name = name;
    if (amount !== undefined)       updates.amount = amount;
    if (category !== undefined)     updates.category = category;
    if (is_fixed !== undefined)     updates.is_fixed = is_fixed;
    if (is_credit !== undefined)    updates.is_credit = is_credit;
    if (installments !== undefined) updates.installments = installments;
    if (day !== undefined)          updates.day = day;
    if (month !== undefined)        updates.month = month;
    if (year !== undefined)         updates.year = year;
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

  // DELETE — remover gasto
  if (req.method === 'DELETE') {
    console.log('[DELETE /expenses] id recebido:', id);
    console.log('[DELETE /expenses] user_id do token:', user.userId);
    const { data: deleted, error: deleteError } = await supabase
      .from('expenses')
      .delete()
      .eq('id', id)
      .select();
    console.log('[DELETE /expenses] resultado Supabase:', JSON.stringify({ deleted, deleteError }));
    if (deleteError) return res.status(500).json({ error: deleteError.message });
    if (!deleted || deleted.length === 0) return res.status(404).json({ error: 'Nenhum registro deletado' });
    return res.status(200).json({ success: true });
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
