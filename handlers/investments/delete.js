const { requireAuth, sendAuthError } = require('../../lib/auth');
const { requireUuid, sendError } = require('../../lib/validate');

function deleteInvestment(table) {
  return async function handler(req, res) {
    let user;
    try { user = await requireAuth(req); }
    catch (error) { return sendAuthError(res, error); }
    if (req.method !== 'DELETE') return res.status(405).json({error:'Método não permitido.'});
    try {
      const id = requireUuid(req.query?.id, 'Identificador');
      const {data, error} = await user.supabase.from(table).delete()
        .eq('id', id).eq('user_id', user.userId).select('id').maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({error:'Registro não encontrado.'});
      return res.status(204).end();
    } catch (error) {
      return sendError(res, error);
    }
  };
}

module.exports = { deleteInvestment };
