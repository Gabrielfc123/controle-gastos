const { listYearRows } = require('../../lib/list');
const { requireAuth, sendAuthError } = require('../../lib/auth');
const { requireFields, requireUuid, requireValidMonth, requireValidYear, sendError } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  let user;
  try {
    user = await requireAuth(req);
  } catch (error) {
    return sendAuthError(res, error);
  }
  const { supabase } = user;

  if (req.method === 'GET') {
    try {
      const { data, error } = await listYearRows(supabase, 'expense_exceptions', user.userId, req.query.year);
      if (error) return sendError(res, error);
      return res.status(200).json(data);
    } catch (error) {
      return sendError(res, error);
    }
  }

  if (req.method === 'POST') {
    try {
      const body = req.body || {};
      requireFields(body, ['expense_id', 'month', 'year']);
      const month = requireValidMonth(body.month);
      const year  = requireValidYear(body.year);
      const parentId = requireUuid(body.expense_id, 'expense_id');

      const { data: expense } = await supabase
        .from('expenses').select('id, user_id').eq('id', parentId).eq('user_id', user.userId).single();
      if (!expense || expense.user_id !== user.userId) {
        return res.status(404).json({ error: 'Gasto não encontrado' });
      }

      const { data, error } = await supabase
        .from('expense_exceptions')
        .insert({ user_id: user.userId, expense_id: body.expense_id, month, year })
        .select()
        .single();

      if (error) {
        if (error.code === '23505') return res.status(409).json({ error: 'Exceção já existe para este mês' });
        return sendError(res, error);
      }
      return res.status(201).json(data);
    } catch (err) {
      return sendError(res, err);
    }
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
