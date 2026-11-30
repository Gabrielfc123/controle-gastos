const { requireAuth, sendAuthError } = require('../../lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método não permitido' });
  try {
    const { userId, email } = await requireAuth(req);
    return res.status(200).json({ user: { id: userId, email } });
  } catch (error) {
    return sendAuthError(res, error);
  }
};
