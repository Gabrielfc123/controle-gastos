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
    const { data: exc } = await supabase
      .from('expense_exceptions').select('id, user_id').eq('id', id).eq('user_id', user.userId).single();
    if (!exc || exc.user_id !== user.userId) {
      return res.status(404).json({ error: 'Exceção não encontrada' });
    }

    const { data: deleted, error } = await supabase.from('expense_exceptions').delete().eq('id', id).eq('user_id', user.userId).select('id');
    if (error) return sendError(res, error);
    if (!deleted?.length) return res.status(404).json({ error: 'Registro não encontrado' });
    return res.status(200).json({ success: true });
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
