const { readToken, setSession } = require('../../lib/auth');
const { createAuthClient } = require('../../lib/supabase-auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  setSession(res, null);
  const token = readToken(req);
  if (token) {
    const { error } = await createAuthClient().auth.admin.signOut(token, 'local');
    if (error && error.status >= 500) console.warn('Falha ao encerrar sessão:', error.code || error.name);
  }
  return res.status(204).end();
};
