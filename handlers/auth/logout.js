const { readToken, readRefreshToken, renewSession, setSession } = require('../../lib/auth');
const { createAuthClient } = require('../../lib/supabase-auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  setSession(res, null);
  try {
    const token = readToken(req);
    const refresh = readRefreshToken(req);
    if (!token && !refresh) return res.status(204).end();
    const auth = createAuthClient().auth;
    let error;
    if (token) ({ error } = await auth.admin.signOut(token, 'local'));
    if (refresh && (!token || error?.status === 401 || error?.status === 403)) {
      const { session } = await renewSession(req);
      ({ error } = await auth.admin.signOut(session.access_token, 'local'));
    }
    if (error?.status >= 500) console.warn('Falha ao encerrar sessão:', error.code || error.name);
  } catch (error) {
    if (error.status !== 401) console.warn('Falha ao encerrar sessão:', error.code || error.name);
  }
  return res.status(204).end();
};
