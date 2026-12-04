const { createAuthClient } = require('../../lib/supabase-auth');
const { appOrigin } = require('../../lib/http');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const { emailConfirm, password, passwordConfirm } = req.body || {};
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Informe um e-mail válido.' });
  }
  if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72) {
    return res.status(400).json({ error: 'Use uma senha de pelo menos 8 caracteres e até 72 bytes.' });
  }
  if (typeof emailConfirm !== 'string' || emailConfirm.trim().toLowerCase() !== email.toLowerCase()) {
    return res.status(400).json({ error: 'Os e-mails são diferentes. Confira os dois campos.' });
  }
  if (typeof passwordConfirm !== 'string' || passwordConfirm !== password) {
    return res.status(400).json({ error: 'As senhas são diferentes. Confira os dois campos.' });
  }

  const { error } = await createAuthClient().auth.signUp({
    email, password, options: { emailRedirectTo: new URL('/confirm-email', appOrigin()).href },
  });
  if (error && !['user_already_exists', 'email_exists'].includes(error.code)) {
    if (error.status === 429) return res.status(429).json({ error: 'Muitas tentativas. Aguarde e tente novamente.' });
    if (error.code === 'weak_password') return res.status(400).json({ error: 'Escolha uma senha mais forte.' });
    console.warn('Falha no cadastro:', error.code || error.name);
    return res.status(503).json({ error: 'O cadastro está indisponível no momento.' });
  }
  return res.status(202).json({ success: true });
};
