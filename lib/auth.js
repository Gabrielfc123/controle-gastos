const jwt = require('jsonwebtoken');

function requireAuth(req) {
  const header = req.headers.authorization || '';
  const token = header.replace('Bearer ', '');
  if (!token) throw new Error('Não autorizado');
  const payload = jwt.verify(token, process.env.JWT_SECRET);
  return payload; // { userId, email }
}

module.exports = { requireAuth };
