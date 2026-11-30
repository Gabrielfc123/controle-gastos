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

  // GET — listar categorias
  if (req.method === 'GET') {
    const { data, error } = await listRows(() => supabase
      .from('categories')
      .select('*')
      .eq('user_id', user.userId)
      .order('created_at', { ascending: true }));

    if (error) return sendError(res, error);
    return res.status(200).json(data);
  }

  // POST — criar categoria
  if (req.method === 'POST') {
    const { color } = req.body || {};
    let name;
    try { name = requireText(req.body?.name, 'name', 100); }
    catch (error) { return sendError(res, error); }
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) {
      return res.status(400).json({ error: 'Informe uma cor no formato #RRGGBB' });
    }

    const { data, error } = await supabase
      .from('categories')
      .insert({ user_id: user.userId, name, color })
      .select()
      .single();

    if (error) return sendError(res, error);
    return res.status(201).json(data);
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
