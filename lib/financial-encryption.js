const { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } = require('node:crypto');

const protectedFields = Object.freeze({
  expenses: ['name', 'amount', 'category', 'obs', 'payment_description'],
  incomes: ['name', 'amount'],
  expense_overrides: ['name', 'amount', 'category', 'obs', 'payment_description'],
  income_overrides: ['name', 'amount'],
  expense_payment_changes: ['payment_description'],
  expense_cards: ['name'],
});
const envelope = /^v1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]+)$/;
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

function accountId(value) {
  if (typeof value !== 'string' || !uuid.test(value)) throw new Error('Identificador inválido para a cifra financeira');
  return value.toLowerCase();
}

function rowIdentity(table, row) {
  if (table === 'expense_overrides' || table === 'expense_payment_changes' || table === 'income_overrides') {
    const parent = accountId(table === 'income_overrides' ? row.income_id : row.expense_id);
    if (!Number.isInteger(row.year) || !Number.isInteger(row.month)) throw new Error('Período inválido para a cifra financeira');
    return JSON.stringify([parent, row.year, row.month]);
  }
  return accountId(row.id);
}

function stripFields(row) {
  return Object.fromEntries(Object.entries(row).filter(([field]) => !field.endsWith('_sealed')
    && field !== 'financial_revision' && field !== 'name_index' && field !== 'request_fingerprint_keyed'));
}

function createFinancialPrivacy(config) {
  if (typeof config !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(config)) throw new Error('FINANCIAL_DATA_KEY_V1 inválida');
  const master = Buffer.from(config, 'base64');
  if (master.toString('base64') !== config) throw new Error('FINANCIAL_DATA_KEY_V1 inválida');
  const deriveKey = (owner, purpose) => hkdfSync('sha256', master, accountId(owner), `controle-gastos/finance/v1/${purpose}`, 32);
  const associatedData = (owner, table, id, field) => Buffer.from(JSON.stringify([1, accountId(owner), table, id, field]));

  function seal(owner, table, id, field, value) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', deriveKey(owner, 'encryption'), nonce);
    cipher.setAAD(associatedData(owner, table, id, field));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return `v1.${nonce.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ciphertext.toString('base64url')}`;
  }

  function open(owner, table, id, field, sealed) {
    try {
      const match = typeof sealed === 'string' && sealed.length <= 240_000 && envelope.exec(sealed);
      if (!match) throw new Error();
      const [nonce, tag, ciphertext] = match.slice(1).map(encoded => {
        const decoded = Buffer.from(encoded, 'base64url');
        if (decoded.toString('base64url') !== encoded) throw new Error();
        return decoded;
      });
      const decipher = createDecipheriv('aes-256-gcm', deriveKey(owner, 'encryption'), nonce);
      decipher.setAAD(associatedData(owner, table, id, field));
      decipher.setAuthTag(tag);
      return JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8'));
    } catch {
      throw new Error('Não foi possível autenticar a cifra financeira');
    }
  }

  function sealFields(table, record, identity = record) {
    const result = { ...record };
    for (const field of protectedFields[table]) {
      if (!Object.hasOwn(record, field)) continue;
      const value = record[field];
      result[field] = null;
      result[`${field}_sealed`] = value == null ? null : seal(identity.user_id, table, rowIdentity(table, identity), field, value);
    }
    return result;
  }

  function openFields(table, row, identity = row) {
    const result = stripFields(row);
    for (const field of protectedFields[table]) {
      const sealed = row[`${field}_sealed`];
      if (sealed != null) result[field] = open(identity.user_id, table, rowIdentity(table, identity), field, sealed);
    }
    return result;
  }

  function blind(owner, purpose, value) {
    return createHmac('sha256', deriveKey(owner, `index/${purpose}`)).update(value).digest('hex');
  }

  return { seal, open, sealFields, openFields, blind };
}

let activeKey;
let activePrivacy;
function financialPrivacy() {
  const key = process.env.FINANCIAL_DATA_KEY_V1;
  if (!key && !process.env.VERCEL && process.env.NODE_ENV !== 'production'
    && !['production', 'preview'].includes(process.env.VERCEL_ENV)) return null;
  if (!activePrivacy || activeKey !== key) {
    activePrivacy = createFinancialPrivacy(key);
    activeKey = key;
  }
  return activePrivacy;
}

function financialColumns(privacy, table, columns) {
  if (!privacy || columns === '*' || !protectedFields[table]) return columns;
  return `${columns},${protectedFields[table].map(field => `${field}_sealed`).join(',')}`;
}

function openFinancialRow(privacy, table, row, userId, context = row) {
  if (!row || !protectedFields[table]) return row;
  if (privacy) return privacy.openFields(table, row, { ...context, user_id: userId });
  if (protectedFields[table].some(field => row[`${field}_sealed`] != null)) throw new Error('Chave da cifra financeira indisponível');
  return stripFields(row);
}

function cardNameIndex(privacy, userId, name) {
  return privacy.blind(userId, 'expense-card-name', name.trim().toLowerCase());
}

module.exports = { createFinancialPrivacy, financialPrivacy, financialColumns, openFinancialRow, cardNameIndex };
