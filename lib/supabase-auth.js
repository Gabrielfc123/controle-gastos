const { createClient } = require('@supabase/supabase-js');

function publicApiKey() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!key) throw new Error('SUPABASE_PUBLISHABLE_KEY não configurada');
  return key;
}

function upstreamFetch(input, init = {}) {
  const timeout = AbortSignal.timeout(12_000);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(input, { ...init, signal });
}

function createAuthClient(token) {
  return createClient(process.env.SUPABASE_URL, publicApiKey(), {
    global: { fetch:upstreamFetch },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(token ? { accessToken: async () => token } : {}),
  });
}

module.exports = { createAuthClient, publicApiKey };
