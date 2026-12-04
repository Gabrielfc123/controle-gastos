const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const script = path.join(__dirname, '../frontend/investments.js');
const snapshot = (id, period, positions, income = [], trades = []) => ({ id, period, positions, income, trades });
const position = (key, symbol, valueCents) => ({ key, symbol, name: symbol, kind: 'Ações', institution: 'Corretora', quantity: 3, valueCents });

function loadUi(fetch) {
  const root = { innerHTML: '', addEventListener() {}, querySelector() { return null; } };
  const window = {};
  if (existsSync(script)) {
    vm.runInNewContext(readFileSync(script, 'utf8'), {
      window, document: { getElementById: id => id === 'investments-root' ? root : null },
      API: { _fetch: fetch }, Intl, ResizeObserver: undefined,
    });
  }
  assert.equal(typeof window.Investments?.show, 'function', 'the Investments tab publishes its show function');
  return { ui: window.Investments, root };
}

test('a historical B3 statement and trades cannot change the current balance', async () => {
  const reports = [
    snapshot('new', '2026-11', [position('stock', 'ATUAL3', 747700)], [], [
      { symbol: 'ATUAL3', originalCode: 'ATUAL3F', institution: 'Corretora', date: '2026-11-02', buyQuantity: 100, sellQuantity: 0, buyPriceCents: 500, sellPriceCents: 0 },
    ]),
    snapshot('old', '2026-10', [position('sold', 'VEND3', 32500)]),
  ];
  const records = [{ id: 'personal', kind: 'position', data: { symbol: 'VOO', kind: 'Exterior', institution: 'Externa', date: '2026-11-25', valueCents: 545000, quantity: 2, costCents: 500000, currency: 'USD', nativeValue: 1000, fxDate: '2026-11-25' } }];
  const { ui, root } = loadUi(async endpoint => {
    assert.equal(endpoint, '/investments');
    return { reports, records };
  });
  await ui.show();
  assert.match(root.innerHTML, /R\$\s*12\.927,00/);
  assert.match(root.innerHTML, /ATUAL3/);
  assert.match(root.innerHTML, /VOO/);
  assert.doesNotMatch(root.innerHTML, /VEND3/);
  assert.match(root.innerHTML, /2 meses disponíveis/);
});

test('the selected-month income total excludes expected and prior-month payments', async () => {
  const reports = [snapshot('current', '2026-11', [], [
    { symbol: 'TEST3', name: 'Teste', institution: 'Corretora', date: '2026-11-06', type: 'Dividendo', valueCents: 1200, quantity: 10 },
  ]), snapshot('prior', '2026-10', [], [
    { symbol: 'TEST3', name: 'Teste', institution: 'Corretora', date: '2026-10-08', type: 'Dividendo', valueCents: 111900, quantity: 10 },
  ])];
  const records = [
    { id: 'received', kind: 'income', data: { symbol: 'FUND', date: '2026-11-07', type: 'Rendimento', valueCents: 450, status: 'received' } },
    { id: 'expected', kind: 'income', data: { symbol: 'FUND', date: '2026-11-28', type: 'Rendimento', valueCents: 3500, status: 'expected' } },
  ];
  const { ui, root } = loadUi(async () => ({ reports, records }));
  await ui.show();
  assert.match(root.innerHTML, /R\$\s*16,50/);
  assert.doesNotMatch(root.innerHTML, /R\$\s*51,50/);
});

test('shows possible duplicates and counts only the imported payment after an explicit link', async () => {
  const payment = { symbol:'TEST3', name:'Teste', institution:'Corretora', date:'2026-11-06', type:'Dividendo', valueCents:1200, quantity:10 };
  const reports = [snapshot('current', '2026-11', [], [payment])];
  const manual = { id:'manual', kind:'income', data:{ symbol:payment.symbol, date:payment.date, type:payment.type, valueCents:1200, status:'received' } };
  const unlinked = loadUi(async () => ({ reports, records:[manual] }));
  await unlinked.ui.show();
  assert.match(unlinked.root.innerHTML, /Conferir duplicidades/);
  assert.match(unlinked.root.innerHTML, /R\$\s*24,00/);

  const link = { id:'link', kind:'reconciliation', data:{ reportId:'current', manualRecordId:'manual', section:'income', sourceKey:'0' } };
  const linked = loadUi(async () => ({ reports, records:[manual,link] }));
  await linked.ui.show();
  assert.match(linked.root.innerHTML, /R\$\s*12,00/);
  assert.doesNotMatch(linked.root.innerHTML, /R\$\s*24,00/);
});

test('an in-flight request cannot restore data after a session reset', async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const { ui, root } = loadUi(() => pending);
  const showing = ui.show();
  ui.reset();
  resolve({ reports: [snapshot('private', '2026-11', [position('secret', 'PRIVADO3', 100)])], records: [] });
  await showing;
  assert.equal(root.innerHTML, '');
});

test('the portfolio considers reports and manual records beyond the first page', async () => {
  const { ui, root } = loadUi(async endpoint => {
    if (endpoint === '/investments') {
      return { reports: [snapshot('old', '2026-10', [position('old', 'ANTIG3', 54000)])], records: [], hasMore: true };
    }
    assert.equal(endpoint, '/investments?page=1');
    return {
      reports: [snapshot('new', '2026-11', [position('current', 'NOVO3', 72000)])],
      records: [{ id: 'manual', kind: 'position', data: { symbol: 'VOO', kind: 'Exterior', institution: 'Externa', date: '2026-11-25', valueCents: 545000, quantity: 2 } }],
      hasMore: false,
    };
  });
  await ui.show();
  assert.match(root.innerHTML, /R\$\s*6\.170,00/);
  assert.match(root.innerHTML, /NOVO3/);
  assert.doesNotMatch(root.innerHTML, /ANTIG3/);
});

test('CDBs with a common custodian and maturity identify their issuers and applications', async () => {
  const cdb = { symbol: 'CDB', kind: 'Renda fixa', institution: 'Corretora', quantity: 1000, maturity: '2028-09-15' };
  const { ui, root } = loadUi(async () => ({ reports: [snapshot('cdbs', '2026-11', [
    { ...cdb, key: 'a-1', name: 'Banco Horizonte', valueCents: 104000 },
    { ...cdb, key: 'a-2', name: 'Banco Horizonte', valueCents: 105000 },
    { ...cdb, key: 'b-1', name: 'Banco Aurora', valueCents: 102000 },
  ])], records: [] }));
  await ui.show();
  assert.match(root.innerHTML, /CDB Banco Horizonte/);
  assert.match(root.innerHTML, /CDB Banco Aurora/);
  assert.match(root.innerHTML, /Aplicação 2/);
  assert.doesNotMatch(root.innerHTML, /Aplicação 3/);
  assert.match(root.innerHTML, /15\/09\/2028/);
});
