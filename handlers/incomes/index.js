const { createHash, randomUUID } = require('node:crypto');
const { requireAuth, sendAuthError } = require('../../lib/auth');
const {
  requireFields, requireText, requireUuid, checkOwnership, requirePositiveNumber, requireValidMonth, requireValidYear, sendError,
} = require('../../lib/validate');
const { incomeColumns, listIncomes } = require('../../lib/list');
const { financialColumns, openFinancialRow } = require('../../lib/financial-encryption');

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
      const { userId, privacy } = user;
      const keyedFingerprint = privacy && fingerprint ? privacy.blind(userId, 'income-request', fingerprint) : null;
      await checkOwnership(supabase, 'income_types', record.type_id, userId);

      const insert = {
        ...record,
        user_id: userId,
        ...(requestKey && { request_key: requestKey, request_fingerprint: keyedFingerprint ?? fingerprint }),
        ...(keyedFingerprint && { request_fingerprint_keyed: true }),
      };
      const stored = privacy ? privacy.sealFields('incomes', { ...insert, id: randomUUID() }) : insert;
      const columns = financialColumns(privacy, 'incomes', incomeColumns);
      const { data, error } = await supabase.from('incomes').insert(stored).select(columns).single();
      if (error) {
        if (error.code !== '23505' || !requestKey) return sendError(res, error);
        const replayColumns = `${columns},request_fingerprint${privacy ? ',request_fingerprint_keyed' : ''}`;
        const { data: replay, error: replayError } = await supabase.from('incomes')
          .select(replayColumns).eq('user_id', userId).eq('request_key', requestKey).maybeSingle();
        if (replayError || !replay) return sendError(res, replayError || error);
        const { request_fingerprint: original, request_fingerprint_keyed: keyed, ...income } = replay;
        if (original !== (keyed ? keyedFingerprint : fingerprint)) {
          return res.status(409).json({ error: 'Esta solicitação já registrou uma receita com dados diferentes.' });
        }
        return res.status(200).json(openFinancialRow(privacy, 'incomes', income, userId));
      }
      return res.status(201).json(openFinancialRow(privacy, 'incomes', data, userId));
    } catch (err) {
      return sendError(res, err);
    }
  }

  return res.status(405).json({ error: 'Método não permitido' });
};
