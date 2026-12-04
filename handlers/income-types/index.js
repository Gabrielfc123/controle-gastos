const { requireText, sendError } = require('../../lib/validate');
const { listRows } = require('../../lib/list');
const { requireAuth, sendAuthError } = require('../../lib/auth');

module.exports = async function handler(req, res) {
  let user;
  try {
    user = await requireAuth(req);
  } catch (error) {
    return sendAuthError(res, error);
  }
  const { supabase } = user;

  // GET — listar tipos de receita
  if (req.method === 'GET') {
    const { data, error } = await listRows(() => supabase
      .from('income_types')
      .select('*')
      .eq('user_id', user.userId)
      .order('created_at', { ascending: true }));

    if (error) return sendError(res, error);
    return res.status(200).json(data);
  }

  // POST — criar tipo de receita
  if (req.method === 'POST') {
    const { behavior } = req.body || {};
    let label;
    try { label = requireText(req.body?.label, 'label', 100); }
    catch (error) { return sendError(res, error); }
    if (!['recurring', 'once'].includes(behavior)) {
      return res.status(400).json({ error: 'behavior deve ser "recurring" ou "once"' });
    }

    const { data, error } = await supabase
      .from('income_types')
      .insert({ user_id: user.userId, label, behavior, deletable: true })
      .select()
      .single();

    if (error) return sendError(res, error);
    return res.status(201).json(data);
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
