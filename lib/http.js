function appOrigin() {
  const vercelHost = process.env.VERCEL_ENV === 'production'
    ? process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL
    : process.env.VERCEL_URL;
  return new URL(process.env.APP_URL || (vercelHost ? `https://${vercelHost}` : 'http://localhost:3000')).origin;
}

function requestAllowed(req) {
  const { origin, 'sec-fetch-site': site } = req.headers;
  if (site === 'cross-site') return false;
  if (!origin || req.method === 'GET' || req.method === 'HEAD') return true;
  const app = appOrigin();
  return origin === app || (app === 'http://localhost:3000' && origin === 'http://127.0.0.1:3000');
}

const frontendHeaders = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

module.exports = { appOrigin, requestAllowed, frontendHeaders };
