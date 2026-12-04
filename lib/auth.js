const { createAuthClient } = require('./supabase-auth');
const { appOrigin } = require('./http');
const { financialPrivacy } = require('./financial-encryption');

const sessionCookie = 'controle_gastos_session';
const refreshCookie = 'controle_gastos_refresh';
const rememberSeconds = 90 * 24 * 60 * 60;
const jwtPattern = /^[\w-]+\.[\w-]+\.[\w-]+$/;

function readCookie(req, name) {
  const prefix = `${name}=`;
  return req.headers.cookie?.split(';').map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(prefix))?.slice(prefix.length);
}

function readToken(req) {
  const header = req.headers.authorization;
  if (header) return /^Bearer ([\w.-]+)$/i.exec(header)?.[1];
  return readCookie(req, sessionCookie);
}

function readRefreshToken(req) {
  const token = readCookie(req, refreshCookie);
  return /^[A-Za-z0-9._~-]{1,512}$/.test(token ?? '') ? token : undefined;
}

function setSession(res, session, { remember = false } = {}) {
  const secure = appOrigin().startsWith('https:') ? '; Secure' : '';
  const refresh = remember ? session?.refresh_token : undefined;
  const accessAge = session ? (refresh ? Math.max(0, session.expires_at - Math.floor(Date.now() / 1000)) : null) : 0;
  const cookie = (name, value, path, age) =>
    `${name}=${value || ''}; Path=${path}; HttpOnly; SameSite=Lax${age === null ? '' : `; Max-Age=${age}`}${secure}`;
  res.setHeader('Set-Cookie', [
    cookie(sessionCookie, session?.access_token, '/api', accessAge),
    cookie(refreshCookie, refresh, '/api/auth', refresh ? rememberSeconds : 0),
  ]);
}

function authFailure(status, message) {
  return Object.assign(new Error(message), { status });
}

function isAuthUnavailable(error) {
  return error?.status >= 500 || error?.name === 'AuthRetryableFetchError';
}

function checkExpectedUser(req, userId) {
  const expectedUser = req.headers['x-expected-user'];
  if (expectedUser && expectedUser !== userId) throw authFailure(409, 'A conta ativa mudou.');
}

async function renewSession(req) {
  const refreshToken = readRefreshToken(req);
  if (!refreshToken) throw authFailure(401, 'Não autorizado');
  const { data, error } = await createAuthClient().auth.refreshSession({ refresh_token: refreshToken });
  if (isAuthUnavailable(error)) throw authFailure(503, 'Serviço de autenticação indisponível');
  if (error || !data?.user?.id || !data.session?.access_token || !data.session.refresh_token) {
    throw authFailure(401, 'Não autorizado');
  }
  checkExpectedUser(req, data.user.id);
  return { session: data.session, user: { id: data.user.id, email: data.user.email } };
}

async function requireAuth(req) {
  const token = readToken(req);
  if (!token || !jwtPattern.test(token)) throw authFailure(401, 'Não autorizado');

  const client = createAuthClient();
  const { data, error } = await client.auth.getUser(token);
  if (isAuthUnavailable(error)) throw authFailure(503, 'Serviço de autenticação indisponível');
  if (error || !data.user?.id) throw authFailure(401, 'Não autorizado');
  checkExpectedUser(req, data.user.id);
  return { userId: data.user.id, email: data.user.email, supabase: createAuthClient(token), get privacy() { return financialPrivacy(); } };
}

function sendAuthError(res, error) {
  if (error.status === 409) return res.status(409).json({ error: error.message, code: 'session_changed' });
  if (error.status === 401 || error.status === 503) return res.status(error.status).json({ error: error.message });
  throw error;
}

module.exports = { requireAuth, sendAuthError, readToken, readRefreshToken, setSession, renewSession };
