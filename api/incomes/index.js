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

  // GET — listar receitas
  if (req.method === 'GET') {
    let query = supabase
      .from('incomes')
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

  // POST — criar receita
  if (req.method === 'POST') {
    const { name, amount, type_id, month, year } = req.body || {};

    if (!name || amount == null || !type_id || month == null || !year) {
      return res.status(400).json({ error: 'Campos obrigatórios: name, amount, type_id, month, year' });
    }

    const { data, error } = await supabase
      .from('incomes')
      .insert({ user_id: user.userId, name, amount, type_id, month, year })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json(data);
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
