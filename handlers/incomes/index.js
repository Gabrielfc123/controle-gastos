const { requireAuth, sendAuthError } = require('../../lib/auth');
const {
  requireFields, requireText, requireUuid, checkOwnership, requirePositiveNumber, requireValidMonth, requireValidYear, sendError,
} = require('../../lib/validate');
const { listRows } = require('../../lib/list');

module.exports = async function handler(req, res) {
  let user;
  try {
    user = await requireAuth(req);
  } catch (error) {
    return sendAuthError(res, error);
  }
  const { supabase } = user;

  if (req.method === 'GET') {
    // Retorna todas as receitas — o frontend projeta as recorrentes nos meses corretos
    const { data, error } = await listRows(() => supabase
      .from('incomes')
      .select('*')
      .eq('user_id', user.userId)
      .order('created_at', { ascending: true }));

    if (error) return sendError(res, error);
    return res.status(200).json(data);
  }

  if (req.method === 'POST') {
    try {
      const body = req.body || {};
      requireFields(body, ['name', 'amount', 'type_id', 'month', 'year']);

      const amount = requirePositiveNumber(body.amount, 'amount');
      const month  = requireValidMonth(body.month);
      const year   = requireValidYear(body.year);
      const typeId = requireUuid(body.type_id, 'type_id');
      await checkOwnership(supabase, 'income_types', typeId, user.userId);

      const { data, error } = await supabase
        .from('incomes')
        .insert({
          user_id: user.userId,
          name:    requireText(body.name, 'name', 150),
          amount,
          type_id: typeId,
          month,
          year,
        })
        .select()
        .single();

      if (error) return sendError(res, error);
      return res.status(201).json(data);
    } catch (err) {
      return sendError(res, err);
    }
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
