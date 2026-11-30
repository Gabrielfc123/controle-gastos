const { createClient } = require('@supabase/supabase-js');

function publicApiKey() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || (!process.env.VERCEL && process.env.SUPABASE_SERVICE_KEY);
  if (!key) throw new Error('SUPABASE_PUBLISHABLE_KEY não configurada');
  return key;
}

function createAuthClient(token) {
  return createClient(process.env.SUPABASE_URL, publicApiKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(token ? { accessToken: async () => token } : {}),
  });
}

module.exports = { createAuthClient, publicApiKey };
