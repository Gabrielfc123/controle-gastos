const { readRefreshToken, renewSession, requireAuth, sendAuthError, setSession } = require('../../lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  if (req.headers.authorization || !readRefreshToken(req)) return res.status(401).json({ error: 'Não autorizado' });

  try {
    try {
      const { userId, email } = await requireAuth(req);
      return res.status(200).json({ user: { id: userId, email } });
    } catch (error) {
      if (error.status !== 401) throw error;
    }
    const { session, user } = await renewSession(req);
    setSession(res, session, { remember: true });
    return res.status(200).json({ user });
  } catch (error) {
    if (error.status === 401) setSession(res, null);
    return sendAuthError(res, error);
  }
};
