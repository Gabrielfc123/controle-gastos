const { requestAllowed } = require('../lib/http');

const collectionRoutes = {
  categories: [require('./categories'), require('./categories/[id]')],
  'income-types': [require('./income-types'), require('./income-types/[id]')],
  expenses: [require('./expenses'), require('./expenses/[id]')],
  incomes: [require('./incomes'), require('./incomes/[id]')],
  'expense-exceptions': [require('./expense-exceptions'), require('./expense-exceptions/[id]')],
  'expense-overrides': [require('./expense-overrides'), require('./expense-overrides/[id]')],
  'income-exceptions': [require('./income-exceptions'), require('./income-exceptions/[id]')],
  'income-overrides': [require('./income-overrides'), require('./income-overrides/[id]')],
};

const authRoutes = {
  login: require('./auth/login'),
  register: require('./auth/register'),
  session: require('./auth/session'),
  logout: require('./auth/logout'),
  'forgot-password': require('./auth/forgot-password'),
  'reset-password': require('./auth/reset-password'),
};

async function routeApi(path, req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    if (!requestAllowed(req)) return res.status(403).json({ error: 'Origem não permitida' });

    const segments = typeof path === 'string' ? path.split('/').filter(Boolean) : [];
    const [collection, id] = segments;
    let handler;
    if (collection === 'auth' && segments.length === 2 && Object.hasOwn(authRoutes, id)) {
      handler = authRoutes[id];
    } else if (segments.length <= 2 && Object.hasOwn(collectionRoutes, collection)) {
      handler = collectionRoutes[collection][id ? 1 : 0];
      if (id) req.query = { ...req.query, id };
    }
    if (!handler) return res.status(404).json({ error: 'Rota não encontrada' });
    if (req.method === 'OPTIONS') return res.status(204).end();
    return await handler(req, res);
  } catch (error) {
    console.error('Falha na API:', error.code || error.name);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

module.exports = { routeApi };
