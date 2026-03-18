const supabase = require('../../lib/supabase');
const { requireAuth } = require('../../lib/auth');
const { setCors } = require('../../lib/cors');
const { requireFields, requireValidMonth, requireValidYear, sendError } = require('../../lib/validate');

module.exports = async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  let user;
  try {
    user = requireAuth(req);
  } catch {
    return res.status(401).json({ error: 'Não autorizado' });
  }

  if (req.method === 'GET') {
    let query = supabase
      .from('income_overrides')
      .select('*')
      .eq('user_id', user.userId);

    if (req.query.year) {
      query = query.eq('year', parseInt(req.query.year, 10));
    }

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json(data);
  }

  if (req.method === 'POST') {
    try {
      const body = req.body || {};
      requireFields(body, ['income_id', 'month', 'year']);
      const month = requireValidMonth(body.month);
      const year  = requireValidYear(body.year);

      const { data: income } = await supabase
        .from('incomes').select('id, user_id').eq('id', body.income_id).single();
      if (!income || income.user_id !== user.userId) {
        return res.status(404).json({ error: 'Receita não encontrada' });
      }

      const record = {
        user_id:   user.userId,
        income_id: body.income_id,
        month,
        year,
        name:   body.name   != null ? String(body.name).trim() : null,
        amount: body.amount != null ? parseFloat(body.amount)  : null,
      };

      const { data, error } = await supabase
        .from('income_overrides')
        .upsert(record, { onConflict: 'income_id,month,year' })
        .select()
        .single();

      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json(data);
    } catch (err) {
      return sendError(res, err);
    }
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
