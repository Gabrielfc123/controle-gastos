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
    // Retorna todas as receitas — o frontend projeta as recorrentes nos meses corretos
    const { data, error } = await supabase
      .from('incomes')
      .select('*')
      .eq('user_id', user.userId)
      .order('created_at', { ascending: true });

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json(data);
  }

  if (req.method === 'POST') {
    try {
      const body = req.body || {};
      requireFields(body, ['name', 'amount', 'type_id', 'month', 'year']);

      const amount = requirePositiveNumber(body.amount, 'amount');
      const month  = requireValidMonth(body.month);
      const year   = requireValidYear(body.year);

      const { data, error } = await supabase
        .from('incomes')
        .insert({
          user_id: user.userId,
          name:    String(body.name).trim(),
          amount,
          type_id: String(body.type_id),
          month,
          year,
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
