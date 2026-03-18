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
    const { data: incomeType, error: fetchError } = await supabase
      .from('income_types')
      .select('id, user_id, deletable')
      .eq('id', id)
      .single();

    if (fetchError || !incomeType) return res.status(404).json({ error: 'Tipo de receita não encontrado' });
    if (incomeType.user_id !== user.userId) return res.status(403).json({ error: 'Proibido' });
    if (!incomeType.deletable) return res.status(400).json({ error: 'Este tipo de receita não pode ser excluído' });

    const { error } = await supabase.from('income_types').delete().eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ success: true });
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
