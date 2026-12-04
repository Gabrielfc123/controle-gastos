const { createAuthClient, publicApiKey } = require('../../lib/supabase-auth');

const invalidLink = 'Link inválido ou expirado. Solicite um novo link.';

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(req.headers.authorization || '')?.[1];
  if (!token) return res.status(401).json({ error: invalidLink });

  const { password } = req.body || {};
  if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({ error: 'Use uma senha de pelo menos 8 caracteres e até 72 bytes.' });
  }

  let response;
  try {
    response = await fetch(new URL('/auth/v1/user', process.env.SUPABASE_URL), {
      method: 'PUT',
      headers: {
        apikey: publicApiKey(),
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    console.warn('Falha na conexão ao redefinir senha:', error.name);
    return res.status(503).json({ error: 'Não foi possível alterar a senha agora. Tente novamente.' });
  }

  if (response.ok) {
    await response.body?.cancel().catch(() => {});
    const { error } = await createAuthClient().auth.admin.signOut(token, 'local');
    if (error) console.warn('Falha ao encerrar sessão de recuperação:', error.code || error.name);
    return res.status(200).json({ success: true });
  }

  const { code } = await response.json().catch(() => ({}));
  if (code === 'same_password') return res.status(400).json({ error: 'Escolha uma senha diferente da atual.' });
  if (code === 'weak_password') return res.status(400).json({ error: 'Escolha uma senha mais forte.' });
  if (response.status === 401 || response.status === 403 || code === 'bad_jwt' || code === 'session_not_found') {
    return res.status(401).json({ error: invalidLink });
  }

  console.warn('Falha ao redefinir senha:', code || response.status);
  return res.status(503).json({ error: 'Não foi possível alterar a senha agora. Tente novamente.' });
};
