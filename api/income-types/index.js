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

  // GET — listar tipos de receita
  if (req.method === 'GET') {
    const { data, error } = await supabase
      .from('income_types')
      .select('*')
      .eq('user_id', user.userId)
      .order('created_at', { ascending: true });

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json(data);
  }

  // POST — criar tipo de receita
  if (req.method === 'POST') {
    const { label, behavior } = req.body || {};

    if (!label || !behavior) {
      return res.status(400).json({ error: 'Campos obrigatórios: label, behavior' });
    }
    if (!['recurring', 'once'].includes(behavior)) {
      return res.status(400).json({ error: 'behavior deve ser "recurring" ou "once"' });
    }

    const { data, error } = await supabase
      .from('income_types')
      .insert({ user_id: user.userId, label, behavior, deletable: true })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json(data);
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
