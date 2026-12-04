'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { createFinancialPrivacy, cardNameIndex } = require('../lib/financial-encryption');
const { sealReport, sealRecord, openInvestment } = require('../lib/investment-privacy');

const expenseFields = ['name','amount','category','obs','payment_description'];
const incomeFields = ['name','amount'];

const tables = {
  expenses: {fields:expenseFields, required:['name','amount','category']},
  incomes: {fields:incomeFields, required:incomeFields, extra:['request_fingerprint','request_fingerprint_keyed']},
  expense_overrides: {fields:expenseFields, extra:['expense_id','year','month']},
  income_overrides: {fields:incomeFields, extra:['income_id','year','month']},
  expense_cards: {fields:['name'], required:['name'], extra:['name_index']},
  expense_payment_changes: {fields:['payment_description'], key:['expense_id','year','month']},
  investment_reports: {extra:['data','fingerprint']},
  investment_records: {extra:['data','kind','source_slot']},
};

function migrationError(code, table) {
  return Object.assign(new Error(code), { code, table });
}

function legacyPredicate(table) {
  const { fields } = tables[table];
  if (!fields) return "not (data ? 'sealed')";
  const visible = fields.map(field => `${field} is not null`);
  if (table === 'incomes') visible.push('(request_fingerprint is not null and not request_fingerprint_keyed)');
  return visible.join(' or ');
}

function keyColumns(table) {
  return tables[table].key ?? ['id'];
}

function selectedColumns(table) {
  const { fields = [], extra = [] } = tables[table];
  return [...keyColumns(table), 'user_id', 'financial_revision', ...extra,
    ...fields.flatMap(field => [field, `${field}_sealed`])].join(', ');
}

async function countPending(client) {
  const queries = Object.keys(tables).map(table =>
    `select '${table}' as table_name, count(*)::int as pending from public.${table} where ${legacyPredicate(table)}`);
  const { rows } = await client.query(queries.join(' union all '));
  return Object.fromEntries(rows.map(row => [row.table_name, row.pending]));
}

async function* batches(client, table, batchSize, predicate = 'true') {
  const key = keyColumns(table);
  const keyList = key.join(', ');
  let after = [];
  for (;;) {
    const parameters = after.map((_, index) => `$${index + 1}`).join(', ');
    const cursor = after.length ? `and (${keyList}) > (${parameters})` : '';
    const { rows } = await client.query(`select ${selectedColumns(table)} from public.${table}
      where (${predicate}) ${cursor} order by ${keyList} limit $${after.length + 1}`, [...after, batchSize]);
    yield rows;
    if (rows.length < batchSize) return;
    after = key.map(column => rows.at(-1)[column]);
  }
}

function asAmount(input, table) {
  const amount = Number(input);
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(String(input)) || !Number.isFinite(amount)) {
    throw migrationError('FINANCIAL_INVALID_LEGACY_AMOUNT', table);
  }
  return amount;
}

function protectRow(privacy, table, row) {
  const { fields } = tables[table];
  if (!fields) {
    const isReport = table === 'investment_reports';
    const data = isReport ? sealReport(privacy, row) : sealRecord(privacy, row, row.source_slot);
    const extra = isReport ? {fingerprint:privacy.blind(row.user_id, 'investment-report', row.fingerprint)} : {};
    if (!isDeepStrictEqual(openInvestment(privacy, table, {...row,data}), row.data)) {
      throw migrationError('FINANCIAL_ROUND_TRIP_FAILED', table);
    }
    return {...extra,data};
  }

  const visible = Object.fromEntries(fields.filter(field => row[field] !== null)
    .map(field => [field, field === 'amount' ? asAmount(row[field], table) : row[field]]));
  const patch = privacy.sealFields(table, visible, row);
  const opened = privacy.openFields(table, {...row,...patch});
  if (Object.entries(visible).some(([field,value]) => !isDeepStrictEqual(opened[field], value))) {
    throw migrationError('FINANCIAL_ROUND_TRIP_FAILED', table);
  }
  if (table === 'incomes' && row.request_fingerprint && !row.request_fingerprint_keyed) {
    patch.request_fingerprint = privacy.blind(row.user_id, 'income-request', row.request_fingerprint);
    patch.request_fingerprint_keyed = true;
  }
  if (table === 'expense_cards' && Object.hasOwn(visible, 'name')) {
    patch.name_index = cardNameIndex(privacy, row.user_id, row.name);
  }
  return patch;
}

async function updateUnchanged(client, table, row, patch) {
  const entries = Object.entries(patch);
  if (!entries.length) throw migrationError('FINANCIAL_BACKFILL_EMPTY_PATCH', table);
  const settings = entries.map(([column], index) => `${column} = $${index + 1}`).join(', ');
  const keys = [...keyColumns(table), 'user_id', 'financial_revision'];
  const filters = keys.map((column, index) => `${column} = $${entries.length + index + 1}`).join(' and ');
  const { rows } = await client.query(`update public.${table} set ${settings} where ${filters} returning 1 as updated`,
    [...entries.map(([, value]) => value), ...keys.map(column => row[column])]);
  return rows.length;
}

function verifyInvestment(privacy, table, row) {
  const { data, kind, source_slot:slot } = row;
  const opened = openInvestment(privacy, table, row);
  let valid = typeof data.sealed === 'string';
  if (table === 'investment_reports') {
    valid &&= data.positionCount === opened.positions?.length && data.incomeCount === opened.income?.length;
  } else if (kind === 'cost') {
    valid &&= data.reportId === opened.reportId && data.positionKey === String(slot);
  } else if (kind === 'reconciliation') {
    valid &&= data.reportId === opened.reportId && data.manualRecordId === opened.manualRecordId
      && data.section === opened.section && data.sourceKey === String(slot);
  } else if (kind === 'income') {
    valid &&= data.status === opened.status;
  }
  if (!valid) throw migrationError('FINANCIAL_INVESTMENT_METADATA_MISMATCH', table);
}

async function scanStorage(client, privacy, batchSize, allowPending) {
  const result = {};
  let ciphertexts = 0;
  for (const [table, { fields, required = [] }] of Object.entries(tables)) {
    result[table] = 0;
    for await (const rows of batches(client, table, batchSize)) {
      for (const row of rows) {
        if (fields) {
          const opened = privacy.openFields(table, row);
          ciphertexts += fields.filter(field => row[`${field}_sealed`] != null).length;
          if (!allowPending && required.some(field => row[`${field}_sealed`] == null)) {
            throw migrationError('FINANCIAL_MISSING_REQUIRED_CIPHERTEXT', table);
          }
          if (table === 'expense_cards' && row.name_sealed && row.name_index !== cardNameIndex(privacy, row.user_id, opened.name)) {
            throw migrationError('FINANCIAL_CARD_INDEX_MISMATCH', table);
          }
        } else if (Object.hasOwn(row.data, 'sealed')) {
          verifyInvestment(privacy, table, row);
          ciphertexts += 1;
        }
        result[table] += 1;
      }
    }
  }
  return { counts:result, ciphertexts };
}

async function backfill(client, privacy, {batchSize = 100, passes = 5, requireCiphertext = false} = {}) {
  const { ciphertexts } = await scanStorage(client, privacy, batchSize, true);
  if (requireCiphertext && ciphertexts === 0) throw migrationError('FINANCIAL_BACKFILL_CANARY_MISSING');
  const migrated = Object.fromEntries(Object.keys(tables).map(table => [table, 0]));
  for (let pass = 0; pass < passes; pass++) {
    for (const table of Object.keys(tables)) {
      for await (const rows of batches(client, table, batchSize, legacyPredicate(table))) {
        for (const row of rows) migrated[table] += await updateUnchanged(client, table, row, protectRow(privacy, table, row));
      }
    }
    if (Object.values(await countPending(client)).every(count => count === 0)) return migrated;
  }
  throw migrationError('FINANCIAL_BACKFILL_RETRY');
}

async function verify(client, privacy) {
  const pending = await countPending(client);
  const remaining = Object.keys(pending).find(table => pending[table] !== 0);
  if (remaining) throw migrationError('FINANCIAL_BACKFILL_PENDING', remaining);
  return (await scanStorage(client, privacy, 100, false)).counts;
}

async function finalize(client, privacy) {
  await verify(client, privacy);
  const guard = readFileSync(join(__dirname, '../supabase/operations/require-financial-encryption.sql'), 'utf8');
  await client.query(guard);
  for (const table of Object.keys(tables)) {
    await client.query(`alter table public.${table} validate constraint ${table}_require_financial_encryption`);
  }
  return verify(client, privacy);
}

function migrationConnection(env) {
  const url = new URL(env.FINANCIAL_MIGRATION_DATABASE_URL);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hash || !url.username || !url.password) {
    throw migrationError('FINANCIAL_DATABASE_URL_INVALID');
  }
  if (loopback) {
    if (env.FINANCIAL_MIGRATION_ALLOW_LOOPBACK !== '1') throw migrationError('FINANCIAL_LOOPBACK_NOT_ENABLED');
  } else {
    const ref = env.FINANCIAL_MIGRATION_PROJECT_REF;
    const pooler = url.hostname.endsWith('.pooler.supabase.com') && decodeURIComponent(url.username) === `postgres.${ref}`;
    if (!/^[a-z0-9]{20}$/.test(ref ?? '') || (url.hostname !== `db.${ref}.supabase.co` && !pooler)) {
      throw migrationError('FINANCIAL_DATABASE_PROJECT_MISMATCH');
    }
    if (url.port && url.port !== '5432') throw migrationError('FINANCIAL_DATABASE_SESSION_PORT_REQUIRED');
  }
  for (const [name,value] of url.searchParams) {
    if (name !== 'sslmode' || !['require','verify-full'].includes(value)) {
      throw migrationError('FINANCIAL_DATABASE_URL_OPTIONS_INVALID');
    }
  }
  url.search = '';
  const ca = env.FINANCIAL_MIGRATION_CA_FILE;
  return {
    connectionString:url.href,
    ssl:loopback ? false : {rejectUnauthorized:true, ...(ca && {ca:readFileSync(ca,'utf8')})},
    connectionTimeoutMillis:10000,
    statement_timeout:30000,
    lock_timeout:2500,
    query_timeout:35000,
    application_name:'controle_gastos_financial_encryption',
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && !['--check','--apply','--verify','--finalize'].includes(args[0]))) {
    throw migrationError('FINANCIAL_BACKFILL_INVALID_ARGUMENTS');
  }
  const operation = args[0] ?? '--check';
  const { Client } = require('pg');
  const config = migrationConnection(process.env);
  const privacy = operation === '--check' ? null : createFinancialPrivacy(process.env.FINANCIAL_DATA_KEY_V1);
  const client = new Client(config);
  client.on('error', () => { process.exitCode = 1; });
  try {
    await client.connect();
    const { rows:[role] } = await client.query(`select rolsuper or rolbypassrls as allowed
      from pg_catalog.pg_roles where rolname = current_user`);
    if (!role?.allowed) throw migrationError('FINANCIAL_DATABASE_ROLE_REQUIRES_SYSTEM_ACCESS');
    let result;
    if (operation === '--check') result = await countPending(client);
    if (operation === '--apply') result = await backfill(client, privacy, {requireCiphertext:config.ssl !== false});
    if (operation === '--verify') result = await verify(client, privacy);
    if (operation === '--finalize') result = await finalize(client, privacy);
    console.log(JSON.stringify({operation, rows:result}));
  } finally {
    await client.end();
  }
}

if (require.main === module) main().catch(error => {
  const code = /^[A-Z][A-Z_]{4,60}$|^[A-Z0-9]{5}$/.test(error.code ?? '') ? error.code : 'FINANCIAL_BACKFILL_FAILED';
  const table = Object.hasOwn(tables, error.table) ? ` (${error.table})` : '';
  console.error(`Migração financeira interrompida. ${code}${table}.`);
  process.exitCode = 1;
});

module.exports = {backfill, countPending, finalize, migrationConnection, verify};
