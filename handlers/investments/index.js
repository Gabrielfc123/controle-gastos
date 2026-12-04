const { requireAuth, sendAuthError } = require('../../lib/auth');
const { invalid, requireInteger, requireUuid, sendError } = require('../../lib/validate');
const { decodeInvestmentPdf, reportFingerprint, validateInvestmentRecord } = require('../../lib/investments');
const { parsePdfIsolated } = require('../../lib/investment-pdf-isolated');

async function listInvestments({supabase, userId}, page) {
  const reportSize = 12;
  const recordSize = 150;
  const [reports, records] = await Promise.all([
    supabase.from('investment_reports').select('id, data').eq('user_id', userId)
      .order('id').range(page * reportSize, (page + 1) * reportSize),
    supabase.from('investment_records').select('id, kind, data').eq('user_id', userId)
      .order('id').range(page * recordSize, (page + 1) * recordSize),
  ]);
  if (reports.error || records.error) throw reports.error || records.error;
  return {
    reports: reports.data.slice(0, reportSize).map(row => ({...row.data, id:row.id})),
    records: records.data.slice(0, recordSize),
    hasMore: reports.data.length > reportSize || records.data.length > recordSize,
  };
}

async function importReport({supabase, userId}, body) {
  const report = await parsePdfIsolated(decodeInvestmentPdf(body.pdf));
  if (Buffer.byteLength(JSON.stringify(report)) > 140_000) {
    throw Object.assign(new Error('O relatório tem registros demais para esta importação.'), {status:422});
  }
  const fingerprint = reportFingerprint(report);
  const findExisting = () => supabase.from('investment_reports').select('fingerprint').eq('user_id', userId)
    .eq('period', report.period).maybeSingle();

  let existing = await findExisting();
  if (existing.error) throw existing.error;
  if (!existing.data && body.action === 'import') {
    // Unique ownership + period makes the complete report a single atomic operation.
    const {error} = await supabase.from('investment_reports').insert({period:report.period, fingerprint, data:report});
    if (!error) return {report, alreadyImported:false};
    if (error.code !== '23505') throw error;
    existing = await findExisting();
    if (existing.error || !existing.data) throw existing.error || error;
  }
  if (existing.data && existing.data.fingerprint !== fingerprint) {
    throw Object.assign(new Error('Já existe outro relatório desse mês. Confira o relatório salvo antes de importar uma versão diferente.'), {status:409});
  }
  return {report, alreadyImported:Boolean(existing.data)};
}

async function saveRecord({supabase, userId}, body) {
  const {kind} = body;
  const data = validateInvestmentRecord(kind, body.data);
  const reportId = data.reportId ?? null;
  if (kind === 'reconciliation' && body.id != null) throw invalid('Desfaça o vínculo antes de escolher outro registro.');
  if (kind === 'cost') {
    const {data:owner, error} = await supabase.from('investment_reports').select('data').eq('user_id', userId)
      .eq('id', reportId).maybeSingle();
    if (error) throw error;
    if (!owner?.data?.positions?.some(item => item.key === data.positionKey)) {
      throw Object.assign(new Error('Posição do relatório não encontrada.'), {status:404});
    }
  }
  const table = supabase.from('investment_records');
  let mutation;
  if (body.id != null) {
    mutation = table.update({data}).eq('id', requireUuid(body.id, 'Identificador'))
      .eq('user_id', userId).eq('kind', kind);
    if (reportId) mutation = mutation.eq('report_id', reportId).eq('data->>positionKey', data.positionKey);
  } else {
    mutation = table.insert({kind, data, report_id:reportId});
  }
  const result = await mutation.select('id, kind, data').maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) throw Object.assign(new Error('Registro não encontrado.'), {status:404});
  return result.data;
}

module.exports = async function handler(req, res) {
  let user;
  try { user = await requireAuth(req); }
  catch (error) { return sendAuthError(res, error); }

  try {
    if (req.method === 'GET') {
      const page = requireInteger(req.query?.page ?? 0, 'Página', 0, 10000);
      return res.status(200).json(await listInvestments(user, page));
    }
    if (req.method === 'POST') {
      const body = req.body || {};
      if (body.action === 'preview' || body.action === 'import') return res.status(200).json(await importReport(user, body));
      if (body.action === 'save') return res.status(body.id ? 200 : 201).json(await saveRecord(user, body));
      throw invalid('Ação de investimentos inválida.');
    }
    return res.status(405).json({error:'Método não permitido.'});
  } catch (error) {
    return sendError(res, error);
  }
};
