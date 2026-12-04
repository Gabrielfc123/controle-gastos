/**
 * Testes de integração da API — usa assert nativo do Node.js
 * Use dois usuários já confirmados em um ambiente descartável.
 * Variáveis: TEST_BASE_URL, TEST_EMAIL, TEST_PASSWORD, TEST_OTHER_EMAIL, TEST_OTHER_PASSWORD.
 */
'use strict';

const assert = require('assert');
const BASE_URL = process.argv[2] || process.env.TEST_BASE_URL;
const { TEST_EMAIL, TEST_PASSWORD, TEST_OTHER_EMAIL, TEST_OTHER_PASSWORD } = process.env;
if (!BASE_URL || !TEST_EMAIL || !TEST_PASSWORD || !TEST_OTHER_EMAIL || !TEST_OTHER_PASSWORD || TEST_EMAIL === TEST_OTHER_EMAIL) {
  console.error('Configure o endereço de homologação e duas contas de teste distintas e confirmadas.');
  process.exit(1);
}

// State compartilhado entre testes
const state = {
  token:            null,
  userId:           null,
  email:            TEST_EMAIL,
  expenseId:        null,
  fixedExpenseId:   null,
  incomeId:         null,
  recurringIncomeId:null,
  expExcId:         null,
  expOvrId:         null,
  incExcId:         null,
  categoryId:       null,
  incomeTypeId:     null,
};

// ============================================================
// HELPERS
// ============================================================
async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  if (options.headers) Object.assign(headers, options.headers);

  const res = await fetch(BASE_URL + '/api' + path, { ...options, headers, signal: AbortSignal.timeout(15000) });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

function pass(name) { console.log(`  ✓  ${name}`); }
function fail(name, msg) { console.error(`  ✗  ${name}: ${msg}`); throw new Error(msg); }

async function run(name, fn) {
  try {
    await fn();
    pass(name);
    return true;
  } catch (err) {
    fail(name, err.message);
    return false;
  }
}

// ============================================================
// TESTES — AUTH
// ============================================================
async function testRegisterValidation() {
  const { status } = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email: state.email }),
  });
  assert.strictEqual(status, 400, `sem senha deve retornar 400, recebido ${status}`);
}

async function testLogin() {
  const { status, body } = await api('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: state.email, password: TEST_PASSWORD }),
  });
  assert.strictEqual(status, 200, `esperado 200, recebido ${status}`);
  assert.ok(body.token, 'token ausente');
  state.token = body.token;
  state.userId = body.user.id;
}

async function testIsolation() {
  const { status, body } = await api('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: TEST_OTHER_EMAIL, password: TEST_OTHER_PASSWORD }),
  });
  assert.equal(status, 200);
  assert.notEqual(body.user.id, state.userId);
  const headers = { Authorization: `Bearer ${body.token}` };
  const list = await api('/expenses', { headers });
  assert.equal(list.status, 200);
  assert.equal(list.body.some(expense => expense.id === state.expenseId), false);
  const target = `/expenses/${state.expenseId}`;
  assert.equal((await api(target, { method: 'DELETE', headers })).status, 404);
  assert.equal((await api(target, { method: 'PUT', headers, body: JSON.stringify({ amount: 98 }) })).status, 404);
}

async function testLoginWrongPassword() {
  const { status } = await api('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: state.email, password: 'errada' }),
  });
  assert.strictEqual(status, 401, `senha errada deve retornar 401, recebido ${status}`);
}

async function testUnauthorized() {
  const savedToken = state.token;
  state.token = null;
  const { status } = await api('/expenses');
  state.token = savedToken;
  assert.strictEqual(status, 401, `sem token deve retornar 401, recebido ${status}`);
}

// ============================================================
// TESTES — CATEGORIES
// ============================================================
async function testGetCategories() {
  const { status, body } = await api('/categories');
  assert.strictEqual(status, 200);
  assert.ok(Array.isArray(body), 'body deve ser array');
}

async function testCreateCategory() {
  const { status, body } = await api('/categories', {
    method: 'POST',
    body: JSON.stringify({ name: 'Cat Teste', color: '#ff0000' }),
  });
  assert.strictEqual(status, 201, `esperado 201, recebido ${status}: ${JSON.stringify(body)}`);
  assert.ok(body.id, 'id ausente');
  assert.strictEqual(body.name, 'Cat Teste');
  state.categoryId = body.id;
}

async function testCreateCategoryValidation() {
  const { status } = await api('/categories', {
    method: 'POST',
    body: JSON.stringify({ color: '#ff0000' }), // sem name
  });
  assert.strictEqual(status, 400);
}

async function testDeleteCategory() {
  const { status, body } = await api(`/categories/${state.categoryId}`, { method: 'DELETE' });
  assert.strictEqual(status, 200);
  assert.ok(body.success);
  state.categoryId = null;
}

// ============================================================
// TESTES — INCOME TYPES
// ============================================================
async function testGetIncomeTypes() {
  const { status, body } = await api('/income-types');
  assert.strictEqual(status, 200);
  assert.ok(Array.isArray(body));
}

async function testCreateIncomeType() {
  const { status, body } = await api('/income-types', {
    method: 'POST',
    body: JSON.stringify({ label: 'Freelance Teste', behavior: 'once' }),
  });
  assert.strictEqual(status, 201, `esperado 201, recebido ${status}: ${JSON.stringify(body)}`);
  assert.ok(body.id);
  state.incomeTypeId = body.id;
}

async function testDeleteIncomeType() {
  const { status, body } = await api(`/income-types/${state.incomeTypeId}`, { method: 'DELETE' });
  assert.strictEqual(status, 200);
  assert.ok(body.success);
  state.incomeTypeId = null;
}

// ============================================================
// TESTES — EXPENSES
// ============================================================
async function testGetExpenses() {
  const { status, body } = await api('/expenses?year=2026');
  assert.strictEqual(status, 200);
  assert.ok(Array.isArray(body));
}

async function testCreateExpense() {
  const { status, body } = await api('/expenses', {
    method: 'POST',
    body: JSON.stringify({ name: 'Gasto Teste', amount: 150.50, category: 'Outros', month: 2, year: 2026 }),
  });
  assert.strictEqual(status, 201, `esperado 201, recebido ${status}: ${JSON.stringify(body)}`);
  assert.ok(body.id);
  assert.strictEqual(parseFloat(body.amount), 150.50);
  state.expenseId = body.id;
}

async function testCreateFixedExpense() {
  const { status, body } = await api('/expenses', {
    method: 'POST',
    body: JSON.stringify({ name: 'Gasto Fixo Teste', amount: 1000, category: 'Moradia', month: 0, year: 2026, is_fixed: true }),
  });
  assert.strictEqual(status, 201, `esperado 201, recebido ${status}: ${JSON.stringify(body)}`);
  assert.ok(body.id);
  assert.strictEqual(body.is_fixed, true);
  state.fixedExpenseId = body.id;
}

async function testCreateExpenseValidation() {
  const { status } = await api('/expenses', {
    method: 'POST',
    body: JSON.stringify({ name: 'Sem valor', category: 'Outros', month: 0, year: 2026 }),
  });
  assert.strictEqual(status, 400, `sem amount deve retornar 400, recebido ${status}`);
}

async function testCreateExpenseNegativeAmount() {
  const { status } = await api('/expenses', {
    method: 'POST',
    body: JSON.stringify({ name: 'Neg', amount: -10, category: 'Outros', month: 0, year: 2026 }),
  });
  assert.strictEqual(status, 400, `amount negativo deve retornar 400`);
}

async function testUpdateExpense() {
  const { status, body } = await api(`/expenses/${state.expenseId}`, {
    method: 'PUT',
    body: JSON.stringify({ name: 'Gasto Atualizado', amount: 200 }),
  });
  assert.strictEqual(status, 200, `esperado 200, recebido ${status}: ${JSON.stringify(body)}`);
  assert.strictEqual(body.name, 'Gasto Atualizado');
}

async function testDeleteExpense() {
  const { status, body } = await api(`/expenses/${state.expenseId}`, { method: 'DELETE' });
  assert.strictEqual(status, 200);
  assert.ok(body.success);
  state.expenseId = null;
}

// ============================================================
// TESTES — EXPENSE EXCEPTIONS
// ============================================================
async function testCreateExpenseException() {
  const { status, body } = await api('/expense-exceptions', {
    method: 'POST',
    body: JSON.stringify({ expense_id: state.fixedExpenseId, month: 3, year: 2026 }),
  });
  assert.strictEqual(status, 201, `esperado 201, recebido ${status}: ${JSON.stringify(body)}`);
  assert.ok(body.id);
  state.expExcId = body.id;
}

async function testCreateExpenseExceptionDuplicate() {
  const { status } = await api('/expense-exceptions', {
    method: 'POST',
    body: JSON.stringify({ expense_id: state.fixedExpenseId, month: 3, year: 2026 }),
  });
  assert.strictEqual(status, 409, `duplicata deve retornar 409, recebido ${status}`);
}

async function testGetExpenseExceptions() {
  const { status, body } = await api('/expense-exceptions?year=2026');
  assert.strictEqual(status, 200);
  assert.ok(Array.isArray(body));
  assert.ok(body.some(e => e.id === state.expExcId), 'exceção criada não encontrada');
}

async function testDeleteExpenseException() {
  const { status, body } = await api(`/expense-exceptions/${state.expExcId}`, { method: 'DELETE' });
  assert.strictEqual(status, 200);
  assert.ok(body.success);
  state.expExcId = null;
}

// ============================================================
// TESTES — EXPENSE OVERRIDES
// ============================================================
async function testCreateExpenseOverride() {
  const { status, body } = await api('/expense-overrides', {
    method: 'POST',
    body: JSON.stringify({ expense_id: state.fixedExpenseId, month: 4, year: 2026, name: 'Override Maio', amount: 999 }),
  });
  assert.strictEqual(status, 201, `esperado 201, recebido ${status}: ${JSON.stringify(body)}`);
  assert.ok(body.id);
  assert.strictEqual(body.name, 'Override Maio');
  state.expOvrId = body.id;
}

async function testUpsertExpenseOverride() {
  const { status, body } = await api('/expense-overrides', {
    method: 'POST',
    body: JSON.stringify({ expense_id: state.fixedExpenseId, month: 4, year: 2026, name: 'Override Atualizado', amount: 1111 }),
  });
  assert.strictEqual(status, 201, `upsert deve retornar 201, recebido ${status}`);
  assert.strictEqual(body.name, 'Override Atualizado');
}

async function testDeleteFixedExpense() {
  const { status, body } = await api(`/expenses/${state.fixedExpenseId}`, { method: 'DELETE' });
  assert.strictEqual(status, 200, `esperado 200, recebido ${status}: ${JSON.stringify(body)}`);
  assert.ok(body.success);
  state.fixedExpenseId = null;
  state.expOvrId = null; // cascade deletou
}

// ============================================================
// TESTES — INCOMES
// ============================================================
async function testGetIncomes() {
  const { status, body } = await api('/incomes');
  assert.strictEqual(status, 200);
  assert.ok(Array.isArray(body));
}

async function testGetIncomeTypes2() {
  const { status, body } = await api('/income-types');
  assert.strictEqual(status, 200);
  // Pegar um type_id para usar nos testes
  const recurring = body.find(t => t.behavior === 'recurring');
  assert.ok(recurring, 'nenhum tipo recorrente encontrado');
  state._recurringTypeId = recurring.id;
  state._onceTypeId = (body.find(t => t.behavior === 'once') || recurring).id;
}

async function testCreateIncome() {
  const { status, body } = await api('/incomes', {
    method: 'POST',
    body: JSON.stringify({ name: 'Receita Teste', amount: 5000, type_id: state._onceTypeId, month: 2, year: 2026 }),
  });
  assert.strictEqual(status, 201, `esperado 201, recebido ${status}: ${JSON.stringify(body)}`);
  assert.ok(body.id);
  state.incomeId = body.id;
}

async function testCreateRecurringIncome() {
  const { status, body } = await api('/incomes', {
    method: 'POST',
    body: JSON.stringify({ name: 'Salário Teste', amount: 8000, type_id: state._recurringTypeId, month: 0, year: 2026 }),
  });
  assert.strictEqual(status, 201, `esperado 201, recebido ${status}: ${JSON.stringify(body)}`);
  assert.ok(body.id);
  state.recurringIncomeId = body.id;
}

async function testCreateIncomeValidation() {
  const { status } = await api('/incomes', {
    method: 'POST',
    body: JSON.stringify({ name: 'Sem amount', type_id: state._onceTypeId, month: 0, year: 2026 }),
  });
  assert.strictEqual(status, 400);
}

async function testUpdateIncome() {
  const { status, body } = await api(`/incomes/${state.incomeId}`, {
    method: 'PUT',
    body: JSON.stringify({ name: 'Receita Atualizada', amount: 5500 }),
  });
  assert.strictEqual(status, 200, `esperado 200, recebido ${status}: ${JSON.stringify(body)}`);
  assert.strictEqual(body.name, 'Receita Atualizada');
}

async function testDeleteIncome() {
  const { status, body } = await api(`/incomes/${state.incomeId}`, { method: 'DELETE' });
  assert.strictEqual(status, 200);
  assert.ok(body.success);
  state.incomeId = null;
}

// ============================================================
// TESTES — INCOME EXCEPTIONS & OVERRIDES
// ============================================================
async function testCreateIncomeException() {
  const { status, body } = await api('/income-exceptions', {
    method: 'POST',
    body: JSON.stringify({ income_id: state.recurringIncomeId, month: 5, year: 2026 }),
  });
  assert.strictEqual(status, 201, `esperado 201, recebido ${status}: ${JSON.stringify(body)}`);
  assert.ok(body.id);
  state.incExcId = body.id;
}

async function testDeleteIncomeException() {
  const { status, body } = await api(`/income-exceptions/${state.incExcId}`, { method: 'DELETE' });
  assert.strictEqual(status, 200);
  assert.ok(body.success);
  state.incExcId = null;
}

async function testCreateIncomeOverride() {
  const { status, body } = await api('/income-overrides', {
    method: 'POST',
    body: JSON.stringify({ income_id: state.recurringIncomeId, month: 6, year: 2026, name: 'Salário Julho', amount: 9000 }),
  });
  assert.strictEqual(status, 201, `esperado 201, recebido ${status}: ${JSON.stringify(body)}`);
  assert.ok(body.id);
}

async function testDeleteRecurringIncome() {
  const { status, body } = await api(`/incomes/${state.recurringIncomeId}`, { method: 'DELETE' });
  assert.strictEqual(status, 200);
  assert.ok(body.success);
  state.recurringIncomeId = null;
}

// ============================================================
// RUNNER
// ============================================================
async function main() {
  console.log(`\nTestes de integração — ${BASE_URL}\n`);

  const suites = [
    ['AUTH — register sem senha',       testRegisterValidation],
    ['AUTH — login',                    testLogin],
    ['AUTH — login senha errada',       testLoginWrongPassword],
    ['AUTH — sem token',                testUnauthorized],

    ['CATEGORIES — GET',                testGetCategories],
    ['CATEGORIES — POST',               testCreateCategory],
    ['CATEGORIES — POST sem name',      testCreateCategoryValidation],
    ['CATEGORIES — DELETE',             testDeleteCategory],

    ['INCOME-TYPES — GET',              testGetIncomeTypes],
    ['INCOME-TYPES — POST',             testCreateIncomeType],
    ['INCOME-TYPES — DELETE',           testDeleteIncomeType],

    ['EXPENSES — GET',                  testGetExpenses],
    ['EXPENSES — POST variável',        testCreateExpense],
    ['EXPENSES — isolamento',           testIsolation],
    ['EXPENSES — POST fixo',            testCreateFixedExpense],
    ['EXPENSES — POST sem amount',      testCreateExpenseValidation],
    ['EXPENSES — POST amount negativo', testCreateExpenseNegativeAmount],
    ['EXPENSES — PUT',                  testUpdateExpense],
    ['EXPENSES — DELETE',               testDeleteExpense],

    ['EXP-EXCEPTIONS — POST',           testCreateExpenseException],
    ['EXP-EXCEPTIONS — POST duplicado', testCreateExpenseExceptionDuplicate],
    ['EXP-EXCEPTIONS — GET',            testGetExpenseExceptions],
    ['EXP-EXCEPTIONS — DELETE',         testDeleteExpenseException],

    ['EXP-OVERRIDES — POST',            testCreateExpenseOverride],
    ['EXP-OVERRIDES — upsert',          testUpsertExpenseOverride],
    ['EXPENSES — DELETE fixo (cascade)',testDeleteFixedExpense],

    ['INCOME-TYPES — GET (pegar IDs)',  testGetIncomeTypes2],
    ['INCOMES — GET',                   testGetIncomes],
    ['INCOMES — POST eventual',         testCreateIncome],
    ['INCOMES — POST recorrente',       testCreateRecurringIncome],
    ['INCOMES — POST sem amount',       testCreateIncomeValidation],
    ['INCOMES — PUT',                   testUpdateIncome],
    ['INCOMES — DELETE',                testDeleteIncome],

    ['INC-EXCEPTIONS — POST',           testCreateIncomeException],
    ['INC-EXCEPTIONS — DELETE',         testDeleteIncomeException],
    ['INC-OVERRIDES — POST',            testCreateIncomeOverride],
    ['INCOMES — DELETE recorrente',     testDeleteRecurringIncome],
  ];

  let passed = 0;
  let failed = 0;

  for (const [name, fn] of suites) {
    try {
      await fn();
      console.log(`  ✓  ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗  ${name}: ${err.message}`);
      failed++;
    }
  }

  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('Erro fatal:', err.message);
  process.exit(1);
});
