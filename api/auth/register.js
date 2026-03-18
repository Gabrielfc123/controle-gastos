const jwt = require('jsonwebtoken');
const supabase = require('../../lib/supabase');
const { setCors } = require('../../lib/cors');

const DEFAULT_CATEGORIES = [
  { name: 'Alimentação',         color: '#f97316' },
  { name: 'Moradia',             color: '#8b5cf6' },
  { name: 'Transporte',          color: '#3b82f6' },
  { name: 'Saúde',               color: '#10b981' },
  { name: 'Lazer / Assinaturas', color: '#ec4899' },
  { name: 'Educação',            color: '#f59e0b' },
  { name: 'Casa',                color: '#14b8a6' },
  { name: 'Outros',              color: '#6b7280' },
];

const DEFAULT_INCOME_TYPES = [
  { label: 'Salário / Fixo',   behavior: 'recurring', deletable: false },
  { label: 'Investimento',     behavior: 'recurring', deletable: false },
  { label: 'Extra / Eventual', behavior: 'once',      deletable: false },
];

module.exports = async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  const { email, password } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({ error: 'E-mail e senha são obrigatórios' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'A senha deve ter pelo menos 6 caracteres' });
  }

  // Criar usuário no Supabase Auth
  const { data: authData, error: authError } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });

  if (authError) {
    if (authError.message.includes('already registered') || authError.code === 'email_exists') {
      return res.status(409).json({ error: 'E-mail já cadastrado' });
    }
    return res.status(400).json({ error: authError.message });
  }

  const userId = authData.user.id;

  // Inserir categorias padrão
  const categoriesPayload = DEFAULT_CATEGORIES.map(c => ({ ...c, user_id: userId }));
  await supabase.from('categories').insert(categoriesPayload);

  // Inserir tipos de receita padrão
  const incomeTypesPayload = DEFAULT_INCOME_TYPES.map(t => ({ ...t, user_id: userId }));
  await supabase.from('income_types').insert(incomeTypesPayload);

  // Gerar JWT
  const token = jwt.sign(
    { userId, email },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );

  return res.status(201).json({
    token,
    user: { id: userId, email },
  });
};
