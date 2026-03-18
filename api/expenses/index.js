const supabase = require('../../lib/supabase');
const { requireAuth } = require('../../lib/auth');
const { setCors } = require('../../lib/cors');
const {
  requireFields, requirePositiveNumber, requireValidMonth, requireValidYear, sendError,
} = require('../../lib/validate');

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
      .from('expenses')
      .select('*')
      .eq('user_id', user.userId)
      .order('created_at', { ascending: true });

    if (req.query.year) {
      const year = parseInt(req.query.year, 10);
      // Retorna gastos do ano OU todos os gastos fixos (projetados em todos os meses)
      query = supabase
        .from('expenses')
        .select('*')
        .eq('user_id', user.userId)
        .or(`year.eq.${year},is_fixed.eq.true`)
        .order('created_at', { ascending: true });
    }

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json(data);
  }

  if (req.method === 'POST') {
    try {
      const body = req.body || {};
      requireFields(body, ['name', 'amount', 'category', 'month', 'year']);

      const amount = requirePositiveNumber(body.amount, 'amount');
      const month  = requireValidMonth(body.month);
      const year   = requireValidYear(body.year);

      const installments = body.installments ? parseInt(body.installments, 10) : 1;
      if (!Number.isInteger(installments) || installments < 1 || installments > 360) {
        return res.status(400).json({ error: 'installments deve ser um inteiro entre 1 e 360' });
      }

      const day = body.day != null ? parseInt(body.day, 10) : null;
      if (day !== null && (day < 1 || day > 31)) {
        return res.status(400).json({ error: 'day deve ser entre 1 e 31' });
      }

      const { data, error } = await supabase
        .from('expenses')
        .insert({
          user_id:      user.userId,
          name:         String(body.name).trim(),
          amount,
          category:     String(body.category),
          is_fixed:     body.is_fixed  ?? false,
          is_credit:    body.is_credit ?? false,
          installments,
          day,
          month,
          year,
          obs:          body.obs ? String(body.obs) : '',
        })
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
