const { routeApi } = require('../handlers/router');

module.exports = (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const route = path === '/api/router' ? req.query?._route : path.startsWith('/api/') ? path.slice(5) : null;
  return routeApi(route, req, res);
};
