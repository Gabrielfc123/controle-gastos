const { createHash } = require('node:crypto');
const { invalid, requireText, requireInteger, requireUuid } = require('./validate');

const maxPdfBytes = 1024 * 1024;
const maxBase64Length = Math.ceil(maxPdfBytes / 3) * 4;
const MAX_CENTS = 999_999_999_999;
const MAX_REPORT_QUANTITY = 99_999_999_999;
const MAX_REPORT_NAME = 220;
const validInvestmentYear = value => /^(20\d\d|2100)$/.test(value);
const assetKinds = new Set(['Ações', 'FIIs', 'Renda fixa', 'Exterior', 'Cripto', 'Moedas', 'Fundos', 'Outros', 'ETFs', 'BDRs']);
const currencies = new Set(Intl.supportedValuesOf('currency'));

function investmentDate(value, field) {
  if (typeof value !== 'string' || !/^(20\d\d|2100)-\d\d-\d\d$/.test(value)) throw invalid(`${field} inválida.`);
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value) throw invalid(`${field} inválida.`);
  return value;
}

function decimal(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 10_000_000_000 || Number(value.toFixed(8)) !== value) {
    throw invalid(`${field} deve ser um número positivo com até oito casas decimais.`);
  }
  return value;
}

const cents = (value, field, min = 0) => requireInteger(value, field, min, MAX_CENTS);

function validateInvestmentRecord(kind, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid('Informe os dados do registro.');
  if (kind === 'cost') return {
    reportId: requireUuid(data.reportId, 'Relatório').toLowerCase(),
    positionKey: requireText(data.positionKey, 'Posição', 160),
    valueCents: cents(data.valueCents, 'Custo'),
  };
  if (kind === 'reconciliation') {
    if (!['positions', 'income'].includes(data.section)) throw invalid('Informe a seção do relatório.');
    const sourceKey = requireText(data.sourceKey, 'Registro do relatório', 160);
    if (data.section === 'income' && !/^(0|[1-9][0-9]{0,5})$/.test(sourceKey)) {
      throw invalid('Provento do relatório inválido.');
    }
    return {
      reportId: requireUuid(data.reportId, 'Relatório').toLowerCase(),
      manualRecordId: requireUuid(data.manualRecordId, 'Registro manual').toLowerCase(),
      section: data.section,
      sourceKey,
    };
  }
  if (kind !== 'income' && kind !== 'position') throw invalid('Tipo de registro inválido.');

  const record = {
    symbol: requireText(data.symbol, 'Ativo', 130),
    date: investmentDate(data.date, 'Data de referência'),
    valueCents: cents(data.valueCents, 'Valor', kind === 'income' ? 1 : 0),
  };
  if (kind === 'income') {
    if (data.status !== 'expected' && data.status !== 'received') throw invalid('Situação do provento inválida.');
    return { ...record, type: requireText(data.type, 'Tipo de provento', 70), status: data.status };
  }
  if (!assetKinds.has(data.kind)) throw invalid('Classe do ativo inválida.');
  record.kind = data.kind;
  record.institution = requireText(data.institution, 'Instituição ou carteira', 120);
  record.quantity = decimal(data.quantity, 'Quantidade');
  if (data.costCents != null) record.costCents = cents(data.costCents, 'Custo');
  if (data.maturity) record.maturity = investmentDate(data.maturity, 'Data de vencimento');

  if (data.currency != null && data.currency !== 'BRL') {
    if (!currencies.has(data.currency)) throw invalid('Moeda inválida.');
    record.currency = data.currency;
    record.nativeValue = decimal(data.nativeValue, 'Valor na moeda original');
    record.fxDate = investmentDate(data.fxDate, 'Data do câmbio');
    if (record.fxDate > record.date || record.valueCents === 0) throw invalid('Confira o valor em reais e a data do câmbio.');
  }
  return record;
}

function reportFingerprint(report) {
  const hash = createHash('sha256').update(report.period);
  for (const section of ['positions', 'income', 'trades']) {
    const rows = report[section].map(row => {
      const entries = Object.entries(row).filter(([key]) => key !== 'key').sort(([a], [b]) => a.localeCompare(b, 'en'));
      return JSON.stringify(entries);
    }).sort();
    hash.update(JSON.stringify([section, rows]));
  }
  return hash.digest('hex');
}

function decodeInvestmentPdf(encoded) {
  if (typeof encoded !== 'string' || !encoded) throw invalid('Selecione o PDF do Relatório Mensal Consolidado da B3.');
  const oversized = () => Object.assign(new Error('O PDF deve ter até 1 MB.'), {status:413});
  if (encoded.length > maxBase64Length) throw oversized();
  if (encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw invalid('Conteúdo do arquivo inválido.');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.byteLength > maxPdfBytes) throw oversized();
  if (bytes.toString('base64') !== encoded) throw invalid('Conteúdo do arquivo inválido.');
  return bytes;
}

module.exports = {
  MAX_CENTS, MAX_REPORT_QUANTITY, MAX_REPORT_NAME, validInvestmentYear,
  maxBase64Length, validateInvestmentRecord, reportFingerprint, decodeInvestmentPdf,
};
