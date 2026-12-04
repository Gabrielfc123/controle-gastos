const { sendError } = require('../../lib/validate');
const { requireAuth, sendAuthError } = require('../../lib/auth');

module.exports = async function handler(req, res) {
  let user;
  try {
    user = await requireAuth(req);
  } catch (error) {
    return sendAuthError(res, error);
  }
  const { supabase } = user;

  const { id } = req.query;

  if (req.method === 'DELETE') {
    const { data: incomeType, error: fetchError } = await supabase
      .from('income_types')
      .select('id, user_id, deletable')
      .eq('id', id).eq('user_id', user.userId)
      .single();

    if (fetchError || !incomeType) return res.status(404).json({ error: 'Tipo de receita não encontrado' });
    if (incomeType.user_id !== user.userId) return res.status(403).json({ error: 'Proibido' });
    if (!incomeType.deletable) return res.status(400).json({ error: 'Este tipo de receita não pode ser excluído' });

    const { data: deleted, error } = await supabase.from('income_types').delete().eq('id', id).eq('user_id', user.userId).select('id');
    if (error) return sendError(res, error);
    if (!deleted?.length) return res.status(404).json({ error: 'Registro não encontrado' });
    return res.status(200).json({ success: true });
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
