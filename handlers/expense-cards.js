const { randomUUID } = require('node:crypto');
const { requireAuth, sendAuthError } = require('../lib/auth');
const { listRows } = require('../lib/list');
const { requireText, requireUuid, sendError } = require('../lib/validate');
const { cardNameIndex, financialColumns, openFinancialRow } = require('../lib/financial-encryption');

async function validateLegacyName(supabase, userId, name, id) {
  const { data, error } = await listRows(() => supabase.from('expense_cards').select('id,name')
    .eq('user_id', userId).is('name_sealed', null));
  if (error) throw error;
  const normalized = name.trim().toLowerCase();
  if (data.some(card => card.id !== id && card.name?.trim().toLowerCase() === normalized)) {
    throw Object.assign(new Error(), { code: '23505' });
  }
}

module.exports = async function expenseCards(req, res) {
  let user;
  try { user = await requireAuth(req); }
  catch (error) { return sendAuthError(res, error); }
  const { supabase, userId } = user;
  try {
    const id = req.query.id ? requireUuid(req.query.id, 'Cartão') : null;
    const body = req.body || {};
    const { privacy } = user;
    const columns = financialColumns(privacy, 'expense_cards', 'id,name,archived_at');
    const read = row => openFinancialRow(privacy, 'expense_cards', row, userId);
    if (!id && req.method === 'GET') {
      const { data, error } = await listRows(() => {
        const query = supabase.rpc(privacy ? 'list_sealed_expense_cards' : 'list_expense_cards', {}, { get: true });
        return privacy ? query : query.order('name');
      });
      if (error) return sendError(res, error);
      const cards = data.map(read);
      if (privacy) cards.sort((first, second) => first.name.localeCompare(second.name, 'pt-BR'));
      return res.status(200).json(cards);
    }
    if (!id && req.method === 'POST') {
      const name = requireText(body.name, 'Nome do cartão', 40);
      const record = { user_id: userId, name };
      if (privacy) {
        await validateLegacyName(supabase, userId, name);
        Object.assign(record, privacy.sealFields('expense_cards', {
          ...record, id: randomUUID(), name_index: cardNameIndex(privacy, userId, name),
        }));
      }
      const { data, error } = await supabase.from('expense_cards')
        .insert(record).select(columns).single();
      return error ? sendError(res, error) : res.status(201).json(read(data));
    }
    if (id && req.method === 'PUT') {
      let changes;
      if (body.action === 'archive') changes = { archived_at: new Date().toISOString() };
      else if (body.action === 'restore') changes = { archived_at: null };
      else if (body.action === 'rename') changes = { name: requireText(body.name, 'Nome do cartão', 40) };
      else return res.status(400).json({ error: 'Ação de cartão inválida' });
      if (privacy && changes.name) {
        await validateLegacyName(supabase, userId, changes.name, id.toLowerCase());
        changes = privacy.sealFields('expense_cards', {
          ...changes, name_index: cardNameIndex(privacy, userId, changes.name),
        }, { id, user_id: userId });
      }
      const { data, error } = await supabase.from('expense_cards').update(changes)
        .eq('id', id).eq('user_id', userId).select(columns).single();
      return error ? sendError(res, error) : res.status(200).json(read(data));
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
