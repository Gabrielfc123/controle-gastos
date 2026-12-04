const { listYearRows } = require('../../lib/list');
const { openFinancialRow } = require('../../lib/financial-encryption');
const { requireAuth, sendAuthError } = require('../../lib/auth');
const { requireFields, requirePositiveNumber, requireText, requireUuid, requireValidMonth, requireValidYear, sendError } = require('../../lib/validate');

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
      const { data, error } = await listYearRows(supabase, 'income_overrides', user.userId, req.query.year, '*', user.privacy);
      if (error) return sendError(res, error);
      return res.status(200).json(data);
    } catch (error) {
      return sendError(res, error);
    }
  }

  if (req.method === 'POST') {
    try {
      const body = req.body || {};
      requireFields(body, ['income_id', 'month', 'year']);
      const month = requireValidMonth(body.month);
      const year  = requireValidYear(body.year);
      const parentId = requireUuid(body.income_id, 'income_id');

      const { data: income } = await supabase
        .from('incomes').select('id, user_id').eq('id', parentId).eq('user_id', user.userId).single();
      if (!income || income.user_id !== user.userId) {
        return res.status(404).json({ error: 'Receita não encontrada' });
      }

      const record = {
        user_id:   user.userId,
        income_id: body.income_id,
        month,
        year,
        name: body.name == null ? null : requireText(body.name, 'name', 150),
        amount: body.amount == null ? null : requirePositiveNumber(body.amount, 'amount'),
      };

      const { privacy } = user;
      const stored = privacy ? privacy.sealFields('income_overrides', record) : record;
      const { data, error } = await supabase
        .from('income_overrides')
        .upsert(stored, { onConflict: 'income_id,month,year' })
        .select()
        .single();

      if (error) return sendError(res, error);
      return res.status(201).json(openFinancialRow(privacy, 'income_overrides', data, user.userId));
    } catch (err) {
      return sendError(res, err);
    }
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
