const { createAuthClient } = require('../../lib/supabase-auth');
const { appOrigin } = require('../../lib/http');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Informe um e-mail válido.' });
  }

  const redirectTo = new URL('/reset-password', appOrigin()).href;
  const { error } = await createAuthClient().auth.resetPasswordForEmail(email, { redirectTo });

  if (error) {
    console.warn('Solicitação de recuperação de senha:', error.code || error.name);
    if (error.status >= 500 || error.name === 'AuthRetryableFetchError') {
      return res.status(503).json({ error: 'Não foi possível solicitar o link agora. Tente novamente em instantes.' });
    }
  }

  // A resposta pública é a mesma para endereços cadastrados e desconhecidos.
  return res.status(202).json({ success: true });
};
