const { setSession } = require('../../lib/auth');
const { createAuthClient } = require('../../lib/supabase-auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  const { email, password, remember } = req.body || {};
  if (typeof email !== 'string' || !email.trim() || email.length > 254 ||
      typeof password !== 'string' || !password || Buffer.byteLength(password) > 4096) {
    return res.status(400).json({ error: 'Informe um e-mail e uma senha válidos.' });
  }

  const { data, error } = await createAuthClient().auth.signInWithPassword({ email: email.trim(), password });
  if (error?.status >= 500 || error?.name === 'AuthRetryableFetchError') {
    return res.status(503).json({ error: 'O serviço de login está indisponível. Tente novamente em instantes.' });
  }
  if (error?.code === 'email_not_confirmed') return res.status(403).json({ error: 'Confirme seu e-mail antes de entrar.' });
  if (error?.status === 429) return res.status(429).json({ error: 'Muitas tentativas. Aguarde e tente novamente.' });
  if (error || !data.user || !data.session) return res.status(401).json({ error: 'E-mail ou senha incorretos' });

  setSession(res, data.session, { remember: remember === true });
  const browserRequest = req.headers.origin || req.headers['sec-fetch-site'];
  return res.status(200).json({
    ...(!browserRequest && { token: data.session.access_token }),
    user: { id: data.user.id, email: data.user.email },
  });
};
