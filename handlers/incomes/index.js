const { createHash } = require('node:crypto');
const { requireAuth, sendAuthError } = require('../../lib/auth');
const {
  requireFields, requireText, requireUuid, checkOwnership, requirePositiveNumber, requireValidMonth, requireValidYear, sendError,
} = require('../../lib/validate');
const { incomeColumns, listIncomes } = require('../../lib/list');

module.exports = async function handler(req, res) {
  let user;
  try {
    user = await requireAuth(req);
  } catch (error) {
    return sendAuthError(res, error);
  }
  const { supabase } = user;

  if (req.method === 'GET') {
    try {
      const { data, error } = await listIncomes(user, req.query?.year);
      if (error) return sendError(res, error);
      return res.status(200).json(data);
    } catch (error) {
      return sendError(res, error);
    }
  }

  if (req.method === 'POST') {
    try {
      const body = req.body || {};
      requireFields(body, ['name', 'amount', 'type_id', 'month', 'year']);

      const record = {
        name: requireText(body.name, 'name', 150),
        amount: requirePositiveNumber(body.amount, 'amount'),
        type_id: requireUuid(body.type_id, 'type_id').toLowerCase(),
        month: requireValidMonth(body.month),
        year: requireValidYear(body.year),
      };
      const requestKey = body.request_key === undefined ? null : requireUuid(body.request_key, 'Chave da solicitação').toLowerCase();
      const fingerprint = requestKey && createHash('sha256').update(JSON.stringify(record)).digest('hex');
      await checkOwnership(supabase, 'income_types', record.type_id, user.userId);

      const { data, error } = await supabase.from('incomes').insert({
        ...record,
        user_id: user.userId,
        ...(requestKey && { request_key: requestKey, request_fingerprint: fingerprint }),
      }).select(incomeColumns).single();
      if (error) {
        if (error.code !== '23505' || !requestKey) return sendError(res, error);
        const { data: replay, error: replayError } = await supabase.from('incomes')
          .select(`${incomeColumns},request_fingerprint`).eq('user_id', user.userId).eq('request_key', requestKey).maybeSingle();
        if (replayError || !replay) return sendError(res, replayError || error);
        const { request_fingerprint: original, ...income } = replay;
        if (original !== fingerprint) {
          return res.status(409).json({ error: 'Esta solicitação já registrou uma receita com dados diferentes.' });
        }
        return res.status(200).json(income);
      }
      return res.status(201).json(data);
    } catch (err) {
      return sendError(res, err);
    }
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
