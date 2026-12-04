const { requestAllowed } = require('../lib/http');
const { authRetryAfter } = require('../lib/auth-rate-limit');
const { deleteInvestment } = require('./investments/delete');
const expenseCards = require('./expense-cards');
const { randomUUID } = require('node:crypto');

const collectionRoutes = {
  categories: [require('./categories'), require('./categories/[id]')],
  'income-types': [require('./income-types'), require('./income-types/[id]')],
  expenses: [require('./expenses'), require('./expenses/[id]')],
  'expense-cards': [expenseCards, expenseCards],
  'expense-payments': [require('./expense-payments')],
  incomes: [require('./incomes'), require('./incomes/[id]')],
  'expense-exceptions': [require('./expense-exceptions'), require('./expense-exceptions/[id]')],
  'expense-overrides': [require('./expense-overrides'), require('./expense-overrides/[id]')],
  'income-exceptions': [require('./income-exceptions'), require('./income-exceptions/[id]')],
  'income-overrides': [require('./income-overrides'), require('./income-overrides/[id]')],
  cashflow: [require('./cashflow')],
  investments: [require('./investments'), deleteInvestment('investment_records')],
  'investments-report': [null, deleteInvestment('investment_reports')],
};

const authRoutes = {
  login: require('./auth/login'),
  register: require('./auth/register'),
  session: require('./auth/session'),
  refresh: require('./auth/refresh'),
  logout: require('./auth/logout'),
  'forgot-password': require('./auth/forgot-password'),
  'reset-password': require('./auth/reset-password'),
};

function observeResponse(res, requestId, method, started, route) {
  let status = 200;
  function finish() {
    const durationMs = Math.round(performance.now() - started);
    res.setHeader('Server-Timing', `app;dur=${durationMs}`);
    if (status >= 500 || status === 429 || (route === 'investments' && method === 'POST' && status === 422) || durationMs >= 1000) {
      console.info(JSON.stringify({ event:'api_request', requestId, route, method, status, durationMs }));
    }
  }
  return {
    setHeader: (name, value) => res.setHeader(name, value),
    status(code) {
      status = code;
      res.status(code);
      return this;
    },
    json(value) { finish(); return res.json(value); },
    end() { finish(); return res.end(); },
  };
}

async function routeApi(path, req, response) {
  const started = performance.now();
  const requestId = randomUUID();
  const segments = typeof path === 'string' ? path.split('/').filter(Boolean) : [];
  const [collection, id] = segments;
  const auth = collection === 'auth' && segments.length === 2 && Object.hasOwn(authRoutes, id);
  const route = auth ? `auth/${id}` : Object.hasOwn(collectionRoutes, collection) ? collection : 'other';
  const res = observeResponse(response, requestId, req.method, started, route);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Request-ID', requestId);
  try {
    if (!requestAllowed(req)) return res.status(403).json({ error: 'Origem não permitida' });

    let handler;
    if (auth) {
      const retryAfter = authRetryAfter(id, req);
      if (retryAfter) {
        res.setHeader('Retry-After', String(retryAfter));
        return res.status(429).json({ error: 'Muitas tentativas. Aguarde e tente novamente.' });
      }
      handler = authRoutes[id];
    } else if (segments.length <= 2 && Object.hasOwn(collectionRoutes, collection)) {
      handler = collectionRoutes[collection][id ? 1 : 0];
      if (id) req.query = { ...req.query, id };
    }
    if (!handler) return res.status(404).json({ error: 'Rota não encontrada' });
    if (req.method === 'OPTIONS') return res.status(204).end();
    return await handler(req, res);
  } catch (error) {
    console.error('Falha na API:', requestId, error.code || error.name);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

module.exports = { routeApi };
