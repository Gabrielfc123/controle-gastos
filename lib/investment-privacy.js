function investmentSourceSlot(data, report, kind) {
  if (!report) return -1;
  if (kind === 'cost' || data.section === 'positions') {
    const key = kind === 'cost' ? data.positionKey : data.sourceKey;
    return report.positions.findIndex(position => position.key === key);
  }
  const slot = Number(data.sourceKey);
  return Number.isInteger(slot) && slot >= 0 && slot < report.income.length ? slot : -1;
}

function sealReport(privacy, row) {
  return {
    sealed: privacy.seal(row.user_id, 'investment_reports', row.id, 'data', row.data),
    positionCount: row.data.positions.length,
    incomeCount: row.data.income.length,
  };
}

function sealRecord(privacy, row, sourceSlot) {
  const { kind, data } = row;
  const result = { sealed: privacy.seal(row.user_id, 'investment_records', row.id, kind, data) };
  if (kind === 'income') result.status = data.status;
  if (kind === 'cost' || kind === 'reconciliation') {
    if (!Number.isInteger(sourceSlot) || sourceSlot < 0) throw new Error('Vínculo inválido para a cifra financeira');
    result.reportId = data.reportId;
    if (kind === 'cost') result.positionKey = String(sourceSlot);
    else Object.assign(result, { manualRecordId: data.manualRecordId, section: data.section, sourceKey: String(sourceSlot) });
  }
  return result;
}

function openInvestment(privacy, table, row) {
  if (!row.data || !Object.hasOwn(row.data, 'sealed')) return row.data;
  if (!privacy) throw new Error('Chave da cifra financeira indisponível');
  return privacy.open(row.user_id, table, row.id, table === 'investment_reports' ? 'data' : row.kind, row.data.sealed);
}

module.exports = { investmentSourceSlot, sealReport, sealRecord, openInvestment };
