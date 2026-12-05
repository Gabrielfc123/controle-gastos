const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { createServer } = require('../server');

const user = { id:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', email:'conta@example.test' };
const password = 'test-only-browser-password';
const rent = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const newCard = 'cccccccc-cccc-4ccc-accc-cccccccccccc';

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks));
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type':'application/json' });
  res.end(JSON.stringify(value));
}

function createDatabaseFixture() {
  const calls = { login:0, renew:0, signup:0 };
  const paymentFixture = { changes: [], overrides: [], cards: [], expenses: [] };
  const auth = (res, renewing) => json(res, 200, {
    user, expires_in:3600, token_type:'bearer', access_token:'browser.test.token',
    refresh_token:renewing ? 'next-browser-refresh' : 'browser-refresh',
  });
  const supabase = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/auth/v1/token') {
      const body = await readBody(req);
      const renewing = url.searchParams.get('grant_type') === 'refresh_token';
      if (renewing && body.refresh_token === 'browser-refresh') {
        calls.renew++;
        return auth(res, true);
      }
      if (!renewing && body.email === user.email && body.password === password) {
        calls.login++;
        return auth(res, false);
      }
      return json(res, 401, { code:'invalid_credentials' });
    }
    if (url.pathname === '/auth/v1/signup') {
      calls.signup++;
      return json(res, 200, user);
    }
    if (req.headers.authorization !== 'Bearer browser.test.token') return json(res, 401, { code:'bad_jwt' });
    if (url.pathname === '/auth/v1/user') return json(res, 200, user);
    if (url.pathname === '/auth/v1/logout') return res.writeHead(204).end();
    if (url.pathname === '/rest/v1/income_types') {
      return json(res, 200, [{ id:'salary', label:'Salário / Fixo', behavior:'recurring' }]);
    }
    if (url.pathname === '/rest/v1/investment_reports') {
      const reference = { symbol:'TEST3', name:'Ativo de teste', institution:'Corretora fictícia' };
      return json(res, 200, [{ id:rent, data:{ period:'2026-04',
        positions:[{ ...reference, key:'test', kind:'Ações', quantity:3, valueCents:4300 }],
        income:[{ ...reference, date:'2026-04-10', type:'Dividendo', quantity:3, valueCents:400 }],
        trades:[{ ...reference, date:'2026-04-08', buyQuantity:3, buyPriceCents:1200, sellQuantity:0 }],
      } }]);
    }
    if (url.pathname === '/rest/v1/categories') {
      return json(res, 200, [{ id:'shopping', name:'Compras', color:'#4b43ce' }, { id:'housing', name:'Moradia', color:'#267866' }]);
    }
    if (url.pathname === '/rest/v1/rpc/cashflow_incomes_for_year') {
      const year = Number(url.searchParams.get('target_year'));
      return json(res, 200, [{ id:'salary-payment', name:'Salário', type_id:'salary', year, month:0, amount:year === 2026 ? 1000 : 900 }]);
    }
    if (url.pathname === '/rest/v1/expenses') {
      if (req.method === 'POST') {
        const expense = await readBody(req);
        paymentFixture.expenses.push(expense);
        return json(res, 201, { ...expense, id: 'dddddddd-dddd-4ddd-addd-dddddddddddd' });
      }
      const year = Number(url.searchParams.get('or')?.match(/year\.eq\.(\d{4})/)?.[1]);
      if (url.searchParams.has('id')) return json(res, 200, { id:rent, user_id:user.id });
      return json(res, 200, [
        { id:rent, name:'Moradia', category:'Moradia', year, month:0, amount:year === 2026 ? 400 : 300, is_fixed:true,
          payment_method:'pix', payment_changes:paymentFixture.changes },
        { id:'purchase', name:'Compra', category:'Compras', year, month:3, amount:year === 2026 ? 1200 : 500 },
      ]);
    }
    if (url.pathname === '/rest/v1/rpc/list_expense_cards') return json(res, 200, paymentFixture.cards);
    if (url.pathname === '/rest/v1/expense_cards' && req.method === 'POST') {
      const saved = { id:newCard, name:(await readBody(req)).name, archived_at:null };
      paymentFixture.cards.push(saved);
      return json(res, 201, saved);
    }
    if (url.pathname === '/rest/v1/rpc/set_expense_payment_from') {
      const body = await readBody(req);
      const card = paymentFixture.cards.find(card => card.id === body.target_card);
      if (body.target_card && (!card || card.archived_at)) {
        return json(res, 400, { code:'23514', message:'O cartão está arquivado' });
      }
      const change = { month:body.target_month, year:body.target_year, payment_method:body.method,
        card_id:body.target_card, payment_card:card };
      const samePeriod = entry => entry.month === change.month && entry.year === change.year;
      paymentFixture.changes = paymentFixture.changes.filter(entry => !samePeriod(entry)).concat(change);
      const override = paymentFixture.overrides.find(samePeriod);
      if (override) Object.assign(override, { payment_method:null, payment_description:null, card_id:null });
      return json(res, 200, null);
    }
    if (url.pathname === '/rest/v1/expense_overrides') {
      if (req.method === 'GET') return json(res, 200, paymentFixture.overrides);
      const body = await readBody(req);
      paymentFixture.overrides.push(body);
      return json(res, 201, body);
    }
    if (url.pathname.startsWith('/rest/v1/')) return json(res, 200, []);
    return json(res, 404, {});
  });
  return { supabase, calls, paymentFixture };
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return `http://127.0.0.1:${server.address().port}`;
}

function browserOptions() {
  const windowsChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' && fs.existsSync(windowsChrome) ? windowsChrome : undefined);
  return { executablePath };
}

async function assertTableNumberColumns(table, labels) {
  await table.waitFor();
  for (const label of labels) {
    const offsets = await table.evaluate((element, label) => {
      const header = [...element.tHead.rows[0].cells].find(cell =>
        (cell.querySelector('.sort-heading-label')?.textContent || cell.textContent).trim().replace(/\s+[↑↓↕]$/, '') === label);
      if (!header || !header.getClientRects().length) return null;
      const textLeft = node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().left;
      };
      const headerText = header.querySelector('.sort-heading-label') || header;
      const cells = [...element.tBodies[0].rows].map(row => row.cells[header.cellIndex]);
      if (element.tFoot) {
        const footer = [...element.tFoot.rows[0].cells].find(cell =>
          cell.colSpan === 1 && [...cell.parentElement.cells].slice(0, cell.cellIndex).reduce((sum, item) => sum + item.colSpan, 0) === header.cellIndex);
        if (footer) cells.push(footer);
      }
      return cells.map(cell => textLeft(cell.querySelector('.dashboard-expense-value, strong') || cell) - textLeft(headerText));
    }, label);
    assert.ok(offsets?.length, `Coluna numérica visível: ${label}`);
    assert.ok(offsets.every(offset => Math.abs(offset) < 1), `Alinhamento de ${label}: ${offsets.join(', ')} px`);
  }
}

test('table headers, numeric contents and totals share the same left edge', async () => {
  const { supabase } = createDatabaseFixture();
  const app = createServer({ built:true });
  let browser;
  try {
    process.env.SUPABASE_URL = await listen(supabase);
    process.env.SUPABASE_PUBLISHABLE_KEY = 'fixture-publishable';
    const origin = process.env.APP_URL = await listen(app);
    browser = await chromium.launch(browserOptions());
    const context = await browser.newContext({ viewport:{ width:1440, height:920 } });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-04-15T12:00:00Z'));
    await page.goto(origin);
    await page.locator('#login-email').fill(user.email);
    await page.locator('#login-password').fill(password);
    await page.locator('#btn-login').click();
    const navigate = name => page.getByRole('button', { name, exact:true }).click();

    await navigate('Gastos');
    const expenses = page.locator('#expenses-table-body table');
    await assertTableNumberColumns(expenses, ['Valor']);
    await expenses.getByRole('button', { name:'Valor', exact:true }).click();
    assert.match(await expenses.getByRole('columnheader', { name:'Valor', exact:true }).getAttribute('aria-sort'), /ascending|descending/);
    await assertTableNumberColumns(expenses, ['Valor']);
    await navigate('Receitas');
    const incomes = page.locator('#incomes-table-body table');
    await assertTableNumberColumns(incomes, ['Valor']);
    await navigate('Dashboard');
    for (const id of ['recent-expenses-body', 'largest-expenses-body']) {
      await assertTableNumberColumns(page.locator(`#${id} table`), ['Valor no mês']);
    }
    await navigate('Anual');
    await assertTableNumberColumns(page.locator('.annual-month-table table'), ['Receitas', 'Gastos', 'Fixos', 'Variáveis', 'Saldo', 'Poupança']);
    await navigate('Investimentos');
    const investments = page.locator('#investments-root table');
    await assertTableNumberColumns(investments, ['Quantidade', 'Valor de referência']);
    await page.getByRole('tab', { name:'Proventos' }).click();
    await assertTableNumberColumns(investments, ['Valor líquido']);
    await page.getByRole('tab', { name:'Movimentações' }).click();
    await assertTableNumberColumns(investments, ['Valor negociado']);
    await page.setViewportSize({ width:390, height:820 });
    await assertTableNumberColumns(investments, ['Valor negociado']);
    await page.getByRole('tab', { name:'Proventos' }).click();
    await assertTableNumberColumns(investments, ['Valor líquido']);
    await page.getByRole('tab', { name:'Carteira' }).click();
    await assertTableNumberColumns(investments, ['Valor de referência']);
    await navigate('Receitas');
    await assertTableNumberColumns(incomes, ['Valor']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.setViewportSize({ width:320, height:820 });
    await page.emulateMedia({ colorScheme:'dark' });
    await assertTableNumberColumns(incomes, ['Valor']);
    await navigate('Dashboard');
    for (const id of ['recent-expenses-body', 'largest-expenses-body']) {
      await assertTableNumberColumns(page.locator(`#${id} table`), ['Valor no mês']);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally {
    await browser?.close();
    app.closeAllConnections();
    supabase.closeAllConnections();
    app.close();
    supabase.close();
  }
});

test('expense filter count follows the filter grid on desktop and mobile', async () => {
  const { supabase } = createDatabaseFixture();
  const app = createServer({ built:true });
  let browser;
  try {
    process.env.SUPABASE_URL = await listen(supabase);
    process.env.SUPABASE_PUBLISHABLE_KEY = 'fixture-publishable';
    const origin = process.env.APP_URL = await listen(app);
    browser = await chromium.launch(browserOptions());
    const context = await browser.newContext({ viewport:{ width:1440, height:920 } });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(origin + '/?tab=expenses&year=2026&month=4');
    await page.locator('#login-email').fill(user.email);
    await page.locator('#login-password').fill(password);
    await page.locator('#btn-login').click();
    const search = page.getByRole('searchbox', { name:'Buscar' });
    const count = page.locator('#tab-expenses').getByRole('status');
    const filterGrid = page.locator('#tab-expenses .filter-bar');
    const results = page.locator('#expenses-table-body');
    await search.waitFor();
    assert.equal((await count.boundingBox()).height, 0);
    await search.fill('o');
    assert.equal(await count.textContent(), '2 gastos encontrados');

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height:920 });
      if (width === 390) await page.emulateMedia({ colorScheme:'dark' });
      const [countBox, searchBox, gridBox, resultsBox] = await Promise.all(
        [count, search, filterGrid, results].map(item => item.boundingBox()));
      assert.ok(Math.abs(countBox.x - searchBox.x) < 1, `Contador alinhado com os filtros em ${width}px`);
      assert.ok(countBox.y - gridBox.y - gridBox.height >= 8, 'Espaço entre filtros e contador');
      assert.ok(resultsBox.y - countBox.y - countBox.height >= 8, 'Espaço entre contador e resultados');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }

    await filterGrid.getByLabel('Recorrência').selectOption('fixed');
    assert.equal(await count.textContent(), '1 gasto encontrado');
    await search.fill('sem correspondência');
    assert.equal(await count.textContent(), '0 gastos encontrados');
    await results.getByRole('button', { name:'Limpar filtros' }).click();
    assert.equal(await count.textContent(), '');
    assert.equal((await count.boundingBox()).height, 0);
  } finally {
    await browser?.close();
    app.closeAllConnections();
    supabase.closeAllConnections();
    app.close();
    supabase.close();
  }
});

test('browser startup, remembered session, annual overview and registration validation', async () => {
  const { supabase, calls } = createDatabaseFixture();
  const app = createServer({ built:true });
  let browser;
  try {
    process.env.SUPABASE_URL = await listen(supabase);
    process.env.SUPABASE_PUBLISHABLE_KEY = 'fixture-publishable';
    const origin = process.env.APP_URL = await listen(app);
    browser = await chromium.launch(browserOptions());
    const context = await browser.newContext({ viewport:{ width:390, height:820 }, colorScheme:'dark' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    const paths = [];
    const browserErrors = [];
    page.on('request', request => paths.push(new URL(request.url()).pathname));
    page.on('pageerror', error => browserErrors.push(error.message));
    const document = await page.goto(origin);
    assert.doesNotMatch(document.headers()['content-security-policy'].match(/script-src [^;]+/)[0], /unsafe-inline/);
    await page.locator('#login-email').fill(user.email);
    await page.locator('#login-password').fill(password);
    await page.locator('#login-remember').check();
    await page.locator('#btn-login').click();
    await page.locator('#app.visible').waitFor();
    assert.equal(await page.locator('#user-email').textContent(), user.email);

    paths.length = 0;
    await page.reload();
    await page.locator('#app.visible').waitFor();
    assert.ok(paths.includes('/api/cashflow'));
    const initialData = paths.filter(path => ['/api/auth/session','/api/cashflow','/api/expenses','/api/incomes','/api/categories'].includes(path));
    assert.ok(initialData.length <= 3, 'monthly data is grouped instead of fetched resource by resource');
    assert.ok(!paths.some(path => /\/investments\.[\da-f]{16}\./.test(path)), 'investments loads when it is opened');

    await page.getByRole('button', { name:'Receitas', exact:true }).click();
    assert.ok(await page.locator('#tab-incomes').isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).pathname === '/api/investments'),
      page.getByRole('button', { name:'Investimentos', exact:true }).click(),
    ]);
    assert.ok(paths.some(path => /\/investments\.[\da-f]{16}\.js$/.test(path)));

    await page.setViewportSize({ width:1440, height:920 });
    await page.getByRole('button', { name:'Anual', exact:true }).click();
    await page.locator('#annual-year').selectOption('2026');
    const year2026 = page.getByRole('table', { name:'Resumo por mês de 2026' });
    await year2026.waitFor();
    assert.equal(await year2026.locator('tbody th').count(), 12);
    assert.equal(await year2026.locator('tbody th').last().textContent(), 'Dezembro');
    assert.equal(await year2026.locator('tfoot td').last().textContent(), '50%');
    assert.match(await page.locator('#annual-cards').innerText(), /80% dos gastos/);
    await page.getByRole('button', { name:'Ano anterior', exact:true }).click();
    await page.getByRole('table', { name:'Resumo por mês de 2025' }).waitFor();
    assert.doesNotMatch(await page.locator('#annual-cards').innerText(), /80% dos gastos/);
    await page.getByRole('button', { name:'Próximo ano', exact:true }).click();
    await year2026.waitFor();
    await page.locator('#annual-bar-3').click();
    assert.match(await page.locator('#annual-selection').innerText(), /Abril 2026/);
    await page.getByRole('button', { name:'Ver na tabela' }).click();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'annual-row-3');

    await page.setViewportSize({ width:320, height:820 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await page.getByRole('button', { name:'2º semestre' }).isVisible());
    await page.getByRole('button', { name:'2º semestre' }).click();
    assert.equal(await page.locator('#annual-bars button:visible').count(), 6);
    await page.locator('#annual-bar-8').click();
    await page.getByRole('button', { name:'Ver na tabela' }).click();
    assert.equal(await page.locator('#annual-card-8').getAttribute('open'), '');
    assert.equal(await page.evaluate(() => document.activeElement.parentElement.id), 'annual-card-8');
    await page.emulateMedia({ colorScheme:'light' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');

    await context.clearCookies({ name:'controle_gastos_session' });
    await page.goto(origin);
    await page.locator('#app.visible').waitFor();
    assert.deepEqual(calls, { login:1, renew:1, signup:0 });
    await context.clearCookies();
    await page.goto(origin);
    await page.getByRole('link', { name:'Criar conta' }).click();
    await page.locator('#register-email').fill('new@example.test');
    await page.locator('#register-email-confirm').fill('different@example.test');
    await page.locator('#register-password').fill(password);
    await page.locator('#register-password-confirm').fill(password);
    await page.locator('#btn-register').click();
    assert.ok(await page.locator('#register-email-confirm-error').isVisible());
    assert.equal(calls.signup, 0);
    assert.deepEqual(browserErrors, []);
  } finally {
    await browser?.close();
    app.closeAllConnections();
    supabase.closeAllConnections();
    app.close();
    supabase.close();
  }
});

test('mobile expense form keeps the draft and changes fixed payments in the chosen periods', async () => {
  const { supabase, paymentFixture } = createDatabaseFixture();
  paymentFixture.cards.push(...Array.from({ length:20 }, (_, index) => ({
    id:`card-${index}`, name:`Cartão ${index + 1}`, archived_at:null, in_use:index % 2 === 0,
  })));
  const app = createServer({ built:true });
  let browser;
  try {
    process.env.SUPABASE_URL = await listen(supabase);
    process.env.SUPABASE_PUBLISHABLE_KEY = 'fixture-publishable';
    const origin = process.env.APP_URL = await listen(app);
    browser = await chromium.launch(browserOptions());
    const context = await browser.newContext({ viewport:{ width:390, height:720 }, colorScheme:'dark' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-04-15T12:00:00Z'));
    await page.goto(origin);
    await page.locator('#login-email').fill(user.email);
    await page.locator('#login-password').fill(password);
    await page.locator('#btn-login').click();
    await page.getByRole('button', { name:'Gastos', exact:true }).click();
    await page.locator('#add-expense').click();
    await page.locator('#exp-name').fill('Compra em teste');
    await page.locator('#exp-category').selectOption('Compras');
    await page.locator('#exp-amount').fill('100.01');
    await page.locator('#exp-payment').selectOption('debit');
    const selectors = await page.locator('#modal-expense .select-control select:visible').evaluateAll(fields => fields.map(field => ({
      width: field.getBoundingClientRect().width,
      height: field.getBoundingClientRect().height,
      arrowInset: parseFloat(getComputedStyle(field.parentElement, '::after').insetInlineEnd),
    })));
    assert.equal(selectors.length, 3);
    assert.ok(selectors.every(field => field.height === selectors[0].height && field.arrowInset >= 14));
    assert.ok(Math.abs(selectors[1].width - selectors[2].width) < 1);
    await page.locator('#expense-card-list li').first().waitFor({ state:'attached' });
    await page.locator('#expense-card-manage').click();
    assert.equal(await page.locator('#expense-card-list li').count(), 20);
    assert.ok(await page.locator('#expense-form').isHidden());
    assert.ok(await page.locator('#exp-installments').isHidden());
    await page.locator('#expense-card-manager-add').click();
    assert.ok(await page.locator('#expense-card-manager').isHidden());
    await page.locator('#expense-card-name').fill('Cartão de teste');
    await page.keyboard.press('Enter');
    await page.waitForFunction(id => document.getElementById('exp-card').value === id, newCard);
    await page.getByRole('button', { name:'Voltar ao gasto' }).click();
    assert.equal(await page.locator('#exp-name').inputValue(), 'Compra em teste');
    assert.equal(await page.locator('#exp-amount').inputValue(), '100.01');
    await page.locator('#exp-payment').selectOption('credit');
    for (const width of [900, 390]) {
      await page.setViewportSize({ width, height: 720 });
      const aligned = await page.evaluate(() => Object.fromEntries(
        ['exp-fixed', 'exp-category', 'exp-card', 'exp-installments'].map(id =>
          [id, document.getElementById(id).getBoundingClientRect().left]),
      ));
      const sameColumn = [aligned['exp-category'], aligned['exp-installments']];
      if (width === 900) sameColumn.push(aligned['exp-card']);
      assert.ok(sameColumn.every(left => Math.abs(left - aligned['exp-fixed']) < 0.5),
        `Fixo mensal deve compartilhar a grade dos campos em ${width}px`);
    }
    await page.locator('#exp-installments').fill('');
    await page.locator('#expense-submit').click();
    assert.match(await page.locator('#expense-form-error').innerText(), /1 a 360 parcelas/);
    assert.equal(paymentFixture.expenses.length, 0);
    await page.locator('#exp-installments').fill('3');
    assert.match((await page.locator('#expense-preview-parts').innerText()).replaceAll('\u00a0', ' '), /2 × R\$ 33,34 \+ 1 × R\$ 33,33/);
    await page.getByText('Valor da parcela', { exact: true }).click();
    assert.equal(await page.locator('#exp-amount').inputValue(), '');
    await page.locator('#exp-amount').fill('249,90');
    await page.locator('#exp-installments').fill('4');
    assert.match(await page.locator('#expense-preview-total').innerText(), /999,60/);
    await page.locator('#expense-card-manage').click();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#exp-amount').inputValue(), '249,90');
    await page.locator('#expense-submit').click();
    await page.locator('#modal-expense').waitFor({ state:'hidden', timeout:5000 }).catch(async error => {
      throw new Error(await page.locator('#expense-form-error').innerText(), { cause:error });
    });
    assert.equal(paymentFixture.expenses[0].amount, 999.60);
    assert.equal(paymentFixture.expenses[0].installments, 4);
    assert.equal(paymentFixture.expenses[0].card_id, newCard);

    const edit = page.locator(`[data-app-click="edit-expense"][data-app-value="${rent}"]:visible`);
    const details = page.locator(`[data-app-click="expense-details"][data-app-value="${rent}"]:visible`);
    const submit = page.locator('#modal-expense button[type="submit"]');
    const expenseDialog = page.locator('#modal-expense');
    await edit.click();
    await page.locator('#modal-fixed-scope-from').click();
    await page.locator('#modal-fixed-scope-action').click();
    assert.ok(await page.locator('#exp-name').isHidden());
    await page.locator('#exp-payment').selectOption('debit');
    await page.locator('#exp-card').selectOption(newCard);
    await submit.click();
    await expenseDialog.waitFor({ state:'hidden', timeout:5000 }).catch(async error => {
      throw new Error(await page.locator('#toast-container').innerText(), { cause:error });
    });
    assert.equal(paymentFixture.changes[0].month, 3);
    assert.equal(paymentFixture.changes[0].payment_method, 'debit');
    assert.equal(paymentFixture.changes[0].card_id, newCard);

    await edit.click();
    await page.locator('#modal-fixed-scope-action').click();
    assert.equal(await page.locator('#exp-payment').inputValue(), 'debit');
    await page.locator('#exp-payment').selectOption('other');
    await page.locator('#exp-payment-description').fill('Vale');
    await submit.click();
    await expenseDialog.waitFor({ state:'hidden' });
    assert.equal(paymentFixture.overrides[0].month, 3);
    assert.equal(paymentFixture.overrides[0].payment_description, 'Vale');

    const monthButton = value => page.locator(`[data-app-click="month"][data-app-value="${value}"]:visible`);
    const seePayment = async expected => {
      await details.click();
      assert.match(await page.locator('#expense-details-fields').innerText(), expected);
      await page.locator('#expense-details button').getByText('Fechar', { exact:true }).click();
    };
    await seePayment(/Vale/);
    await edit.click();
    await page.locator('#modal-fixed-scope-from').click();
    await page.locator('#modal-fixed-scope-action').click();
    assert.equal(await page.locator('#exp-payment').inputValue(), 'debit', 'onward editor starts from the series payment');
    await page.locator('#modal-expense .modal-footer').getByRole('button', { name:'Cancelar' }).click();
    await seePayment(/Vale/);
    await monthButton(-1).click();
    await seePayment(/Pix/);
    await monthButton(1).click();
    await monthButton(1).click();
    await seePayment(/Cartão de débito/);
    await edit.click();
    await page.locator('#modal-fixed-scope-from').click();
    await page.locator('#modal-fixed-scope-action').click();
    await page.locator('#exp-card').selectOption(newCard);
    paymentFixture.cards.find(card => card.id === newCard).archived_at = '2026-05-15T12:00:00Z';
    await submit.click();
    await page.locator('#expense-card-status').waitFor();
    assert.match(await page.locator('#expense-card-status').innerText(), /O cartão ficou indisponível/);
    assert.equal(await page.locator('#exp-card').inputValue(), '');
    assert.equal(await page.locator('#exp-payment').inputValue(), 'debit');
    assert.ok(await expenseDialog.isVisible());
  } finally {
    await browser?.close();
    app.closeAllConnections();
    supabase.closeAllConnections();
    app.close();
    supabase.close();
  }
});
