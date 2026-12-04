const { invalid, requireText, requireUuid, sendError } = require('../../lib/validate');
const { listCategories } = require('../../lib/list');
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
    const { data, error } = await listCategories(user);

    if (error) return sendError(res, error);
    return res.status(200).json(data);
  }

  if (req.method === 'PUT') {
    let ids;
    try {
      if (!Array.isArray(req.body?.ids) || req.body.ids.length > 10000) throw invalid('Informe a lista de categorias.');
      ids = req.body.ids.map(id => requireUuid(id, 'Categoria').toLowerCase());
      if (new Set(ids).size !== ids.length) throw invalid('A lista contém categorias repetidas.');
    } catch (error) { return sendError(res, error); }

    const { error } = await supabase.rpc('reorder_categories', { category_ids: ids });
    if (error?.code === '22023') {
      return res.status(409).json({ error: 'A lista de categorias mudou. Confira a ordem atual e tente novamente.' });
    }
    if (error) return sendError(res, error);
    return res.status(200).json({ success: true });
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
