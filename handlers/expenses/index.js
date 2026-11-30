const { requireAuth, sendAuthError } = require('../../lib/auth');
const { requireFields, requireValidYear, sendError } = require('../../lib/validate');
const { expenseChanges } = require('../../lib/expenses');
const { listRows } = require('../../lib/list');

module.exports = async function handler(req, res) {
  let user;
  try { user = await requireAuth(req); }
  catch (error) { return sendAuthError(res, error); }
  const { supabase, userId } = user;

  try {
    if (req.method === 'GET') {
      const year = req.query.year === undefined ? null : requireValidYear(req.query.year);
      const { data, error } = await listRows(() => {
        const query = supabase.from('expenses').select('*').eq('user_id', userId).order('created_at');
        if (year === null) return query;
        return query.or(`year.eq.${year},and(is_fixed.eq.true,year.lt.${year}),and(installments.gt.1,year.gte.${year - 30},year.lt.${year})`);
      });
      if (error) return sendError(res, error);
      return res.status(200).json(data);
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      requireFields(body, ['name', 'amount', 'category', 'month', 'year']);
      const { data, error } = await supabase.from('expenses')
        .insert({ ...expenseChanges(body), user_id: userId }).select().single();
      if (error) return sendError(res, error);
      return res.status(201).json(data);
    }
  } catch (error) {
    return sendError(res, error);
  }
  return res.status(405).json({ error: 'Método não permitido' });
};
