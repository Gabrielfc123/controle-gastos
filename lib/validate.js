const supabase = require('./supabase');

function requireFields(body, fields) {
  const missing = fields.filter(f => body[f] == null || body[f] === '');
  if (missing.length) {
    const err = new Error(`Campos obrigatórios: ${missing.join(', ')}`);
    err.status = 400;
    throw err;
  }
}

function requirePositiveNumber(value, name) {
  const n = parseFloat(value);
  if (isNaN(n) || n <= 0) {
    const err = new Error(`${name} deve ser um número positivo`);
    err.status = 400;
    throw err;
  }
  return n;
}

function requireValidMonth(month) {
  const m = parseInt(month, 10);
  if (isNaN(m) || m < 0 || m > 11) {
    const err = new Error('month deve ser um inteiro entre 0 e 11');
    err.status = 400;
    throw err;
  }
  return m;
}

function requireValidYear(year) {
  const y = parseInt(year, 10);
  if (isNaN(y) || y < 2000 || y > 2100) {
    const err = new Error('year deve ser um inteiro entre 2000 e 2100');
    err.status = 400;
    throw err;
  }
  return y;
}

async function checkOwnership(table, id, userId) {
  const { data, error } = await supabase
    .from(table)
    .select('id, user_id')
    .eq('id', id)
    .single();
  if (error || !data) {
    const err = new Error('Registro não encontrado');
    err.status = 404;
    throw err;
  }
  if (data.user_id !== userId) {
    const err = new Error('Proibido');
    err.status = 403;
    throw err;
  }
  return data;
}

function sendError(res, err) {
  return res.status(err.status || 500).json({ error: err.message });
}

module.exports = {
  requireFields,
  requirePositiveNumber,
  requireValidMonth,
  requireValidYear,
  checkOwnership,
  sendError,
};
