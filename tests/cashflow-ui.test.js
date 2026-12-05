const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

function cashflowContext() {
  const script = fs.readFileSync('frontend/app.js', 'utf8').replaceAll('\r\n', '\n');
  const nodes = new Map();
  const context = vm.createContext({
    URLSearchParams,
    crypto: webcrypto,
    Option: class { constructor(text, value) { Object.assign(this, { text, value }); } },
    location: { hash: '', pathname: '/' },
    document: {
      querySelectorAll: () => [],
      querySelector: () => ({ value: 'month', querySelectorAll: () => [] }),
      getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, {
          style: {}, value: '', options: [], addEventListener() {}, replaceChildren() {}, setAttribute() {}, setCustomValidity() {}, before() {}, open: true,
        });
        return nodes.get(id);
      },
    },
  });
  vm.runInContext(script.slice(0, script.lastIndexOf('\ntry {\n  localStorage.removeItem')), context);
  return context;
}

function run(source) {
  return vm.runInContext(source, cashflowContext());
}

test('a failed year change keeps the last loaded period and totals', async () => {
  const displayed = await run(`(async () => {
    viewYear = 2026;
    viewMonth = 11;
    expenses = [{ id: 'base', month: 0, year: 2026, is_fixed: true, amount: 100 }];
    setSyncBadge = showToast = render = () => {};
    API.getCashflow = API.getExpenses = async () => { throw new Error('Offline'); };
    API.getIncomes = API.getExpenseExceptions = API.getExpenseOverrides =
      API.getIncomeExceptions = API.getIncomeOverrides = async () => [];
    await changeMonth(1);
    return [viewYear, viewMonth, getMonthExpenses(viewMonth, viewYear)[0].amount].join('/');
  })()`);
  assert.equal(displayed, '2026/11/100');
});

test('recurring forms open the original values in all-month scope', () => {
  const values = run(`(() => {
    viewYear = 2026; viewMonth = 5;
    CATEGORIES = [{ name: 'Casa' }];
    INCOME_TYPES = [{ id: 'recurring', label: 'Recorrente', behavior: 'recurring' }];
    expenses = [{ id: 'expense', name: 'Base', category: 'Casa', amount: 100, is_fixed: true, month: 0, year: 2026 }];
    expenseOverrides = [{ expense_id: 'expense', month: 5, year: 2026, name: 'Exceção', amount: 123 }];
    incomes = [{ id: 'income', name: 'Base', type_id: 'recurring', amount: 150, month: 0, year: 2026 }];
    incomeOverrides = [{ income_id: 'income', month: 5, year: 2026, name: 'Exceção', amount: 175 }];
    openModal = () => {};
    openExpenseModal('expense', 'all');
    openIncomeModal('income', 'all');
    return ['exp-name', 'exp-amount', 'inc-name', 'inc-amount'].map(id => document.getElementById(id).value).join('/');
  })()`);
  assert.equal(values, 'Base/100/Base/150');
});

test('fixed expense payments preserve prior months and apply punctual overrides across years', () => {
  const payments = run(`(() => {
    expenses = [{ id:'rent', is_fixed:true, name:'Aluguel', month:0, year:2026, amount:100,
      is_credit:true, payment_method:'credit', card_id:'original', payment_card:{name:'Original'},
      payment_changes:[
        { month:5, year:2027, payment_method:'other', payment_description:'Vale' },
        { month:3, year:2026, payment_method:'debit', card_id:'new', payment_card:{name:'Novo'} },
      ] }];
    expenseOverrides = [{ expense_id:'rent', month:4, year:2026, payment_method:'pix', amount:90 }];
    return [[2,2026],[3,2026],[4,2026],[5,2026],[0,2027],[5,2027]].map(([month,year]) => {
      const row = getMonthExpenses(month,year)[0];
      return [row.payment_method,row.card_id ?? '',row.is_credit,row.amount].join('/');
    }).join('|');
  })()`);
  assert.equal(payments, 'credit/original/true/100|debit/new/false/100|pix//false/90|debit/new/false/100|debit/new/false/100|other//false/100');
});

test('parcel entry saves the exact total and accepts Brazilian currency input', () => {
  const values = run(`(() => {
    const draft = { amountMode:'installment' };
    document.getElementById('exp-amount').value = 'R$ 249,90';
    document.getElementById('exp-installments').value = '4';
    return [expenseAmountCents(draft), parseExpenseAmount('1.234,56'), parseExpenseAmount('100.01'),
      parseExpenseAmount('19,999'), expenseInstallmentBreakdown(10001, 3)].join('|');
  })()`);
  assert.equal(values.replaceAll('\u00a0', ' '), '99960|123456|10001||2 × R$ 33,34 + 1 × R$ 33,33');
});

test('temporarily selecting credit cannot add hidden installments to an older expense', async () => {
  const count = await run(`(async () => {
    editingExpenseId = 'legacy';
    const original = { id:'legacy', installments:1 };
    expenses = [original];
    const draft = expensePaymentDraft = { enabled:true, original, method:'', card:null, description:null };
    document.getElementById('exp-name').value = 'Compra antiga';
    document.getElementById('exp-amount').value = '50';
    document.getElementById('exp-category').value = 'Casa';
    const installments = document.getElementById('exp-installments');
    installments.disabled = true;
    installments.value = '6';
    let saved;
    API.updateExpense = async (id, changes) => { saved = changes; };
    setSyncBadge = finishExpenseSave = () => {};
    await saveExpense(draft);
    return saved.installments;
  })()`);
  assert.equal(count, 1);
});

test('an invalidated cashflow response cannot repopulate the cache', async () => {
  const results = await run(`(async () => {
    viewYear = 2026;
    let resolve;
    let calls = 0;
    API.getCashflow = () => {
      calls++;
      if (calls === 1) return new Promise(done => { resolve = done; });
      return Promise.resolve({ expenses: [{ id: 'fresh' }] });
    };
    API.getIncomes = API.getExpenses = API.getExpenseExceptions = API.getExpenseOverrides =
      API.getIncomeExceptions = API.getIncomeOverrides = async () => [];
    const pending = loadYearData(2026);
    if (!resolve) return 'aggregate not called';
    invalidateCache(2026);
    const fresh = await loadYearData(2026);
    resolve({ expenses: [{ id: 'stale' }] });
    await pending;
    return [fresh.expenses[0].id, (await loadYearData(2026)).expenses[0].id, calls].join('/');
  })()`);
  assert.equal(results, 'fresh/fresh/2');
});

test('income creation suppresses duplicate submits and reuses the key after a lost response', async () => {
  const result = await run(`(async () => {
    document.getElementById('inc-name').value = 'Receita de teste';
    document.getElementById('inc-amount').value = '250';
    document.getElementById('inc-type').value = 'test-type';
    closeModal = reloadCurrentYear = setSyncBadge = showToast = render = () => {};
    const keys = [];
    let reject;
    API.addIncome = data => {
      keys.push(data.request_key);
      if (keys.length === 1) return new Promise((_, failed) => { reject = failed; });
      return Promise.resolve();
    };
    const first = saveIncome();
    await saveIncome();
    reject(new TypeError('Network error'));
    await first;
    await saveIncome();
    return keys.length === 2 && typeof keys[0] === 'string' && keys[0] === keys[1];
  })()`);
  assert.equal(result, true);
});

test('the annual savings rates use the Brazilian decimal separator', () => {
  const html = run(`(() => {
    viewYear = 2026;
    incomes = [{ id: 'income', name: 'Receita', month: 0, year: 2026, amount: 1000 }];
    expenses = [{ id: 'expense', name: 'Gasto', month: 0, year: 2026, amount: 797 }];
    renderAnnual();
    return document.getElementById('annual-body').innerHTML;
  })()`);
  assert.match(html, /20,3\s*%/);
});

test('annual cards and detail reconcile recurring exceptions and installments in cents', () => {
  const result = run(`(() => {
    viewYear = 2026; viewMonth = 0;
    INCOME_TYPES = [{ id:'salary', behavior:'recurring' }];
    incomes = [{ id:'income', type_id:'salary', month:0, year:2025, amount:1000 }];
    expenses = [
      { id:'rent', is_fixed:true, month:0, year:2025, amount:300 },
      { id:'purchase', spread_installments:true, installments:3, month:11, year:2025, amount:100.01 },
      { id:'ticket', month:2, year:2026, amount:100.33 },
    ];
    expenseExceptions = [{ expense_id:'rent', month:1, year:2026 }];
    expenseOverrides = [{ expense_id:'rent', month:2, year:2026, amount:350 }];
    renderAnnual();
    return {
      table:document.getElementById('annual-body').innerHTML,
      cards:document.getElementById('annual-cards').innerHTML,
      mix:document.getElementById('annual-composition').innerHTML,
    };
  })()`);
  assert.match(result.cards, /70,7\s*%/);
  assert.match(result.cards, /R\$\s*8\.483,00/);
  assert.match(result.mix, /R\$\s*3\.517,00/);
  assert.match(result.mix, /95,3\s*%/);
  assert.match(result.mix, /R\$\s*167,00/);
  assert.match(result.table, /Janeiro[\s\S]*Fevereiro[\s\S]*Março[\s\S]*Dezembro/);
  assert.match(result.table, /R\$\s*333,34/);
  assert.match(result.table, /R\$\s*33,33/);
});

test('expenses match accentless searches and include historical category options', () => {
  const html = run(`(() => {
    viewYear = 2026; viewMonth = 5;
    expenses = [{ id: 'expense', name: 'Açougue', month: 5, year: 2026, amount: 20, category: 'Mercado antigo' }];
    document.getElementById('expense-search').value = 'acougue';
    renderExpensesTab();
    return document.getElementById('expenses-table-body').innerHTML + document.getElementById('expense-filter-cat').innerHTML;
  })()`);
  assert.match(html, /Açougue/);
  assert.match(html, /value="Mercado antigo"/);
});
