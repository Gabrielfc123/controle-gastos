const { requireAuth, sendAuthError } = require('../lib/auth');
const { listRows } = require('../lib/list');
const { requireText, requireUuid, sendError } = require('../lib/validate');

module.exports = async function expenseCards(req, res) {
  let user;
  try { user = await requireAuth(req); }
  catch (error) { return sendAuthError(res, error); }
  const { supabase, userId } = user;
  const columns = 'id,name,archived_at';

  try {
    const id = req.query.id ? requireUuid(req.query.id, 'Cartão') : null;
    const body = req.body || {};
    if (!id && req.method === 'GET') {
      const { data, error } = await listRows(() => supabase.rpc('list_expense_cards', {}, { get: true }).order('name'));
      return error ? sendError(res, error) : res.status(200).json(data);
    }
    if (!id && req.method === 'POST') {
      const { data, error } = await supabase.from('expense_cards')
        .insert({ user_id: userId, name: requireText(body.name, 'Nome do cartão', 40) }).select(columns).single();
      return error ? sendError(res, error) : res.status(201).json(data);
    }
    if (id && req.method === 'PUT') {
      let changes;
      if (body.action === 'archive') changes = { archived_at: new Date().toISOString() };
      else if (body.action === 'restore') changes = { archived_at: null };
      else if (body.action === 'rename') changes = { name: requireText(body.name, 'Nome do cartão', 40) };
      else return res.status(400).json({ error: 'Ação de cartão inválida' });
      const { data, error } = await supabase.from('expense_cards').update(changes)
        .eq('id', id).eq('user_id', userId).select(columns).single();
      return error ? sendError(res, error) : res.status(200).json(data);
    }
    if (id && req.method === 'DELETE') {
      const { data, error } = await supabase.from('expense_cards').delete().eq('id', id).eq('user_id', userId).select('id');
      if (error) return sendError(res, error);
      if (!data?.length) return res.status(404).json({ error: 'Cartão não encontrado' });
      return res.status(200).json({ success: true });
    }
  } catch (error) {
    return sendError(res, error);
  }
  return res.status(405).json({ error: 'Método não permitido' });
};
