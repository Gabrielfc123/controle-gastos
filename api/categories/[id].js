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

  const { id } = req.query;

  if (req.method === 'DELETE') {
    const { data: category, error: fetchError } = await supabase
      .from('categories')
      .select('id, user_id')
      .eq('id', id)
      .single();

    if (fetchError || !category) return res.status(404).json({ error: 'Categoria não encontrada' });
    if (category.user_id !== user.userId) return res.status(403).json({ error: 'Proibido' });

    const { error } = await supabase.from('categories').delete().eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ success: true });
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
