const { createAuthClient } = require('./supabase-auth');
const { appOrigin } = require('./http');

const sessionCookie = 'controle_gastos_session';
const jwtPattern = /^[\w-]+\.[\w-]+\.[\w-]+$/;

function readToken(req) {
  const header = req.headers.authorization;
  if (header) return /^Bearer ([\w.-]+)$/i.exec(header)?.[1];
  return req.headers.cookie?.split(';').map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(`${sessionCookie}=`))?.slice(sessionCookie.length + 1);
}

function setSession(res, session) {
  const secure = appOrigin().startsWith('https:') ? '; Secure' : '';
  const maxAge = session ? Math.max(0, session.expires_at - Math.floor(Date.now() / 1000)) : 0;
  res.setHeader('Set-Cookie', `${sessionCookie}=${session?.access_token || ''}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`);
}

async function requireAuth(req) {
  const token = readToken(req);
  if (!token || !jwtPattern.test(token)) throw Object.assign(new Error('Não autorizado'), { status: 401 });

  const client = createAuthClient();
  const { data, error } = await client.auth.getUser(token);
  if (error?.status >= 500 || error?.name === 'AuthRetryableFetchError') {
    throw Object.assign(new Error('Serviço de autenticação indisponível'), { status: 503 });
  }
  if (error || !data.user?.id) throw Object.assign(new Error('Não autorizado'), { status: 401 });
  return { userId: data.user.id, email: data.user.email, supabase: createAuthClient(token) };
}

function sendAuthError(res, error) {
  if (error.status === 401 || error.status === 503) return res.status(error.status).json({ error: error.message });
  throw error;
}

module.exports = { requireAuth, sendAuthError, readToken, setSession };
