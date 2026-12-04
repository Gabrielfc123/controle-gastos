function invalid(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function requireFields(body, fields) {
  const missing = fields.filter(field => body[field] == null || body[field] === '');
  if (missing.length) throw invalid(`Campos obrigatórios: ${missing.join(', ')}`);
}

function requireText(value, name, maxLength, allowEmpty = false) {
  const trimmed = typeof value === 'string' ? value.trim() : null;
  if (trimmed === null || (!allowEmpty && !trimmed) || trimmed.length > maxLength) {
    throw invalid(`${name} deve ser um texto válido de até ${maxLength} caracteres`);
  }
  return trimmed;
}

function requirePositiveNumber(value, name) {
  if (!['string', 'number'].includes(typeof value) || !/^\d+(?:\.\d{1,2})?$/.test(String(value))) {
    throw invalid(`${name} deve ser um valor positivo com até duas casas decimais`);
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > 9999999999.99) {
    throw invalid(`${name} deve ser um valor positivo menor que R$ 10 bilhões`);
  }
  return number;
}

function requireInteger(value, name, min, max) {
  if (!['string', 'number'].includes(typeof value) || !/^\d+$/.test(String(value))) {
    throw invalid(`${name} deve ser um inteiro entre ${min} e ${max}`);
  }
  const number = Number(value);
  if (number < min || number > max) throw invalid(`${name} deve ser um inteiro entre ${min} e ${max}`);
  return number;
}

const requireValidMonth = value => requireInteger(value, 'month', 0, 11);
const requireValidYear = value => requireInteger(value, 'year', 2000, 2100);

function requireBoolean(value, name) {
  if (typeof value !== 'boolean') throw invalid(`${name} deve ser verdadeiro ou falso`);
  return value;
}

function requireUuid(value, name) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw invalid(`${name} inválido`);
  }
  return value;
}

async function checkOwnership(supabase, table, id, userId) {
  const { data, error } = await supabase.from(table).select('*')
    .eq('id', requireUuid(id, 'id')).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!data) throw Object.assign(new Error('Registro não encontrado'), { status: 404 });
  return data;
}

function sendError(res, error) {
  if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: error.message });
  if (error.code === '23503' || error.code === '23505') {
    return res.status(409).json({ error: 'O registro está em uso ou os dados já existem' });
  }
  if (error.code === '23514' || error.code === '22P02') return res.status(400).json({ error: 'Dados inválidos' });
  if (error.code === 'PGRST116') return res.status(404).json({ error: 'Registro não encontrado' });
  console.error('Falha ao acessar dados:', error.code || error.name);
  return res.status(500).json({ error: 'Não foi possível concluir a operação' });
}

module.exports = {
  invalid, requireFields, requireText, requirePositiveNumber, requireInteger, requireValidMonth,
  requireValidYear, requireBoolean, requireUuid, checkOwnership, sendError,
};
