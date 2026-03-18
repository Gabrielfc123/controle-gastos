const supabase = require('../../lib/supabase');
const { requireAuth } = require('../../lib/auth');
const { setCors } = require('../../lib/cors');

module.exports = async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  let user;
  try {
    user = requireAuth(req);
  } catch {
    return res.status(401).json({ error: 'Não autorizado' });
  }

  // GET — listar gastos
  if (req.method === 'GET') {
    let query = supabase
      .from('expenses')
      .select('*')
      .eq('user_id', user.userId)
      .order('created_at', { ascending: true });

    if (req.query.year) {
      query = query.eq('year', parseInt(req.query.year, 10));
    }

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json(data);
  }

  // POST — criar gasto
  if (req.method === 'POST') {
    const {
      name, amount, category, is_fixed, is_credit,
      installments, day, month, year, obs,
    } = req.body || {};

    if (!name || amount == null || !category || month == null || !year) {
      return res.status(400).json({ error: 'Campos obrigatórios: name, amount, category, month, year' });
    }

    const { data, error } = await supabase
      .from('expenses')
      .insert({
        user_id: user.userId,
        name,
        amount,
        category,
        is_fixed: is_fixed ?? false,
        is_credit: is_credit ?? false,
        installments: installments ?? 1,
        day: day ?? null,
        month,
        year,
        obs: obs ?? '',
      })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json(data);
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
