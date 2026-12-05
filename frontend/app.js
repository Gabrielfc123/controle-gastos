'use strict';

// ============================================================
// API LAYER
// ============================================================
let authCookieQueue = Promise.resolve();
let sessionRenewal = null;

function withAuthCookieLock(operation) {
  const locks = globalThis.navigator?.locks;
  const pending = authCookieQueue.then(() => locks ? locks.request('controle-gastos-auth', operation) : operation());
  authCookieQueue = pending.catch(() => {});
  return pending;
}

const API = {
  baseUrl: '/api',

  async _fetch(path, options = {}, mayRenew = true) {
    const version = sessionVersion;
    const privateRoute = !path.startsWith('/auth/');
    const res = await fetch(this.baseUrl + path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(privateRoute && activeUserId && { 'X-Expected-User': activeUserId }),
        ...options.headers,
      },
    });
    const data = await res.json().catch(() => ({}));
    ensureCurrentSession(version);
    if (privateRoute && res.status === 401) {
      if (mayRenew) {
        try {
          await this.renewSession();
          ensureCurrentSession(version);
          return this._fetch(path, options, false);
        } catch (error) {
          ensureCurrentSession(version);
          if (error.status !== 401) throw error;
        }
      }
      showLogin('Sua sessão expirou. Entre novamente.');
      throw sessionInterrupted();
    }
    if ((privateRoute || path === '/auth/refresh') && data.code === 'session_changed') {
      void refreshSession(true);
      throw sessionInterrupted();
    }
    if (!res.ok) throw Object.assign(new Error(data.error || `Erro ${res.status}`), { status: res.status, code: data.code });
    return data;
  },

  // AUTH
  login(email, password, remember) {
    const version = sessionVersion;
    return withAuthCookieLock(() => {
      ensureCurrentSession(version);
      return this._fetch('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, remember }),
      });
    });
  },

  async register(email, password, emailConfirm, passwordConfirm) {
    return this._fetch('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, emailConfirm, passwordConfirm }),
    });
  },

  async getSession() {
    try {
      return await this._fetch('/auth/session');
    } catch (error) {
      if (error.status !== 401) throw error;
      return this.renewSession();
    }
  },

  renewSession() {
    const version = sessionVersion;
    if (sessionRenewal?.version === version) return sessionRenewal.promise;
    const expected = activeUserId;
    const promise = withAuthCookieLock(() => {
      ensureCurrentSession(version);
      return this._fetch('/auth/refresh', {
        method: 'POST',
        headers: expected ? { 'X-Expected-User': expected } : {},
      });
    });
    const pending = { version, promise };
    sessionRenewal = pending;
    const release = () => { if (sessionRenewal === pending) sessionRenewal = null; };
    void promise.then(release, release);
    return promise;
  },

  async logout() {
    clearSessionState();
    document.getElementById('auth-screen').style.display = 'none';
    try {
      await withAuthCookieLock(() => this._fetch('/auth/logout', { method: 'POST' }));
      showLogin();
      notifySessionChange();
    } catch (error) {
      if (error.name !== 'AbortError') showLogin(error.message);
    }
  },

  // INCOMES
  async getIncomes(year) {
    return this._fetch(year ? `/incomes?year=${year}` : '/incomes');
  },
  async getCashflow(year) {
    return this._fetch(`/cashflow?year=${year}`);
  },
  async addIncome(data) {
    return this._fetch('/incomes', { method: 'POST', body: JSON.stringify(data) });
  },
  async updateIncome(id, data) {
    return this._fetch(`/incomes/${id}`, { method: 'PUT', body: JSON.stringify(data) });
  },
  async deleteIncome(id) {
    return this._fetch(`/incomes/${id}`, { method: 'DELETE' });
  },

  // EXPENSES
  async getExpenses(year) {
    return this._fetch(`/expenses?year=${year}`);
  },
  async addExpense(data) {
    return this._fetch('/expenses', { method: 'POST', body: JSON.stringify(data) });
  },
  async updateExpense(id, data) {
    return this._fetch(`/expenses/${id}`, { method: 'PUT', body: JSON.stringify(data) });
  },
  async deleteExpense(id) {
    return this._fetch(`/expenses/${id}`, { method: 'DELETE' });
  },
  saveExpensePaymentFrom(data) {
    return this._fetch('/expense-payments', { method: 'POST', body: JSON.stringify(data) });
  },
  listExpenseCards() {
    return this._fetch('/expense-cards');
  },
  changeExpenseCard(id, method, data) {
    return this._fetch(id ? `/expense-cards/${encodeURIComponent(id)}` : '/expense-cards',
      { method, ...(data && { body: JSON.stringify(data) }) });
  },

  // EXPENSE EXCEPTIONS & OVERRIDES
  async getExpenseExceptions(year) {
    return this._fetch(`/expense-exceptions?year=${year}`);
  },
  async addExpenseException(data) {
    return this._fetch('/expense-exceptions', { method: 'POST', body: JSON.stringify(data) });
  },
  async getExpenseOverrides(year) {
    return this._fetch(`/expense-overrides?year=${year}`);
  },
  async addExpenseOverride(data) {
    return this._fetch('/expense-overrides', { method: 'POST', body: JSON.stringify(data) });
  },

  // INCOME EXCEPTIONS & OVERRIDES
  async getIncomeExceptions(year) {
    return this._fetch(`/income-exceptions?year=${year}`);
  },
  async addIncomeException(data) {
    return this._fetch('/income-exceptions', { method: 'POST', body: JSON.stringify(data) });
  },
  async getIncomeOverrides(year) {
    return this._fetch(`/income-overrides?year=${year}`);
  },
  async addIncomeOverride(data) {
    return this._fetch('/income-overrides', { method: 'POST', body: JSON.stringify(data) });
  },

  // CATEGORIES
  async getCategories() {
    return this._fetch('/categories');
  },
  async reorderCategories(ids) {
    return this._fetch('/categories', { method: 'PUT', body: JSON.stringify({ ids }) });
  },
  async addCategory(data) {
    return this._fetch('/categories', { method: 'POST', body: JSON.stringify(data) });
  },
  async deleteCategory(id) {
    return this._fetch(`/categories/${id}`, { method: 'DELETE' });
  },

  // INCOME TYPES
  async getIncomeTypes() {
    return this._fetch('/income-types');
  },
  async addIncomeType(data) {
    return this._fetch('/income-types', { method: 'POST', body: JSON.stringify(data) });
  },
  async deleteIncomeType(id) {
    return this._fetch(`/income-types/${id}`, { method: 'DELETE' });
  },
};

// ============================================================
// STATE
// ============================================================
let viewYear  = new Date().getFullYear();
let viewMonth = new Date().getMonth();
let incomes   = [];
let expenses  = [];
let expenseExceptions = [];
let expenseOverrides  = [];
let incomeExceptions  = [];
let incomeOverrides   = [];
let CATEGORIES    = [];
let INCOME_TYPES  = [];
let yearCache        = {};
const yearRequests = new Map();
let periodRequest = null;
const pendingModalSaves = new Map();
const incomeCreateKeys = new Map();
let editingExpenseId = null;
let editingIncomeId  = null;
let editingExpenseScope = null;
let editingIncomeScope = null;
let fixedScopeCtx = null;
let sessionVersion   = 0;
let activeUserId     = null;
let reorderingCategories = false;
const dashboardHistoryYears = new Map();
let dashboardCategoryData = null;
let dashboardCategorySelection = null;
let dashboardDistributionOpen = false;
const sessionStorageKey = 'controle-gastos-session-change';

function sessionInterrupted() {
  return Object.assign(new Error('Sessão alterada'), { name: 'AbortError' });
}

function ensureCurrentSession(version) {
  if (version !== sessionVersion) throw sessionInterrupted();
}

function notifySessionChange() {
  try { localStorage.setItem(sessionStorageKey, crypto.randomUUID()); } catch {}
}

// ============================================================
// SYNC BADGE
// ============================================================
function setSyncBadge(state) {
  const el = document.getElementById('sync-badge');
  el.className = 'sync-badge';
  if (state === 'ok')   { el.textContent = '● sincronizado'; }
  if (state === 'warn') { el.textContent = '● sincronizando...'; el.classList.add('warn'); }
  if (state === 'error'){ el.textContent = '● erro de sync';     el.classList.add('error'); }
}

// ============================================================
// TOAST
// ============================================================
function showToast(msg, type = 'success') {
  const dialogError = type === 'error' ? document.querySelector('.modal[open] .dialog-error') : null;
  if (dialogError) {
    dialogError.textContent = msg;
    return;
  }
  const c = document.getElementById('toast-container');
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  c.appendChild(t);
  requestAnimationFrame(() => { requestAnimationFrame(() => { t.classList.add('show'); }); });
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, 3000);
}

// ============================================================
// FORMATTERS
// ============================================================
const MONTHS = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
const MONTHS_SHORT = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];

const brl = new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL' });

function fmtBRL(v) {
  return brl.format(v || 0);
}
function fmtNum(v) {
  return new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2 }).format(v || 0);
}

// ============================================================
// AUTH FLOW
// ============================================================
let recoveryToken = '';

function toggleAuthForm(form) {
  for (const name of ['login', 'register', 'forgot', 'reset']) {
    document.getElementById(`form-${name}`).style.display = form === name ? '' : 'none';
  }
  if (form !== 'reset') {
    recoveryToken = '';
    document.getElementById('reset-form').reset();
  }
  const firstField = { login: 'login-email', register: 'register-email' }[form];
  if (firstField) document.getElementById(firstField).focus();
}

function openForgotPassword() {
  const email = document.getElementById('forgot-email');
  email.value ||= document.getElementById('login-email').value.trim();
  document.getElementById('forgot-error').classList.remove('show');
  document.getElementById('forgot-status').hidden = true;
  toggleAuthForm('forgot');
  email.focus();
}

function showAuthError(id, message) {
  const error = document.getElementById(id);
  error.textContent = message;
  error.classList.add('show');
}

async function handleForgotPassword(event) {
  event.preventDefault();
  const email = document.getElementById('forgot-email').value.trim();
  const button = document.getElementById('btn-forgot');
  const status = document.getElementById('forgot-status');
  document.getElementById('forgot-error').classList.remove('show');
  status.hidden = true;
  button.disabled = true;

  try {
    await API._fetch('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) });
    status.textContent = 'Se o e-mail estiver cadastrado, você receberá um link para definir uma nova senha. Confira também o spam.';
    status.hidden = false;
  } catch (error) {
    showAuthError('forgot-error', error.message);
  } finally {
    button.disabled = false;
  }
}

async function handleResetPassword(event) {
  event.preventDefault();
  const password = document.getElementById('reset-password').value;
  if (password !== document.getElementById('reset-confirm').value) {
    showAuthError('reset-error', 'As senhas digitadas são diferentes.');
    document.getElementById('reset-confirm').focus();
    return;
  }

  const button = document.getElementById('btn-reset');
  document.getElementById('reset-error').classList.remove('show');
  button.disabled = true;

  try {
    await API._fetch('/auth/reset-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${recoveryToken}` },
      body: JSON.stringify({ password }),
    });
    await withAuthCookieLock(() => API._fetch('/auth/logout', { method: 'POST' })).catch(() => {});
    notifySessionChange();
    showLogin('Senha atualizada. Entre com a nova senha.');
    document.getElementById('login-email').focus();
  } catch (error) {
    showAuthError('reset-error', error.message);
  } finally {
    button.disabled = false;
  }
}

function openRecoveryLink() {
  const params = new URLSearchParams(location.hash.slice(1));
  const isRecovery = params.get('type') === 'recovery';
  if (location.pathname === '/confirm-email' || params.get('type') === 'signup') {
    history.replaceState(null, '', '/');
    showLogin(params.get('access_token') && !params.get('error')
      ? 'E-mail confirmado. Entre com a sua conta.'
      : 'O link de confirmação é inválido ou expirou.');
    return true;
  }
  if (location.pathname !== '/reset-password' && !isRecovery) return false;

  recoveryToken = isRecovery ? params.get('access_token') || '' : '';
  history.replaceState(null, '', '/');
  document.getElementById('auth-screen').style.display = 'flex';
  if (recoveryToken) {
    toggleAuthForm('reset');
    document.getElementById('reset-password').focus();
  } else {
    openForgotPassword();
    showAuthError('forgot-error', 'Link inválido ou expirado. Solicite um novo link.');
  }
  return true;
}

async function handleLogin(e) {
  e.preventDefault();
  const email    = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  const remember = document.getElementById('login-remember').checked;
  const errEl    = document.getElementById('login-error');
  const btn      = document.getElementById('btn-login');

  errEl.classList.remove('show');
  document.getElementById('login-status').hidden = true;
  btn.disabled = true;
  btn.textContent = 'Entrando...';

  try {
    const { user } = await API.login(email, password, remember);
    document.getElementById('login-password').value = '';
    notifySessionChange();
    await bootApp(user);
  } catch (err) {
    if (err.name === 'AbortError') return;
    errEl.textContent = err.message;
    errEl.classList.add('show');
    errEl.focus();
  } finally {
    btn.disabled = false;
    btn.textContent = 'Entrar';
  }
}

function setRegistrationConfirmationError(input, message) {
  const error = document.getElementById(`${input.id}-error`);
  error.textContent = message;
  error.hidden = !message;
  if (message) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

function clearRegistrationConfirmationError(input) {
  if (input.id.startsWith('register-email')) {
    setRegistrationConfirmationError(document.getElementById('register-email-confirm'), '');
  } else if (input.id.startsWith('register-password')) {
    setRegistrationConfirmationError(document.getElementById('register-password-confirm'), '');
  }
}

async function handleRegister(e) {
  e.preventDefault();
  const email    = document.getElementById('register-email').value.trim();
  const password = document.getElementById('register-password').value;
  const emailConfirm = document.getElementById('register-email-confirm');
  const passwordConfirm = document.getElementById('register-password-confirm');
  const errEl    = document.getElementById('register-error');
  const btn      = document.getElementById('btn-register');

  errEl.classList.remove('show');
  const emailMismatch = email.toLowerCase() !== emailConfirm.value.trim().toLowerCase();
  const passwordMismatch = password !== passwordConfirm.value;
  setRegistrationConfirmationError(emailConfirm, emailMismatch ? 'Os e-mails são diferentes. Confira os dois campos.' : '');
  setRegistrationConfirmationError(passwordConfirm, passwordMismatch ? 'As senhas são diferentes. Confira os dois campos.' : '');
  if (emailMismatch || passwordMismatch) {
    (emailMismatch ? emailConfirm : passwordConfirm).focus();
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Criando conta...';

  try {
    await API.register(email, password, emailConfirm.value.trim(), passwordConfirm.value);
    document.getElementById('register-password').value = '';
    passwordConfirm.value = '';
    emailConfirm.value = '';
    document.getElementById('login-email').value = email;
    showLogin('Confira seu e-mail para confirmar o cadastro. Se já tem uma conta, entre ou recupere sua senha.');
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.add('show');
    errEl.focus();
  } finally {
    btn.disabled = false;
    btn.textContent = 'Criar conta';
  }
}

// ============================================================
// BOOT
// ============================================================
function clearSessionState() {
  sessionVersion++;
  activeUserId = null;
  periodRequest = null;
  for (const [button, { label }] of pendingModalSaves) {
    button.disabled = false;
    button.textContent = label;
  }
  pendingModalSaves.clear();
  incomeCreateKeys.clear();
  window.Investments?.reset();
  document.getElementById('app').classList.remove('visible');
  invalidateAllCache();
  CATEGORIES = []; INCOME_TYPES = []; expenses = []; incomes = [];
  expenseExceptions = []; expenseOverrides = []; incomeExceptions = []; incomeOverrides = [];
  editingExpenseId = null; editingIncomeId = null; fixedScopeCtx = null;
  editingExpenseScope = null; editingIncomeScope = null;
  resetExpenseCardPanel();
  expensePaymentDraft = null;
  reorderingCategories = false;
  dashboardCategoryData = null;
  dashboardCategorySelection = null;
  dashboardDistributionOpen = false;
  annualSelectedMonth = null;
  annualRows = [];
  document.getElementById('dashboard-history-details').open = true;
  expenseSort = defaultExpenseSort;
  const now = new Date();
  viewYear = now.getFullYear();
  viewMonth = now.getMonth();
  for (const id of ['stats-grid', 'dashboard-composition', 'dashboard-history', 'dashboard-categories', 'recent-expenses-body', 'largest-expenses-body', 'expenses-monthly-summary', 'expenses-table-body', 'expense-filter-status', 'incomes-table-body',
    'annual-body', 'annual-cards', 'annual-composition', 'annual-axis', 'annual-bars', 'annual-selection',
    'categories-list', 'income-types-list', 'user-email', 'expense-details-title', 'expense-details-fields',
    'modal-fixed-scope-msg', 'modal-confirm-title', 'modal-confirm-message', 'toast-container', 'exp-category', 'inc-type',
    'exp-card', 'expense-card-list', 'expense-card-status']) {
    document.getElementById(id).replaceChildren();
  }
  for (const dialog of document.querySelectorAll('dialog.modal')) {
    if (dialog.open) dialog.close('cancel');
    for (const input of dialog.querySelectorAll('input, textarea')) {
      input.value = input.defaultValue;
      input.checked = input.defaultChecked;
    }
  }
  document.getElementById('expense-search').value = '';
  document.getElementById('expense-filter-cat').replaceChildren(new Option('Todas categorias', ''));
  document.getElementById('expense-filter-type').value = '';
  document.getElementById('expense-filter-payment').value = '';
}

function showLogin(message = '') {
  clearSessionState();
  document.getElementById('login-remember').checked = false;
  document.getElementById('auth-screen').style.display = 'flex';
  document.getElementById('login-error').classList.remove('show');
  const status = document.getElementById('login-status');
  status.textContent = message;
  status.hidden = !message;
  toggleAuthForm('login');
}

async function bootApp(user) {
  clearSessionState();
  const version = sessionVersion;
  try {
    if (!user) ({ user } = await API.getSession());
    ensureCurrentSession(version);
    activeUserId = user.id;
    const initial = readNavigation();
    const snapshot = await loadYearData(initial.year);
    ensureCurrentSession(version);
    viewYear = initial.year;
    viewMonth = initial.month;
    applyYearData(snapshot);
    CATEGORIES = snapshot.categories;
    INCOME_TYPES = snapshot.incomeTypes;
    document.getElementById('user-email').textContent = user.email || '';
    switchTab(initial.tab, false);
    updateMonthTitle();
    setSyncBadge('ok');
    document.getElementById('auth-screen').style.display = 'none';
    document.getElementById('app').classList.add('visible');
    writeNavigation('replaceState');
  } catch (err) {
    if (version !== sessionVersion || err.name === 'AbortError') return;
    showLogin(err.status === 401 ? '' : err.message);
  }
}

let sessionCheck = 0;
async function refreshSession(force = false) {
  const check = ++sessionCheck;
  const version = sessionVersion;
  document.documentElement.classList.add('session-check');
  try {
    if (force) await bootApp();
    else if (activeUserId) {
      const { user } = await API.getSession();
      if (user.id !== activeUserId) await bootApp(user);
    }
  } catch (error) {
    if (version === sessionVersion && error.name !== 'AbortError') {
      showLogin(error.status === 401 ? '' : error.message);
    }
  } finally {
    if (check === sessionCheck && !document.hidden) document.documentElement.classList.remove('session-check');
  }
}

async function loadYearData(year) {
  if (yearCache[year]) return yearCache[year];
  if (yearRequests.has(year)) return yearRequests.get(year);
  const version = sessionVersion;
  const request = fetchYearData(year).then(snapshot => {
    ensureCurrentSession(version);
    if (yearRequests.get(year) !== request) return loadYearData(year);
    yearCache[year] = snapshot;
    return snapshot;
  }).finally(() => {
    if (yearRequests.get(year) === request) yearRequests.delete(year);
  });
  yearRequests.set(year, request);
  return request;
}

async function fetchYearData(year) {
  try {
    return await API.getCashflow(year);
  } catch (error) {
    if (error.status !== 404) throw error;
    const [categories, incomeTypes, incomes, expenses, expenseExceptions, expenseOverrides, incomeExceptions, incomeOverrides] =
      await Promise.all([
        API.getCategories(), API.getIncomeTypes(), API.getIncomes(year), API.getExpenses(year),
        API.getExpenseExceptions(year), API.getExpenseOverrides(year), API.getIncomeExceptions(year), API.getIncomeOverrides(year),
      ]);
    return { categories, incomeTypes, incomes, expenses, expenseExceptions, expenseOverrides, incomeExceptions, incomeOverrides };
  }
}

function applyYearData(snapshot) {
  ({ incomes, expenses, expenseExceptions, expenseOverrides, incomeExceptions, incomeOverrides } = snapshot);
}

// ============================================================
// NAVIGATION
// ============================================================
function changeMonth(delta) {
  const current = periodRequest ?? { year: viewYear, month: viewMonth };
  const date = new Date(current.year, current.month + delta, 1);
  return selectPeriod(date.getFullYear(), date.getMonth());
}

function goToday() {
  const now = new Date();
  return selectPeriod(now.getFullYear(), now.getMonth());
}

async function selectPeriod(year, month, { updateUrl = true, tab } = {}) {
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 0 || month > 11) return;
  const request = { year, month };
  periodRequest = request;
  try {
    if (year !== viewYear || (activeUserId && !yearCache[year])) {
      if (!yearCache[year]) setSyncBadge('warn');
      const snapshot = await loadYearData(year);
      if (periodRequest !== request) return;
      applyYearData(snapshot);
    }
    const changed = year !== viewYear || month !== viewMonth || (tab && tab !== currentTab);
    viewYear = year;
    viewMonth = month;
    setSyncBadge('ok');
    if (tab && tab !== currentTab) switchTab(tab, false);
    render();
    if (changed && updateUrl) writeNavigation();
  } catch (error) {
    if (periodRequest !== request || error.name === 'AbortError') return;
    setSyncBadge('error');
    updateMonthTitle();
    showToast('Não foi possível carregar o período. Tente selecioná-lo novamente.', 'error');
    if (!updateUrl) writeNavigation('replaceState');
  } finally {
    if (periodRequest === request) periodRequest = null;
  }
}

// ============================================================
// TAB SWITCHING
// ============================================================
let currentTab = 'dashboard';
const appTabs = ['dashboard', 'expenses', 'incomes', 'investments', 'annual', 'settings'];

function readNavigation() {
  const params = new URLSearchParams(location.search ?? '');
  const year = Number(params.get('year'));
  const month = Number(params.get('month'));
  const tab = params.get('tab');
  return {
    year: Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : viewYear,
    month: Number.isInteger(month) && month >= 1 && month <= 12 ? month - 1 : viewMonth,
    tab: appTabs.includes(tab) ? tab : 'dashboard',
  };
}

function writeNavigation(method = 'pushState') {
  if (typeof history === 'undefined') return;
  const url = new URL(location.href);
  url.searchParams.set('tab', currentTab);
  url.searchParams.set('year', viewYear);
  url.searchParams.set('month', viewMonth + 1);
  if (url.href !== location.href) history[method](null, '', url);
}

function switchTab(tab, updateUrl = true) {
  if (!appTabs.includes(tab)) return;
  currentTab = tab;
  document.querySelectorAll('.tab-content').forEach(el => el.style.display = 'none');
  document.getElementById(`tab-${tab}`).style.display = '';
  document.querySelectorAll('.nav-tab').forEach(el => {
    const active = el.dataset.tab === tab;
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });

  // Month nav visibility
  document.getElementById('month-nav').style.display = ['annual', 'investments', 'settings'].includes(tab) ? 'none' : '';

  if (tab === 'expenses') expenseSort = defaultExpenseSort;
  renderTab(tab);
  if (updateUrl) writeNavigation();
}

function render() {
  updateMonthTitle();
  renderTab(currentTab);
}

function updateMonthTitle() {
  document.getElementById('month-title').textContent = `${MONTHS[viewMonth]} ${viewYear}`;
  updateAnnualYearPicker();
}

function updateAnnualYearPicker() {
  const select = document.getElementById('annual-year');
  if (!select.options?.length) {
    select.innerHTML = Array.from({ length:101 }, (_, index) => `<option>${2100 - index}</option>`).join('');
  }
  select.value = String(viewYear);
  document.getElementById('annual-prev-year').disabled = viewYear <= 2000;
  document.getElementById('annual-next-year').disabled = viewYear >= 2100;
}

function changeAnnualYear(year) {
  if (year < 2000 || year > 2100) return;
  return selectPeriod(year, viewMonth);
}

function stepAnnualYear(delta) {
  return changeAnnualYear((periodRequest?.year ?? viewYear) + delta);
}

function renderTab(tab) {
  if (tab === 'dashboard') renderDashboard();
  if (tab === 'expenses')  renderExpensesTab();
  if (tab === 'incomes')   renderIncomesTab();
  if (tab === 'investments') void showInvestments();
  if (tab === 'annual')    renderAnnual();
  if (tab === 'settings')  renderSettings();
}

// ============================================================
// HELPERS — filter data by month (with fixed/recurring projection)
// ============================================================
const paymentLabels = {
  credit: 'Cartão de crédito', debit: 'Cartão de débito', pix: 'Pix', cash: 'Dinheiro',
  boleto: 'Boleto', transfer: 'Transferência', other: 'Outro meio', unknown: 'Não informada',
};

function paymentMethod(expense) {
  return expense.payment_method ?? (expense.is_credit ? 'credit' : 'unknown');
}

function projectExpensePayment(expense, override, month, year) {
  let applied = override?.payment_method ? override : null;
  if (!applied) {
    let latest = -Infinity;
    const period = year * 12 + month;
    for (const change of expense.payment_changes ?? []) {
      const starts = change.year * 12 + change.month;
      if (starts > latest && starts <= period) {
        latest = starts;
        applied = change;
      }
    }
  }
  if (!applied) return {};
  return {
    payment_method: applied.payment_method, payment_description: applied.payment_description ?? null,
    card_id: applied.card_id ?? null, payment_card: applied.payment_card ?? null,
    is_credit: applied.payment_method === 'credit',
  };
}

function getMonthExpenses(month, year, data = { expenses, expenseExceptions, expenseOverrides }) {
  const result = [];
  data.expenses.forEach(e => {
    if (!e.is_fixed) {
      if (e.spread_installments && e.installments > 1) {
        const offset = (year - e.year) * 12 + month - e.month;
        if (offset >= 0 && offset < e.installments) {
          const total = toCents(e.amount);
          const cents = Math.floor(total / e.installments) + Number(offset < total % e.installments);
          result.push({ ...e, month, year, amount: cents / 100, _installment: offset + 1 });
        }
        return;
      }
      if (e.month === month && e.year === year) result.push(e);
      return;
    }
    // Fixed: appears from creation month onwards
    const after = year > e.year || (year === e.year && month >= e.month);
    if (!after) return;
    // Check exception (hidden this month)
    if (data.expenseExceptions.some(ex => ex.expense_id === e.id && ex.month === month && ex.year === year)) return;
    // Check override (edited this month)
    const ov = data.expenseOverrides.find(o => o.expense_id === e.id && o.month === month && o.year === year);
    result.push({
      ...e,
      ...projectExpensePayment(e, ov, month, year),
      _isProjected: true,
      month, year,
      name:     ov?.name     ?? e.name,
      amount:   ov?.amount   ?? e.amount,
      category: ov?.category ?? e.category,
      day:      ov?.day      ?? e.day,
      obs:      ov?.obs      ?? e.obs,
    });
  });
  return result;
}

function getMonthIncomes(month, year) {
  const result = [];
  incomes.forEach(i => {
    const type = INCOME_TYPES.find(t => t.id === i.type_id || String(t.id) === String(i.type_id));
    const recurring = type && type.behavior === 'recurring';
    if (!recurring) {
      if (i.month === month && i.year === year) result.push(i);
      return;
    }
    // Recurring: appears from creation month onwards
    const after = year > i.year || (year === i.year && month >= i.month);
    if (!after) return;
    // Check exception
    if (incomeExceptions.some(ex => ex.income_id === i.id && ex.month === month && ex.year === year)) return;
    // Check override
    const ov = incomeOverrides.find(o => o.income_id === i.id && o.month === month && o.year === year);
    result.push({
      ...i,
      _isProjected: true,
      month, year,
      name:   ov?.name   ?? i.name,
      amount: ov?.amount ?? i.amount,
    });
  });
  return result;
}

function getCategoryColor(name) {
  const cat = CATEGORIES.find(c => c.name === name);
  return /^#[0-9a-f]{6}$/i.test(cat?.color || '') ? cat.color : '#6b7280';
}

function toCents(amount) { return Math.round(Number(amount) * 100); }

function sumAmounts(items) { return items.reduce((total, item) => total + toCents(item.amount), 0) / 100; }

function summarizeMonthlyExpenses(items) {
  let fixedCents = 0;
  let variableCents = 0;
  for (const item of items) {
    const cents = toCents(item.amount);
    if (item.is_fixed) fixedCents += cents;
    else variableCents += cents;
  }
  return { fixedCents, variableCents, totalCents: fixedCents + variableCents };
}

function expenseComposition({ fixedCents, variableCents, totalCents }) {
  const fixed = totalCents > 0 ? fixedCents / totalCents * 100 : 0;
  const variable = totalCents > 0 ? variableCents / totalCents * 100 : 0;
  return `<div class="expense-composition" aria-hidden="true">
    <i style="width:${fixed}%"></i><i style="width:${variable}%"></i>
  </div>`;
}

function getIncomeTypeLabel(typeId) {
  const t = INCOME_TYPES.find(t => t.id === typeId || t.label === typeId);
  return t ? t.label : typeId;
}

// ============================================================
// DASHBOARD
// ============================================================
function renderDashboard() {
  const monthExp = getMonthExpenses(viewMonth, viewYear);
  const monthInc = getMonthIncomes(viewMonth, viewYear);

  const spending = summarizeMonthlyExpenses(monthExp);
  const totalIncome  = sumAmounts(monthInc);
  const balance      = (toCents(totalIncome) - spending.totalCents) / 100;
  const savingsRate  = totalIncome > 0 ? ((balance / totalIncome) * 100).toFixed(1) : 0;

  // Stats
  document.getElementById('stats-grid').innerHTML = `
    <div class="stat-card">
      <div class="label">Receitas</div>
      <div class="value green mono">${fmtBRL(totalIncome)}</div>
    </div>
    <div class="stat-card">
      <div class="label">Gastos</div>
      <div class="value red mono">${fmtBRL(spending.totalCents / 100)}</div>
    </div>
    <div class="stat-card">
      <div class="label">Saldo</div>
      <div class="value ${balance >= 0 ? 'green' : 'red'} mono">${fmtBRL(balance)}</div>
    </div>
    <div class="stat-card">
      <div class="label">Taxa de poupança</div>
      <div class="value ${savingsRate >= 20 ? 'green' : savingsRate > 0 ? 'yellow' : 'red'} mono">${dashboardPercent.format(savingsRate / 100)}</div>
    </div>
  `;

  renderDashboardComposition(spending);
  renderDashboardHistory();
  renderDashboardCategories(monthExp);
  const recent = sortExpenses([...monthExp], 'createdAt', 'descending').slice(0, 10);
  const largest = sortExpenses([...monthExp], 'amount', 'descending').slice(0, 10);
  const originals = new Map(expenses.map(expense => [expense.id, expense]));
  renderDashboardExpenseTable('recent-expenses-body', recent, expense => {
    const timestamp = expenseCreatedAt(expense);
    return timestamp === null ? 'Cadastro sem data' : `Cadastro em ${expenseDate.format(timestamp)}`;
  });
  renderDashboardExpenseTable('largest-expenses-body', largest, expense => {
    if (expense._installment) {
      const original = originals.get(expense.id);
      const progress = `Parcela ${expense._installment} de ${expense.installments}`;
      return original ? `${progress} · ${fmtBRL(original.amount)} no total` : progress;
    }
    return expense.installments > 1 ? `${expense.installments} parcelas` : '';
  });
}

const dashboardPercent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });

function expenseTypeShares(spending) {
  const { fixedCents, variableCents, totalCents } = spending;
  const fixed = totalCents > 0 ? Math.round(fixedCents / totalCents * 1000) : 0;
  return [
    { name: 'Fixos', style: 'fixed', cents: fixedCents, share: totalCents > 0 ? dashboardPercent.format(fixed / 1000) : '—' },
    { name: 'Variáveis', style: 'variable', cents: variableCents, share: totalCents > 0 ? dashboardPercent.format((1000 - fixed) / 1000) : '—' },
  ];
}

function expenseShareRows(spending) {
  return expenseTypeShares(spending).map(type => `
    <div class="expense-share-${type.style}">
      <dt><span class="expense-share-dot" aria-hidden="true"></span>${type.name}</dt>
      <dd class="expense-share-pct mono">${type.share}</dd>
      <dd class="expense-share-amount mono">${fmtBRL(type.cents / 100)}</dd>
    </div>`).join('');
}

function renderDashboardComposition(spending) {
  document.getElementById('dashboard-composition').innerHTML = expenseShareRows(spending);
}

function dashboardCompositionHistory(month, year) {
  return [2, 1, 0].map(offset => {
    const date = new Date(year, month - offset, 1);
    const periodMonth = date.getMonth();
    const periodYear = date.getFullYear();
    const currentYear = periodYear === viewYear;
    const cachedYear = yearCache[periodYear] ?? dashboardHistoryYears.get(periodYear)?.data;
    const spending = currentYear || cachedYear
      ? summarizeMonthlyExpenses(getMonthExpenses(periodMonth, periodYear, currentYear ? undefined : cachedYear))
      : null;
    return { month: periodMonth, year: periodYear, spending };
  });
}

function renderDashboardHistory() {
  const periods = dashboardCompositionHistory(viewMonth, viewYear);
  document.getElementById('dashboard-history').innerHTML = periods.map(({ month, year, spending }) => {
    const current = month === viewMonth && year === viewYear;
    let details = '<span class="dashboard-history-empty">Sem gastos no mês</span>';
    if (!spending) {
      details = dashboardHistoryYears.get(year)?.failed
        ? `<span class="dashboard-history-empty">Histórico indisponível. <button class="btn-sm" type="button" data-retry-history="${year}">Tentar novamente</button></span>`
        : '<span class="dashboard-history-empty">Carregando…</span>';
    } else if (spending.totalCents > 0) {
      const shares = expenseTypeShares(spending).map(type => `
        <span class="expense-share-${type.style}"><span class="expense-share-dot" aria-hidden="true"></span>${type.name} <strong>${type.share}</strong></span>`).join('');
      details = `<div class="dashboard-history-shares mono">${shares}</div>${expenseComposition(spending)}`;
    }
    return `<li class="dashboard-history-item"${current ? ' aria-current="date"' : ''}>
      <time datetime="${year}-${String(month + 1).padStart(2, '0')}">${MONTHS[month]} de ${year}</time>${details}
    </li>`;
  }).join('');
  if (activeUserId) {
    for (const period of periods) {
      if (!period.spending && !dashboardHistoryYears.has(period.year)) void loadDashboardHistoryYear(period.year);
    }
  }
}

async function loadDashboardHistoryYear(year) {
  const request = { failed: false, data: null };
  dashboardHistoryYears.set(year, request);
  try {
    const [expenses, expenseExceptions, expenseOverrides] = await Promise.all([
      API.getExpenses(year), API.getExpenseExceptions(year), API.getExpenseOverrides(year),
    ]);
    request.data = { expenses, expenseExceptions, expenseOverrides };
  } catch (err) {
    if (err.name === 'AbortError') return;
    request.failed = true;
  }
  if (dashboardHistoryYears.get(year) === request && currentTab === 'dashboard') renderDashboardHistory();
}

function buildDashboardCategoryData(monthExpenses) {
  const catMap = new Map();
  for (const expense of monthExpenses) {
    const name = expense.category || 'Sem categoria';
    catMap.set(name, (catMap.get(name) ?? 0) + toCents(expense.amount));
  }
  const rows = [...catMap].filter(([, cents]) => cents > 0)
    .sort(([leftName, left], [rightName, right]) => right - left || leftName.localeCompare(rightName, 'pt-BR'))
    .map(([name, cents], index) => ({ name, cents, key: `category-${index}`, group: Math.min(index, 4) }));
  const remainder = rows.slice(4);
  const segments = rows.slice(0, 4);
  if (remainder.length) {
    segments.push({ name: 'Outras', key: 'other', group: 4, cents: remainder.reduce((sum, row) => sum + row.cents, 0) });
  }
  return { rows, segments, totalCents: rows.reduce((sum, row) => sum + row.cents, 0), others: remainder.length };
}

function renderDashboardCategories(monthExpenses) {
  const body = document.getElementById('dashboard-categories');
  dashboardCategoryData = buildDashboardCategoryData(monthExpenses);
  dashboardCategorySelection = null;
  const { rows, segments, totalCents, others } = dashboardCategoryData;
  if (!rows.length) {
    body.innerHTML = '<div class="empty-state"><p>Nenhum gasto neste mês</p></div>';
    return;
  }
  const bars = rows.map(({ name, cents, key, group }) => {
    const share = cents / totalCents;
    return `<li><button class="category-spend-button dashboard-series-${group}" type="button" data-category-choice="${key}" aria-pressed="false">
      <span class="category-spend-label">
        <strong>${esc(name)}</strong>
        <span class="category-spend-numbers mono">
          <span>${fmtBRL(cents / 100)}</span><span>${dashboardPercent.format(share)}</span>
        </span>
      </span>
      <span class="category-spend-track" aria-hidden="true">
        <span style="--share:${share * 100}%"></span>
      </span>
    </button></li>`;
  }).join('');
  let offset = 0;
  const slices = segments.map(({ key, group, name, cents }) => {
    const share = cents / totalCents;
    const length = share * 100;
    const slice = `<circle class="dashboard-series-${group}" data-category-choice="${key}" data-category-group="${group}"
      cx="108" cy="108" r="80" pathLength="100" stroke-dasharray="${length} ${100 - length}"
      stroke-dashoffset="${-offset}" transform="rotate(-90 108 108)"><title>${esc(name)} · ${fmtBRL(cents / 100)} · ${dashboardPercent.format(share)}</title></circle>`;
    offset += length;
    return slice;
  }).join('');
  body.innerHTML = `<div class="dashboard-category-layout"${dashboardDistributionOpen ? '' : ' data-collapsed'}>
    <ul class="category-spend" aria-label="Valores por categoria">${bars}</ul>
    <button class="btn-sm dashboard-distribution-toggle" type="button" data-distribution-toggle
      aria-controls="dashboard-distribution" aria-expanded="${dashboardDistributionOpen}">${dashboardDistributionOpen ? 'Ocultar' : 'Ver'} distribuição</button>
    <figure class="dashboard-distribution" id="dashboard-distribution" aria-label="Distribuição por categoria">
      <div class="dashboard-ring">
        <svg viewBox="0 0 216 216" aria-hidden="true"><circle class="dashboard-ring-track" cx="108" cy="108" r="80"></circle>${slices}</svg>
        <div class="dashboard-ring-center" role="status">
          <span class="dashboard-ring-label" data-ring-label>Total do mês</span>
          <strong class="dashboard-ring-value mono" data-ring-value>${fmtBRL(totalCents / 100)}</strong>
          <span class="dashboard-ring-amount mono" data-ring-amount></span>
        </div>
      </div>
      ${others ? `<button class="btn-sm dashboard-other-button" type="button" data-category-choice="other" aria-pressed="false">Outras (${others})</button>` : ''}
    </figure>
  </div>`;
}

function handleDashboardCategoryClick(event) {
  const root = event.currentTarget;
  const toggle = event.target.closest('[data-distribution-toggle]');
  const setDistribution = (button, open) => {
    dashboardDistributionOpen = open;
    button.setAttribute('aria-expanded', String(open));
    button.textContent = open ? 'Ocultar distribuição' : 'Ver distribuição';
    root.querySelector('.dashboard-category-layout').toggleAttribute('data-collapsed', !open);
  };
  if (toggle) {
    setDistribution(toggle, !dashboardDistributionOpen);
    return;
  }
  const target = event.target.closest('[data-category-choice]');
  if (!target || !dashboardCategoryData) return;
  const { rows, segments, totalCents } = dashboardCategoryData;
  const key = target.dataset.categoryChoice;
  dashboardCategorySelection = dashboardCategorySelection === key ? null : key;
  const item = rows.find(row => row.key === dashboardCategorySelection) ?? segments.find(segment => segment.key === dashboardCategorySelection);
  for (const [index, button] of root.querySelectorAll('.category-spend-button').entries()) {
    const active = item?.key === 'other' ? rows[index].group === item.group : button.dataset.categoryChoice === item?.key;
    button.setAttribute('aria-pressed', String(active));
  }
  root.querySelector('.dashboard-other-button')?.setAttribute('aria-pressed', String(item?.key === 'other'));
  for (const slice of root.querySelectorAll('[data-category-group]')) {
    const active = Number(slice.dataset.categoryGroup) === item?.group;
    slice.classList.toggle('selected', active);
    slice.classList.toggle('unselected', Boolean(item && !active));
  }
  root.querySelector('[data-ring-label]').textContent = item?.name ?? 'Total do mês';
  root.querySelector('[data-ring-value]').textContent = item ? dashboardPercent.format(item.cents / totalCents) : fmtBRL(totalCents / 100);
  root.querySelector('[data-ring-amount]').textContent = item ? fmtBRL(item.cents / 100) : '';
  if (item && !dashboardDistributionOpen && window.matchMedia('(max-width: 760px)').matches) {
    setDistribution(root.querySelector('[data-distribution-toggle]'), true);
    root.querySelector('#dashboard-distribution').scrollIntoView({ block: 'nearest' });
  }
}

function renderDashboardExpenseTable(id, rows, describe) {
  const body = document.getElementById(id);
  if (!rows.length) {
    body.innerHTML = '<div class="empty-state"><p>Nenhum gasto neste mês</p></div>';
    return;
  }
  body.innerHTML = `
    <table class="dashboard-expense-table">
      <thead><tr>
        <th scope="col">Gasto</th><th scope="col" class="table-number">Valor no mês</th>
      </tr></thead>
      <tbody>
        ${rows.map(expense => {
          const description = describe(expense);
          return `
          <tr>
            <td>${expenseNameButton(expense)}<span class="dashboard-expense-meta">${esc(expense.category)}</span></td>
            <td class="table-number">
              <span class="dashboard-expense-value">${fmtBRL(expense.amount)}</span>
              ${description ? `<span class="dashboard-expense-meta">${esc(description)}</span>` : ''}
            </td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  `;
}

// ============================================================
// EXPENSES TAB
// ============================================================
const expenseColumns = [
  { key: 'name', label: 'Nome', value: e => e.name },
  { key: 'category', label: 'Categoria', value: e => e.category },
  { key: 'type', label: 'Tipo', value: expenseTypeLabel },
  { key: 'day', label: 'Dia', value: e => e.day ?? null },
  { key: 'installments', label: 'Parcelas', value: e => e.installments > 1 ? e.installments : null },
  { key: 'amount', label: 'Valor', value: e => toCents(e.amount) },
  { key: 'obs', label: 'Observação', value: e => e.obs?.trim() || null },
  { key: 'createdAt', label: 'Cadastro', value: expenseCreatedAt },
];
const expenseCollator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
const expenseDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' });
const defaultExpenseSort = { key: 'createdAt', direction: 'descending' };
let expenseSort = defaultExpenseSort;

function expenseCreatedAt(expense) {
  const timestamp = Date.parse(expense.created_at);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function expenseTypeLabel(expense) {
  const type = expense.is_fixed ? 'Fixo' : 'Variável';
  return expense.is_credit ? `${type} · Crédito` : type;
}

function expenseTypeBadges(expense) {
  const method = paymentMethod(expense);
  const label = method === 'credit' ? 'Crédito' : method === 'debit' ? 'Débito' : paymentLabels[method];
  const means = expense.payment_card?.name ? `${label} · ${expense.payment_card.name}` : label;
  return `${expense.is_fixed ? '<span class="badge badge-purple">Fixo</span>' : '<span class="badge badge-gray">Variável</span>'}
    <span class="badge ${cardPaymentMethod(method) ? 'badge-blue' : 'badge-gray'} expense-payment-badge">${esc(means)}</span>`;
}

function expenseInstallmentLabel(expense) {
  if (expense._installment) return `${expense._installment}/${expense.installments}`;
  return expense.installments > 1 ? `${expense.installments}x` : '—';
}

function expenseNameButton(expense) {
  return `<button class="expense-name" type="button" data-app-click="expense-details" data-app-value="${esc(expense.id)}">${esc(expense.name)}</button>`;
}

function expenseActions(expense) {
  return `<button class="btn-icon edit" type="button" aria-label="Editar gasto" title="Editar" data-app-click="edit-expense" data-app-value="${esc(expense.id)}">✏️</button>
    <button class="btn-icon" type="button" aria-label="Excluir gasto" title="Excluir" data-app-click="delete-expense" data-app-value="${esc(expense.id)}">🗑️</button>`;
}

function sortExpenses(data, key, direction) {
  const { value } = expenseColumns.find(column => column.key === key);
  const multiplier = direction === 'ascending' ? 1 : -1;
  return data.sort((a, b) => {
    const left = value(a);
    const right = value(b);
    if (left == null || right == null) return Number(left == null) - Number(right == null);
    const order = typeof left === 'number' ? left - right : expenseCollator.compare(left, right);
    return order * multiplier;
  });
}

function setExpenseSort(key, direction, focusHeader = false) {
  if (!expenseColumns.some(column => column.key === key)) return;
  const reverse = key === expenseSort.key && expenseSort.direction === 'ascending';
  const initialDirection = key === defaultExpenseSort.key ? defaultExpenseSort.direction : 'ascending';
  const nextDirection = key === expenseSort.key ? (reverse ? 'descending' : 'ascending') : initialDirection;
  expenseSort = { key, direction: direction ?? nextDirection };
  renderExpensesTab();
  if (focusHeader) document.getElementById(`sort-${key}`)?.focus({ preventScroll: true });
}

function openExpenseDetails(id) {
  const expense = getMonthExpenses(viewMonth, viewYear).find(e => e.id === id);
  if (!expense) return;
  const fields = [
    ['Valor no mês', fmtBRL(expense.amount)],
    ['Mês de referência', `${MONTHS[expense.month]} ${expense.year}`],
    ['Categoria', expense.category],
    ['Tipo', expenseTypeLabel(expense)],
    ['Pagamento', expense.payment_description || paymentLabels[paymentMethod(expense)]],
    ['Dia do mês', expense.day ?? '—'],
    ['Parcelas', expenseInstallmentLabel(expense)],
  ];
  const method = paymentMethod(expense);
  if (method === 'credit' || method === 'debit') {
    fields.push(['Cartão', expense.payment_card?.name
      ? expense.payment_card.name + (expense.payment_card.archived_at ? ' (arquivado)' : '') : 'Não identificado']);
  }
  if (expense._installment) fields.push(['Valor total da compra', fmtBRL(expenses.find(e => e.id === id).amount)]);
  const registered = expenseCreatedAt(expense);
  if (registered !== null) fields.push(['Cadastrado em', expenseDate.format(registered)]);
  fields.push(['Observação', expense.obs || '—', true]);
  document.getElementById('expense-details-title').textContent = expense.name;
  document.getElementById('expense-details-fields').innerHTML = fields.map(([label, value, full]) =>
    `<div${full ? ' class="full-width"' : ''}><dt>${label}</dt><dd>${esc(String(value))}</dd></div>`).join('');
  openModal('expense-details');
}

function clearExpenseFilters() {
  for (const id of ['expense-search', 'expense-filter-cat', 'expense-filter-type', 'expense-filter-payment']) {
    document.getElementById(id).value = '';
  }
  renderExpensesTab();
  document.getElementById('expense-search').focus();
}

function renderExpensesTab() {
  let data = getMonthExpenses(viewMonth, viewYear);
  const categories = [...new Set([...CATEGORIES.map(category => category.name), ...data.map(expense => expense.category)])]
    .filter(Boolean);
  const catSelect = document.getElementById('expense-filter-cat');
  const currentCat = catSelect.value;
  catSelect.innerHTML = '<option value="">Todas</option>' +
    categories.map(name => `<option value="${esc(name)}" ${currentCat === name ? 'selected' : ''}>${esc(name)}</option>`).join('');

  const search   = expenseSearchKey(document.getElementById('expense-search').value.trim());
  const filterCat  = document.getElementById('expense-filter-cat').value;
  const filterType = document.getElementById('expense-filter-type').value;
  const filterPayment = document.getElementById('expense-filter-payment').value;
  const hasFilters = Boolean(search || filterCat || filterType || filterPayment);
  const subtotalLabel = hasFilters ? 'Total filtrado' : 'Total do mês';

  const spending = summarizeMonthlyExpenses(data);
  document.getElementById('expenses-monthly-summary').innerHTML = `
    <dl class="expense-monthly-total"><div><dt>Total do mês</dt><dd class="mono">${fmtBRL(spending.totalCents / 100)}</dd></div></dl>
    <dl class="expense-share-grid">${expenseShareRows(spending)}</dl>
  `;

  if (search) data = data.filter(e => expenseSearchKey(e.name).includes(search) || expenseSearchKey(e.obs).includes(search));
  if (filterCat) data = data.filter(e => e.category === filterCat);
  if (filterType === 'fixed')    data = data.filter(e => e.is_fixed);
  if (filterType === 'variable') data = data.filter(e => !e.is_fixed);
  if (filterPayment) data = data.filter(e => filterPayment === 'no-credit'
    ? paymentMethod(e) !== 'credit' : paymentMethod(e) === filterPayment);

  const { key, direction } = expenseSort;
  const sortField = document.getElementById('expense-sort-field');
  if (!sortField.options.length) sortField.replaceChildren(...expenseColumns.map(c => new Option(c.label, c.key)));
  sortField.value = key;
  const sortDirection = document.getElementById('expense-sort-direction');
  sortDirection.textContent = direction === 'ascending' ? 'Crescente ↑' : 'Decrescente ↓';
  const body = document.getElementById('expenses-table-body');
  const status = document.getElementById('expense-filter-status');
  status.textContent = hasFilters ? `${data.length} ${data.length === 1 ? 'gasto encontrado' : 'gastos encontrados'}` : '';
  if (!data.length) {
    body.innerHTML = `<div class="empty-state"><p>${hasFilters ? 'Nenhum gasto corresponde aos filtros.' : 'Nenhum gasto registrado neste mês.'}</p>
      ${hasFilters ? '<button class="btn-sm" data-app-click="clear-expense-filters">Limpar filtros</button>' : ''}</div>
      ${hasFilters ? `<div class="expenses-empty-subtotal">Total filtrado <strong class="mono">${fmtBRL(0)}</strong></div>` : ''}`;
    return;
  }

  sortExpenses(data, key, direction);
  const total = sumAmounts(data);

  body.innerHTML = `
    <div class="table-scroll expense-table" role="region" aria-label="Tabela de gastos" tabindex="0">
    <table>
      <thead><tr>
        ${expenseColumns.map(column => `
          <th scope="col"${column.key === 'amount' ? ' class="table-number"' : ''}${column.key === key ? ` aria-sort="${direction}"` : ''}>
            <button id="sort-${column.key}" class="sort-heading" type="button" data-app-click="sort-expenses" data-app-value="${esc(column.key)}">
              <span class="sort-heading-label">${column.label}</span><span aria-hidden="true">${column.key === key ? direction === 'ascending' ? '↑' : '↓' : '↕'}</span>
            </button>
          </th>`).join('')}
        <th scope="col">Ações</th>
      </tr></thead>
      <tbody>
        ${data.map(e => `
          <tr>
            <td>${expenseNameButton(e)}</td>
            <td>${catBadge(e.category)}</td>
            <td>${expenseTypeBadges(e)}</td>
            <td>${e.day || '—'}</td>
            <td>${expenseInstallmentLabel(e)}</td>
            <td class="table-number">${fmtBRL(e.amount)}</td>
            <td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--text3)">${esc(e.obs || '')}</td>
            <td style="white-space:nowrap">${e.created_at && expenseCreatedAt(e) !== null ? expenseDate.format(expenseCreatedAt(e)) : '—'}</td>
            <td style="white-space:nowrap">${expenseActions(e)}</td>
          </tr>
        `).join('')}
      </tbody>
      <tfoot>
        <tr style="border-top:2px solid var(--border2)">
          <td colspan="5" style="font-weight:600;color:var(--text)">${subtotalLabel}</td>
          <td class="table-number" style="font-weight:700;color:var(--red)">${fmtBRL(total)}</td>
          <td colspan="3"></td>
        </tr>
      </tfoot>
    </table>
    </div>
    <ul class="expense-cards" aria-label="Gastos do mês">
      ${data.map(e => `
        <li class="expense-card">
          <div class="expense-card-line">${expenseNameButton(e)}<div class="expense-card-amount"><strong class="mono">${fmtBRL(e.amount)}</strong>
            ${e._installment ? `<small>Parcela ${e._installment} de ${e.installments}</small>` : ''}</div></div>
          <div class="expense-card-line"><div class="expense-card-tags">${catBadge(e.category)}${expenseTypeBadges(e)}</div><div>${expenseActions(e)}</div></div>
        </li>`).join('')}
      <li class="expense-card-total"><strong>${subtotalLabel}</strong><strong class="mono">${fmtBRL(total)}</strong></li>
    </ul>
  `;
}

function expenseSearchKey(value) {
  return (value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}

// ============================================================
// INCOMES TAB
// ============================================================
function renderIncomesTab() {
  const data  = getMonthIncomes(viewMonth, viewYear);
  const total = sumAmounts(data);
  const body  = document.getElementById('incomes-table-body');

  if (!data.length) {
    body.innerHTML = `<div class="empty-state"><div class="icon">💰</div><p>Nenhuma receita este mês</p></div>`;
    return;
  }

  body.innerHTML = `
    <table>
      <thead><tr><th scope="col">Nome</th><th scope="col">Tipo</th><th scope="col" class="table-number">Valor</th><th scope="col">Ações</th></tr></thead>
      <tbody>
        ${data.map(i => `
          <tr>
            <td><span class="name">${esc(i.name)}</span></td>
            <td><span class="badge badge-green">${esc(getIncomeTypeLabel(i.type_id))}</span></td>
            <td class="table-number">${fmtBRL(i.amount)}</td>
            <td style="white-space:nowrap">
              <button class="btn-icon edit" title="Editar" aria-label="Editar receita" data-app-click="edit-income" data-app-value="${esc(i.id)}">✏️</button>
              <button class="btn-icon" title="Excluir" aria-label="Excluir receita" data-app-click="delete-income" data-app-value="${esc(i.id)}">🗑️</button>
            </td>
          </tr>
        `).join('')}
      </tbody>
      <tfoot>
        <tr style="border-top:2px solid var(--border2)">
          <td colspan="2" style="font-weight:600;color:var(--text)">Total</td>
          <td class="table-number" style="font-weight:700;color:var(--green)">${fmtBRL(total)}</td>
          <td></td>
        </tr>
      </tfoot>
    </table>
  `;
}

// ============================================================
// ANNUAL TAB
// ============================================================
const annualColumns = [
  ['Receitas','incomeCents'], ['Gastos','totalCents'], ['Fixos','fixedCents'],
  ['Variáveis','variableCents'], ['Saldo','balanceCents'], ['Poupança','savings'],
];
const annualAxisNumber = new Intl.NumberFormat('pt-BR', { notation:'compact', maximumFractionDigits:1 });
let annualRows = [];
let annualSelectedMonth = null;

function annualMoney(cents) { return fmtBRL(cents / 100); }
function annualSavings(row) {
  return row.incomeCents > 0 ? dashboardPercent.format(row.balanceCents / row.incomeCents) : '—';
}
function annualTone(cents) { return cents > 0 ? 'annual-positive' : cents < 0 ? 'annual-negative' : ''; }

function renderAnnualMetrics(total) {
  const shares = expenseTypeShares(total);
  const metrics = [
    ['Taxa de poupança', annualSavings(total), `${annualMoney(total.balanceCents)} de saldo`],
    ['Receitas', annualMoney(total.incomeCents), 'Total no ano'],
    ['Gastos', annualMoney(total.totalCents), 'Fixos e variáveis'],
    ...shares.map(type => [`Gastos ${type.name.toLowerCase()}`, annualMoney(type.cents),
      total.totalCents > 0 ? `${type.share} dos gastos` : 'Sem gastos no ano']),
  ];
  document.getElementById('annual-cards').innerHTML = metrics.map(([label, value, note]) => `
    <div class="annual-card"><dt>${label}</dt><dd class="annual-value">${value}</dd><dd class="annual-micro">${note}</dd></div>`).join('');
  document.getElementById('annual-composition').innerHTML = `
    <p class="annual-composition-amount">${annualMoney(total.totalCents)}</p>
    ${expenseComposition(total)}
    <dl>${shares.map(type => `<div class="expense-share-${type.style}">
      <dt><span class="expense-share-dot" aria-hidden="true"></span>${type.name}</dt>
      <dd>${type.share}<small>${annualMoney(type.cents)}</small></dd>
    </div>`).join('')}</dl>`;
}

function renderAnnualChart() {
  const highest = Math.max(0, ...annualRows.flatMap(row => [row.incomeCents, row.totalCents]));
  const step = 10 ** Math.floor(Math.log10(Math.max(highest, 100) / 4));
  const tick = Math.max(1, Math.ceil(highest / (step * 4))) * step;
  const chartMax = tick * 4;
  document.getElementById('annual-axis').innerHTML = [4,3,2,1,0]
    .map(index => `<span>${annualAxisNumber.format(index * tick / 100)}</span>`).join('');
  document.getElementById('annual-bars').innerHTML = annualRows.map((row, month) => {
    const label = `${MONTHS[month]}. Receitas ${annualMoney(row.incomeCents)}. Gastos ${annualMoney(row.totalCents)}.`;
    return `<button class="annual-bar-button" id="annual-bar-${month}" type="button" data-month-semester="${Math.floor(month / 6)}"
      data-app-click="annual-month" data-app-value="${month}" aria-pressed="${month === annualSelectedMonth}" aria-label="${label}">
      <span class="annual-columns" aria-hidden="true">
        <i class="annual-column annual-receipts" style="height:${Math.max(0, row.incomeCents) / chartMax * 100}%"></i>
        <i class="annual-column annual-expenses" style="height:${Math.max(0, row.totalCents) / chartMax * 100}%"></i>
      </span><span class="annual-bar-month" aria-hidden="true">${MONTHS_SHORT[month]}</span></button>`;
  }).join('');
  updateAnnualMonth();
}

function updateAnnualMonth() {
  const month = annualSelectedMonth;
  const row = annualRows[month];
  if (!row) return;
  const semester = Math.floor(month / 6);
  document.getElementById('annual-bars').setAttribute('data-semester', String(semester));
  document.querySelectorAll('#annual-bars button').forEach((button, index) => {
    button.setAttribute('aria-pressed', String(index === month));
  });
  document.getElementById('annual-first-semester').setAttribute('aria-pressed', String(semester === 0));
  document.getElementById('annual-second-semester').setAttribute('aria-pressed', String(semester === 1));
  document.querySelectorAll('#annual-body [data-annual-month]').forEach(element => {
    element.dataset.selected = String(Number(element.dataset.annualMonth) === month);
  });
  document.getElementById('annual-selection').innerHTML = `
    <strong>${MONTHS[month]} ${viewYear}</strong>
    <span>Receitas <b>${annualMoney(row.incomeCents)}</b></span>
    <span>Gastos <b>${annualMoney(row.totalCents)}</b></span>
    <span>Saldo <b class="${annualTone(row.balanceCents)}">${annualMoney(row.balanceCents)}</b></span>
    <button class="btn-sm annual-jump" type="button" data-app-click="annual-jump">Ver na tabela ↓</button>`;
}

function chooseAnnualMonth(month) {
  if (!Number.isInteger(month) || !annualRows[month]) return;
  annualSelectedMonth = month;
  updateAnnualMonth();
}

function chooseAnnualSemester(semester) {
  if (Math.floor(annualSelectedMonth / 6) !== semester) chooseAnnualMonth(semester * 6);
}

function jumpAnnualMonth() {
  const month = annualSelectedMonth;
  const row = document.getElementById(`annual-row-${month}`);
  const card = document.getElementById(`annual-card-${month}`);
  const mobile = card.getClientRects().length > 0;
  if (mobile) card.open = true;
  const target = mobile ? card.querySelector('summary') : row;
  target.focus({ preventScroll:true });
  target.scrollIntoView({ block:'center' });
}

function annualCell(row, key) {
  return key === 'savings' ? annualSavings(row) : annualMoney(row[key]);
}

function annualTableRow(label, row, month) {
  const attributes = month === undefined ? '' : `id="annual-row-${month}" tabindex="-1" data-annual-month="${month}"`;
  return `<tr ${attributes}><th scope="row">${label}</th>${annualColumns.map(([, key]) => {
    const tone = key === 'balanceCents' || (key === 'savings' && row.incomeCents > 0) ? annualTone(row.balanceCents) : '';
    return `<td class="table-number${tone ? ` ${tone}` : ''}">${annualCell(row, key)}</td>`;
  }).join('')}</tr>`;
}

function annualMonthFields(row, showBalance = true) {
  return `<dl class="annual-month-fields mono">${annualColumns
    .filter(([, key]) => showBalance || key !== 'balanceCents')
    .map(([label, key]) => `<div><dt>${label}</dt><dd>${annualCell(row, key)}</dd></div>`).join('')}</dl>`;
}

function renderAnnual() {
  annualSelectedMonth ??= viewMonth;
  annualRows = MONTHS.map((_, month) => {
    const incomeCents = toCents(sumAmounts(getMonthIncomes(month, viewYear)));
    const spending = summarizeMonthlyExpenses(getMonthExpenses(month, viewYear));
    return { incomeCents, ...spending, balanceCents:incomeCents - spending.totalCents };
  });
  const total = { incomeCents:0, totalCents:0, fixedCents:0, variableCents:0, balanceCents:0 };
  for (const row of annualRows) for (const field of Object.keys(total)) total[field] += row[field];
  renderAnnualMetrics(total);
  document.getElementById('annual-body').innerHTML = `
    <div class="annual-month-table"><table aria-label="Resumo por mês de ${viewYear}">
      <thead><tr><th scope="col">Mês</th>${annualColumns.map(([label]) => `<th scope="col" class="table-number">${label}</th>`).join('')}</tr></thead>
      <tbody>${annualRows.map((row, month) => annualTableRow(MONTHS[month], row, month)).join('')}</tbody>
      <tfoot>${annualTableRow('Total do ano', total)}</tfoot>
    </table></div>
    <div class="annual-mobile-months">${annualRows.map((row, month) => `
      <details id="annual-card-${month}" data-annual-month="${month}"${month === annualSelectedMonth ? ' open' : ''}>
        <summary aria-label="${MONTHS[month]}, saldo ${annualMoney(row.balanceCents)}">${MONTHS[month]}
          <span class="annual-month-balance mono ${annualTone(row.balanceCents)}">${annualMoney(row.balanceCents)}</span>
        </summary>${annualMonthFields(row, false)}
      </details>`).join('')}
      <div class="annual-mobile-total"><strong>Total do ano</strong>${annualMonthFields(total)}</div>
    </div>`;
  renderAnnualChart();
}

// ============================================================
// SETTINGS TAB
// ============================================================
function renderSettings() {
  // Categories
  const catList = document.getElementById('categories-list');
  catList.innerHTML = CATEGORIES.length
    ? CATEGORIES.map((c, index) => `
        <div class="settings-item">
          <div class="left">
            <span class="color-swatch" style="background:${getCategoryColor(c.name)}"></span>
            <span>${esc(c.name)}</span>
          </div>
          <div class="category-actions">
            <button class="btn-icon" id="category-${c.id}-up" aria-label="Subir ${esc(c.name)}" title="Subir" data-app-click="move-category" data-app-value="${esc(c.id)}" data-app-direction="-1" ${reorderingCategories || index === 0 ? 'disabled' : ''}>↑</button>
            <button class="btn-icon" id="category-${c.id}-down" aria-label="Descer ${esc(c.name)}" title="Descer" data-app-click="move-category" data-app-value="${esc(c.id)}" data-app-direction="1" ${reorderingCategories || index === CATEGORIES.length - 1 ? 'disabled' : ''}>↓</button>
            <button class="btn-icon" aria-label="Excluir ${esc(c.name)}" data-app-click="delete-category" data-app-value="${esc(c.id)}" ${reorderingCategories ? 'disabled' : ''}>🗑️</button>
          </div>
        </div>
      `).join('')
    : '<div style="padding:12px 18px;color:var(--text3);font-size:13px">Nenhuma categoria</div>';

  // Income types
  const itList = document.getElementById('income-types-list');
  itList.innerHTML = INCOME_TYPES.length
    ? INCOME_TYPES.map(t => `
        <div class="settings-item">
          <div class="left">
            <span class="badge ${t.behavior === 'recurring' ? 'badge-green' : 'badge-yellow'}">${t.behavior === 'recurring' ? 'Recorrente' : 'Eventual'}</span>
            <span>${esc(t.label)}</span>
          </div>
          ${t.deletable ? `<button class="btn-icon" aria-label="Excluir ${esc(t.label)}" data-app-click="delete-income-type" data-app-value="${esc(t.id)}">🗑️</button>` : '<span style="font-size:11px;color:var(--text3)">padrão</span>'}
        </div>
      `).join('')
    : '<div style="padding:12px 18px;color:var(--text3);font-size:13px">Nenhum tipo</div>';
}

async function moveCategory(id, offset) {
  if (reorderingCategories) return;
  const position = CATEGORIES.findIndex(category => category.id === id);
  if (position === -1 || !CATEGORIES[position + offset]) return;
  const order = [...CATEGORIES];
  [order[position], order[position + offset]] = [order[position + offset], order[position]];
  const version = sessionVersion;
  reorderingCategories = true;
  renderSettings();
  setSyncBadge('warn');
  try {
    await API.reorderCategories(order.map(category => category.id));
    CATEGORIES = order;
    setSyncBadge('ok');
    showToast('Ordem das categorias salva');
  } catch (error) {
    if (error.name === 'AbortError') return;
    if (error.status === 409) {
      try { CATEGORIES = await API.getCategories(); } catch {}
    }
    if (version !== sessionVersion) return;
    setSyncBadge('error');
    showToast(error.message, 'error');
  } finally {
    if (version === sessionVersion) {
      reorderingCategories = false;
      renderSettings();
      const preferred = offset < 0 ? 'up' : 'down';
      const fallback = offset < 0 ? 'down' : 'up';
      const buttons = [preferred, fallback].map(direction => document.getElementById(`category-${id}-${direction}`));
      buttons.find(button => button && !button.disabled)?.focus({ preventScroll: true });
    }
  }
}

// ============================================================
// MODALS
// ============================================================
function openModal(id) {
  const dialog = document.getElementById(id);
  const error = dialog.querySelector('.dialog-error');
  if (error) error.textContent = '';
  if (!dialog.open) dialog.showModal();
}

function closeModal(id) {
  const dialog = document.getElementById(id);
  if (dialog.open) dialog.close('cancel');
}

let confirmationPending = false;
const pendingRemovals = new Set();

function confirmAction(title, message, action = 'Excluir') {
  if (confirmationPending) return Promise.resolve(false);
  const dialog = document.getElementById('modal-confirm');
  const version = sessionVersion;
  document.getElementById('modal-confirm-title').textContent = title;
  document.getElementById('modal-confirm-message').textContent = message;
  document.getElementById('modal-confirm-action').textContent = action;
  dialog.returnValue = '';
  openModal('modal-confirm');
  confirmationPending = true;
  return new Promise(resolve => {
    function finish(value) {
      dialog.removeEventListener('cancel', cancel);
      dialog.removeEventListener('submit', submit);
      dialog.removeEventListener('close', closed);
      confirmationPending = false;
      resolve(version === sessionVersion && value === 'confirm');
    }
    function dismiss(event, value) {
      event.preventDefault();
      finish(value);
      dialog.close(value);
    }
    function cancel(event) { dismiss(event, 'cancel'); }
    function submit(event) { dismiss(event, event.submitter?.value); }
    function closed() { if (!dialog.open) finish(dialog.returnValue); }
    dialog.addEventListener('cancel', cancel);
    dialog.addEventListener('submit', submit);
    dialog.addEventListener('close', closed);
  });
}

async function runConfirmedDeletion({ resource, id, title, message, success, focusId }, remove) {
  const key = `${sessionVersion}/${resource}/${id}`;
  if (pendingRemovals.has(key)) return;
  const trigger = document.activeElement;
  pendingRemovals.add(key);
  try {
    if (!await confirmAction(title, message)) return;
    setSyncBadge('warn');
    await remove();
    setSyncBadge('ok');
    showToast(success);
    render();
    if (trigger && !trigger.isConnected && document.activeElement === document.body) {
      document.getElementById(focusId)?.focus({ preventScroll: true });
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
    setSyncBadge('error');
    showToast(err.message, 'error');
  } finally {
    pendingRemovals.delete(key);
  }
}

// Expense modal
let expensePaymentDraft = null;
const maxExpenseAmountCents = 999_999_999_999;

function expenseField(id) {
  return document.getElementById(id);
}

function resetExpenseCardPanel() {
  showExpenseCardScreen('expense');
  expenseField('expense-card-save').disabled = false;
  expenseField('expense-card-name').value = '';
  expenseField('expense-card-error').textContent = '';
  setExpenseCardStatus('');
}

function parseExpenseAmount(text) {
  const raw = text.trim().replace(/^R\$\s*/i, '');
  const match = /^(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(raw) ?? /^(\d+)\.(\d{1,2})$/.exec(raw);
  if (!match) return null;
  const cents = Number(match[1].replaceAll('.', '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 && cents <= maxExpenseAmountCents ? cents : null;
}

function expenseInstallmentCount() {
  const parts = Number(expenseField('exp-installments').value);
  return Number.isInteger(parts) && parts >= 1 && parts <= 360 ? parts : null;
}

function expenseAmountCents(draft) {
  const cents = parseExpenseAmount(expenseField('exp-amount').value);
  if (cents === null || draft.amountMode !== 'installment') return cents;
  const parts = expenseInstallmentCount();
  const total = parts === null ? null : cents * parts;
  return total !== null && total <= maxExpenseAmountCents ? total : null;
}

function expenseInstallmentBreakdown(total, parts) {
  const regular = Math.floor(total / parts);
  const extra = total % parts;
  const charges = `${parts - extra} × ${fmtBRL(regular / 100)}`;
  return extra ? `${extra} × ${fmtBRL((regular + 1) / 100)} + ${charges}` : charges;
}

function changeExpenseAmountMode(mode, refresh = true) {
  const draft = expensePaymentDraft;
  if (!draft || mode === draft.amountMode) return;
  const amount = expenseField('exp-amount');
  const hint = expenseField('expense-amount-hint');
  const total = expenseAmountCents(draft);
  const parts = expenseInstallmentCount();
  const format = cents => (cents / 100).toFixed(2).replace('.', ',');
  hint.textContent = '';
  if (mode === 'installment') {
    draft.previousTotal = amount.value;
    const exact = total !== null && parts !== null && total % parts === 0;
    amount.value = exact ? format(total / parts) : '';
    if (total !== null && parts !== null && !exact) {
      hint.textContent = `O total de ${fmtBRL(total / 100)} tem parcelas com centavos diferentes. Digite o valor da fatura para recalcular.`;
    }
  } else {
    amount.value = total !== null ? format(total) : draft.previousTotal || '';
  }
  draft.amountMode = mode;
  expenseField('expense-mode-total').checked = mode === 'total';
  expenseField('expense-mode-installment').checked = mode === 'installment';
  if (refresh) syncExpensePayment();
}

function syncExpenseAmount(showInstallments) {
  const draft = expensePaymentDraft;
  const showModes = showInstallments && !draft.original;
  if (!showModes && draft.amountMode === 'installment') changeExpenseAmountMode('total', false);
  expenseField('expense-amount-modes').hidden = expenseField('expense-amount-modes').disabled = !showModes;
  const installmentMode = draft.amountMode === 'installment';
  expenseField('expense-amount-label').textContent = installmentMode ? 'Valor de uma parcela' : 'Valor total';
  const input = expenseField('exp-amount');
  const parts = expenseInstallmentCount();
  const total = expenseAmountCents(draft);
  const legacyMonthlyAmount = draft.original?.installments > 1 && !draft.original.spread_installments
    && parts === draft.original.installments;
  const insufficient = showInstallments && total !== null && parts !== null && total < parts
    && (!draft.original || draft.original.spread_installments || parts !== draft.original.installments);
  const parsed = parseExpenseAmount(input.value);
  const invalid = parsed === null || (installmentMode && parts !== null && total === null);
  const amountMessage = parsed !== null && invalid ? 'O total ultrapassa o limite permitido para um gasto.'
    : 'Informe um valor a partir de R$ 0,01, com até duas casas decimais.';
  input.setCustomValidity(insufficient ? 'O total precisa cobrir pelo menos R$ 0,01 por parcela.' : invalid ? amountMessage : '');
  const preview = expenseField('expense-installments-preview');
  preview.hidden = !showInstallments || legacyMonthlyAmount || total === null || parts === null || total < parts;
  if (!preview.hidden) {
    expenseField('expense-preview-total').textContent = fmtBRL(total / 100);
    expenseField('expense-preview-parts').textContent = expenseInstallmentBreakdown(total, parts);
  }
}

function setExpenseCardStatus(message) {
  for (const id of ['expense-card-status', 'expense-card-manager-status']) expenseField(id).textContent = message;
}

function cardPaymentMethod(method) {
  return method === 'credit' || method === 'debit';
}

function expensePaymentPayload() {
  const draft = expensePaymentDraft;
  if (!draft?.enabled) return {};
  const method = expenseField('exp-payment').value;
  const card = cardPaymentMethod(method) ? expenseField('exp-card').value || null : null;
  const description = method === 'other' ? expenseField('exp-payment-description').value.trim() || null : null;
  if (method && (draft.from || method !== draft.method || card !== draft.card || description !== draft.description)) {
    return { payment_method: method, card_id: card, payment_description: description };
  }
  return {};
}

function renderExpenseCardOptions(selected) {
  const draft = expensePaymentDraft;
  const select = expenseField('exp-card');
  const cards = (draft.cards ?? []).filter(card => !card.archived_at);
  const samePayment = expenseField('exp-payment').value === draft.method;
  const previous = draft.card && !draft.from && samePayment
    ? draft.cards?.find(card => card.id === draft.card) ?? draft.original?.payment_card : null;
  if (previous && !cards.some(card => card.id === previous.id)) cards.push(previous);
  select.replaceChildren(new Option('Selecione um cartão', ''), ...cards.map(card =>
    new Option(card.name + (card.archived_at ? ' (arquivado)' : ''), card.id)));
  select.value = cards.some(card => card.id === selected) ? selected : '';
}

function loadExpenseCards(draft) {
  if (draft.cards) return Promise.resolve();
  if (!draft.loading) {
    draft.loading = fetchExpenseCards(draft).finally(() => { draft.loading = null; });
  }
  return draft.loading;
}

async function fetchExpenseCards(draft) {
  setExpenseCardStatus('Carregando cartões…');
  try {
    const cards = await API.listExpenseCards();
    if (draft !== expensePaymentDraft) return;
    draft.cards = cards;
    const select = expenseField('exp-card');
    renderExpenseCardOptions(select.value || draft.card);
    renderExpenseCardList();
    setExpenseCardStatus('');
  } catch (error) {
    if (draft === expensePaymentDraft && error.name !== 'AbortError') setExpenseCardStatus(error.message);
  }
}

function syncExpensePayment() {
  const draft = expensePaymentDraft;
  if (!draft) return;
  if (!draft.enabled) {
    expenseField('expense-installments-field').hidden = expenseField('exp-installments').disabled = true;
    syncExpenseAmount(false);
    return;
  }
  const method = expenseField('exp-payment').value;
  const usesCard = cardPaymentMethod(method);
  const select = expenseField('exp-card');
  if (usesCard && draft.lastMethod !== method) renderExpenseCardOptions(select.value || draft.card);
  draft.lastMethod = method;
  expenseField('expense-card-field').hidden = expenseField('expense-card-panel').hidden = select.disabled = !usesCard;
  const existingCreditWithoutCard = draft.original && draft.method === 'credit' && !draft.card && !draft.from;
  select.required = usesCard && (draft.requireCard || !(method === 'credit' && existingCreditWithoutCard));
  expenseField('expense-other-payment').hidden = expenseField('exp-payment-description').disabled = method !== 'other';
  const installments = expenseField('exp-installments');
  const showInstallments = method === 'credit' && !expenseField('exp-fixed').checked && !draft.from && !draft.month;
  expenseField('expense-installments-field').hidden = installments.disabled = !showInstallments;
  syncExpenseAmount(showInstallments);
  if (usesCard) void loadExpenseCards(draft);
  else setExpenseCardStatus('');
}

function renderExpenseCardList() {
  if (expensePaymentDraft.editorCard) return;
  const list = expenseField('expense-card-list');
  list.innerHTML = (expensePaymentDraft.cards ?? []).map(card => {
    const id = esc(card.id);
    const name = esc(card.name);
    const archive = card.in_use ? 'archive' : 'remove';
    const action = (value, label) => `<button type="button" class="btn-sm${['archive','remove'].includes(value) ? ' expense-card-danger' : ''}" data-app-click="expense-card-${value}" data-app-value="${id}" aria-label="${label} ${name}">${label}</button>`;
    return `<li class="expense-card-row"><div><strong>${name}</strong><small class="field-help">${card.archived_at ? 'Arquivado' : card.in_use ? 'Usado em gastos' : 'Sem lançamentos'}</small></div>
      <div class="expense-card-actions">${card.archived_at ? action('restore', 'Reativar')
        : action('rename', 'Renomear') + action(archive, card.in_use ? 'Arquivar' : 'Remover')}</div></li>`;
  }).join('');
  if (!list.childElementCount) list.innerHTML = '<li class="field-help">Nenhum cartão cadastrado.</li>';
}

function showExpenseCardScreen(screen, focusTarget) {
  const draft = expensePaymentDraft;
  if (draft) draft.cardScreen = screen;
  expenseField('expense-form').hidden = screen !== 'expense';
  expenseField('expense-card-view').hidden = screen === 'expense';
  expenseField('expense-card-manager').hidden = expenseField('expense-card-manager-footer').hidden = screen !== 'manager';
  expenseField('expense-card-editor').hidden = expenseField('expense-card-editor-footer').hidden = screen !== 'editor';
  const title = screen === 'manager' ? 'Gerenciar cartões'
    : screen === 'editor' ? (draft?.editorCard ? 'Renomear cartão' : 'Cadastrar cartão') : draft?.title;
  if (title) expenseField('modal-expense-title').textContent = title;
  expenseField('expense-close').setAttribute('aria-label', screen === 'expense' ? 'Fechar' : 'Voltar');
  if (focusTarget?.isConnected) focusTarget.focus();
}

function openExpenseCardManager() {
  const draft = expensePaymentDraft;
  if (!draft || draft.savingCard) return;
  showExpenseCardScreen('manager', expenseField('expense-card-manager-add'));
  renderExpenseCardList();
  void loadExpenseCards(draft);
}

function backFromExpenseCards() {
  const draft = expensePaymentDraft;
  if (!draft || draft.cardScreen === 'expense') return false;
  if (draft.savingCard) return true;
  if (draft.cardScreen === 'editor') closeExpenseCardEditor();
  else showExpenseCardScreen('expense', expenseField('expense-card-manage'));
  return true;
}

function closeExpenseCardEditor(moveFocus = true) {
  const draft = expensePaymentDraft;
  if (!draft?.editorTrigger || draft.savingCard) return false;
  const trigger = draft.editorTrigger;
  draft.editorTrigger = draft.editorCard = null;
  showExpenseCardScreen(draft.editorOrigin, moveFocus ? trigger : null);
  return true;
}

function openExpenseCardEditor(id, trigger) {
  const draft = expensePaymentDraft;
  if (!draft || draft.savingCard) return;
  const card = (draft.cards ?? []).find(card => card.id === id);
  if (id && !card) return;
  const name = expenseField('expense-card-name');
  draft.editorOrigin = draft.cardScreen;
  draft.editorCard = card;
  draft.editorTrigger = trigger;
  name.value = card?.name ?? '';
  expenseField('expense-card-error').textContent = '';
  expenseField('expense-card-name-label').textContent = card ? 'Novo nome do cartão' : 'Nome do cartão';
  expenseField('expense-card-save').textContent = card ? 'Salvar nome' : 'Adicionar cartão';
  showExpenseCardScreen('editor', name);
  if (card) name.select();
}

function refreshExpenseCardViews() {
  invalidateAllCache();
  void reloadCurrentYear().then(render).catch(error => {
    if (error.name !== 'AbortError') setSyncBadge('warn');
  });
}

async function saveExpenseCardName() {
  const draft = expensePaymentDraft;
  if (!draft?.editorTrigger || draft.savingCard) return;
  const name = expenseField('expense-card-name');
  const message = expenseField('expense-card-error');
  const value = name.value.trim();
  if (!value) {
    message.textContent = 'Informe o nome do cartão.';
    name.focus();
    return;
  }
  const previous = draft.editorCard;
  const version = sessionVersion;
  const save = expenseField('expense-card-save');
  draft.savingCard = save.disabled = true;
  try {
    await loadExpenseCards(draft);
    if (draft !== expensePaymentDraft || version !== sessionVersion || !expenseField('modal-expense').open) return;
    const saved = await API.changeExpenseCard(previous?.id, previous ? 'PUT' : 'POST', { action: 'rename', name: value });
    if (version === sessionVersion && previous) refreshExpenseCardViews();
    if (draft !== expensePaymentDraft) return;
    draft.cards = (draft.cards ?? []).filter(card => card.id !== saved.id);
    draft.cards.push({ ...saved, in_use: previous?.in_use ?? false });
    draft.cards.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    draft.savingCard = false;
    closeExpenseCardEditor(false);
    const select = expenseField('exp-card');
    renderExpenseCardOptions(previous ? select.value : saved.id);
    renderExpenseCardList();
    if (previous) {
      expenseField('expense-card-list').querySelector(`[data-app-click="expense-card-rename"][data-app-value="${saved.id}"]`)?.focus();
    } else (draft.cardScreen === 'manager' ? expenseField('expense-card-manager-add') : select).focus();
    setExpenseCardStatus(previous ? 'Nome atualizado.' : 'Cartão adicionado e selecionado.');
  } catch (error) {
    if (draft === expensePaymentDraft && error.name !== 'AbortError') {
      message.textContent = error.status === 409 ? 'Já existe um cartão com esse nome.' : error.message;
      name.focus();
    }
  } finally {
    draft.savingCard = false;
    if (draft === expensePaymentDraft) save.disabled = false;
  }
}

async function manageExpenseCard(id, action) {
  const draft = expensePaymentDraft;
  const card = draft?.cards?.find(card => card.id === id);
  if (!card || draft.savingCard) return;
  const removing = action === 'remove';
  const archiving = action === 'archive';
  if (removing || archiving) {
    const label = removing ? 'Remover' : 'Arquivar';
    const accepted = await confirmAction(`${label} “${card.name}”?`,
      removing ? 'O cartão sai da sua lista.' : 'Os gastos que já usam este cartão continuam associados a ele.', `${label} cartão`);
    if (!accepted || draft !== expensePaymentDraft) return;
  }
  closeExpenseCardEditor(false);
  const version = sessionVersion;
  draft.savingCard = true;
  try {
    const updated = await API.changeExpenseCard(id, removing ? 'DELETE' : 'PUT', { action });
    if (version === sessionVersion) refreshExpenseCardViews();
    if (draft !== expensePaymentDraft) return;
    const select = expenseField('exp-card');
    const selected = select.value;
    draft.cards = removing ? draft.cards.filter(item => item.id !== id)
      : draft.cards.map(item => item.id === id ? { ...item, ...updated } : item);
    renderExpenseCardOptions(selected === id && (removing || archiving) && draft.card !== id ? '' : selected);
    renderExpenseCardList();
    expenseField('expense-card-manager-add').focus();
    setExpenseCardStatus(removing || archiving ? `Cartão ${removing ? 'removido' : 'arquivado'}.`
      + (!select.value && selected === id ? ' Escolha outro cartão para este gasto.' : '') : 'Cartão reativado.');
  } catch (error) {
    if (draft === expensePaymentDraft && error.name !== 'AbortError') {
      setExpenseCardStatus(error.status === 409 ? 'O cartão está em uso. Atualize a lista para arquivá-lo.' : error.message);
      draft.cards = null;
      await loadExpenseCards(draft);
      if (draft === expensePaymentDraft && draft.cards && error.status === 409) {
        setExpenseCardStatus('O cartão já está em uso. Você pode arquivá-lo.');
      }
    }
  } finally {
    draft.savingCard = false;
  }
}

function openExpenseModal(id, scope) {
  const original = expenses.find(expense => expense.id === id);
  if (original?.is_fixed && !scope) {
    showFixedScopeModal('edit', 'expense', id, original.name);
    return;
  }
  editingExpenseId = id || null;
  editingExpenseScope = scope ? { scope, month: viewMonth, year: viewYear } : null;
  const monthly = scope === 'month';
  const from = scope === 'from';
  const enabled = scope !== 'all';
  let projected = original;
  if (original && from) {
    projected = { ...original, ...projectExpensePayment(original, null, viewMonth, viewYear) };
  } else if (original && scope !== 'all' && !original.spread_installments) {
    projected = getMonthExpenses(viewMonth, viewYear).find(expense => expense.id === id) || original;
  }
  closeExpenseCardEditor(false);
  const initialMethod = projected ? paymentMethod(projected) : '';
  expensePaymentDraft = {
    enabled, from, month: monthly, original: projected || null,
    method: initialMethod === 'unknown' ? '' : initialMethod,
    card: projected?.card_id ?? null, description: projected?.payment_description ?? null,
    amountMode: 'total',
    title: from ? 'Alterar pagamento deste mês em diante'
      : monthly ? 'Editar gasto deste mês' : scope === 'all' ? 'Editar gasto fixo original' : id ? 'Editar gasto' : 'Novo gasto',
  };
  const draft = expensePaymentDraft;
  resetExpenseCardPanel();
  expenseField('expense-submit').disabled = false;
  for (const key of ['expense-main-fields', 'expense-amount-fields', 'expense-optional-fields']) {
    expenseField(key).hidden = expenseField(key).disabled = from;
  }
  expenseField('expense-base-fields').hidden = expenseField('expense-base-fields').disabled = monthly || from;
  expenseField('expense-payment-fields').hidden = expenseField('expense-payment-fields').disabled = !enabled;
  document.getElementById('expense-scope-help').hidden = !monthly;
  expenseField('expense-mode-total').checked = true;
  expenseField('expense-mode-installment').checked = false;
  expenseField('expense-amount-hint').textContent = '';
  expenseField('expense-payment-help').hidden = !from;
  expenseField('expense-payment-help').textContent = from
    ? `Válido a partir de ${MONTHS[viewMonth]}/${viewYear}. Os meses anteriores mantêm o pagamento registrado.` : '';

  const sel = document.getElementById('exp-category');
  sel.innerHTML = CATEGORIES.map(c => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');

  if (id) {
    // Use projected data (includes overrides) for the current view month
    const e = projected;
    if (e) {
      document.getElementById('exp-name').value         = e.name;
      document.getElementById('exp-amount').value       = String(e.amount);
      if (!CATEGORIES.some(category => category.name === e.category)) sel.add(new Option(e.category, e.category));
      sel.value = e.category;
      document.getElementById('exp-day').value          = e.day || '';
      document.getElementById('exp-installments').value = e.installments || 1;
      document.getElementById('exp-obs').value          = e.obs || '';
      document.getElementById('exp-fixed').checked      = e.is_fixed;
    }
  } else {
    document.getElementById('exp-name').value         = '';
    document.getElementById('exp-amount').value       = '';
    document.getElementById('exp-day').value          = '';
    document.getElementById('exp-installments').value = '1';
    document.getElementById('exp-obs').value          = '';
    document.getElementById('exp-fixed').checked      = false;
  }

  expenseField('exp-once').checked = !expenseField('exp-fixed').checked;
  const method = expenseField('exp-payment');
  method.value = draft.method;
  method.required = !id || from || Boolean(draft.method);
  if (method.options.length) method.options[0].text = id && !from ? 'Não informada' : 'Selecione uma forma de pagamento';
  expenseField('exp-payment-description').value = draft.description || '';
  renderExpenseCardOptions(draft.card);
  syncExpensePayment();
  if (!enabled) expenseField('exp-installments').disabled = true;
  document.getElementById('expense-extra-fields').open = Boolean(id &&
    (document.getElementById('exp-day').value || document.getElementById('exp-obs').value));
  resetExpenseValidation(document.querySelector('#modal-expense form'));
  openModal('modal-expense');
}

function resetExpenseValidation(form) {
  for (const invalid of form.querySelectorAll('[aria-invalid]')) {
    invalid.removeAttribute('aria-invalid');
    const descriptions = (invalid.getAttribute('aria-describedby') ?? '').split(' ').filter(id => id && id !== 'expense-form-error');
    if (descriptions.length) invalid.setAttribute('aria-describedby', descriptions.join(' '));
    else invalid.removeAttribute('aria-describedby');
  }
}

async function submitExpense(event) {
  event.preventDefault();
  const form = event.target;
  const draft = expensePaymentDraft;
  if (!draft || draft.savingExpense || draft.savingCard) return;
  resetExpenseValidation(form);
  syncExpensePayment();
  const invalid = Array.from(form.elements).find(control => control.willValidate && !control.validity.valid);
  if (invalid) {
    const messages = {
      'exp-name': 'Informe a descrição do gasto.',
      'exp-amount': invalid.validationMessage,
      'exp-category': 'Selecione uma categoria.',
      'exp-payment': 'Selecione uma forma de pagamento.',
      'exp-card': 'Selecione ou cadastre um cartão ativo.',
      'exp-installments': 'Informe um número inteiro de 1 a 360 parcelas.',
      'exp-day': 'Informe um dia de 1 a 31.',
    };
    const details = invalid.closest('details');
    if (details) details.open = true;
    const message = messages[invalid.id] || 'Revise o campo destacado.';
    expenseField('expense-form-error').textContent = message;
    invalid.setAttribute('aria-invalid', 'true');
    invalid.setAttribute('aria-describedby', `${invalid.getAttribute('aria-describedby') ?? ''} expense-form-error`.trim());
    invalid.focus();
    return;
  }
  form.querySelector('.dialog-error').textContent = '';
  const submit = form.querySelector('button[type="submit"]');
  draft.savingExpense = true;
  submit.disabled = true;
  try {
    await saveExpense(draft);
  } finally {
    draft.savingExpense = false;
    if (draft === expensePaymentDraft) submit.disabled = false;
  }
}

async function saveExpense(draft) {
  const period = editingExpenseScope;
  const payment = expensePaymentPayload();
  if (period?.scope === 'from') {
    setSyncBadge('warn');
    try {
      await API.saveExpensePaymentFrom({ expense_id: editingExpenseId, month: period.month, year: period.year, ...payment });
      invalidateAllCache();
      await finishExpenseSave(draft, 'Forma de pagamento atualizada');
    } catch (err) {
      if (err.name === 'AbortError') return;
      await showExpenseSaveError(err, draft);
    }
    return;
  }
  const name         = document.getElementById('exp-name').value.trim();
  const amount       = expenseAmountCents(draft) / 100;
  const category     = document.getElementById('exp-category').value;
  const day          = parseInt(document.getElementById('exp-day').value) || null;
  const installmentInput = document.getElementById('exp-installments');
  const draftParts = Number(installmentInput.value) || 1;
  const originalParts = draft.original?.installments || 1;
  const switchingToSinglePayment = draft.original?.payment_method === 'credit' && originalParts > 1 && draftParts === 1;
  const installments = installmentInput.disabled && !switchingToSinglePayment ? originalParts : draftParts;
  const obs          = document.getElementById('exp-obs').value.trim();
  const is_fixed     = document.getElementById('exp-fixed').checked;

  if (!name || !Number.isFinite(amount) || amount <= 0 || !category) {
    showToast('Preencha nome, valor e categoria', 'error');
    return;
  }
  if (draft.original?.payment_method === 'credit' && installments > 1
    && payment.payment_method && payment.payment_method !== 'credit') {
    showToast('Para trocar o pagamento, volte ao crédito e ajuste a compra para uma parcela.', 'error');
    expenseField('exp-payment').focus();
    return;
  }

  if (editingExpenseId) {
    const id = editingExpenseId;
    const original = expenses.find(expense => expense.id === id);
    setSyncBadge('warn');
    try {
      if (period?.scope === 'month') {
        await API.addExpenseOverride({
          expense_id: id, month: period.month, year: period.year,
          name: name === original.name ? null : name,
          amount: toCents(amount) === toCents(original.amount) ? null : amount,
          category: category === original.category ? null : category,
          day: day === original.day ? null : day,
          obs: obs === (original.obs ?? '') ? null : obs,
          ...payment,
        });
        invalidateCache(period.year);
      } else {
        await API.updateExpense(id, { name, amount, category, is_fixed, installments, day, obs, ...payment });
        invalidateAllCache();
      }
      await finishExpenseSave(draft, 'Gasto atualizado');
    } catch (err) {
      if (err.name === 'AbortError') return;
      await showExpenseSaveError(err, draft);
    }
  } else {
    const year = viewYear;
    setSyncBadge('warn');
    try {
      const parts = installmentInput.disabled ? 1 : installments;
      await API.addExpense({ name, amount, category, is_fixed, installments: parts, day, obs, month: viewMonth, year, ...payment });
      if (is_fixed || parts > 1) invalidateAllCache();
      else invalidateCache(year);
      await finishExpenseSave(draft, 'Gasto adicionado');
    } catch (err) {
      if (err.name === 'AbortError') return;
      await showExpenseSaveError(err, draft);
    }
  }
}

async function finishExpenseSave(draft, message) {
  if (draft === expensePaymentDraft) {
    await finishCashflowSave('modal-expense', message);
  } else {
    await reloadCurrentYear();
    setSyncBadge('ok');
    render();
  }
}

async function showExpenseSaveError(error, draft) {
  if (draft !== expensePaymentDraft) return;
  setSyncBadge('error');
  if (error.code !== 'expense_card_unavailable') {
    showToast(error.message, 'error');
    return;
  }
  draft.cards = null;
  draft.requireCard = true;
  await loadExpenseCards(draft);
  if (draft !== expensePaymentDraft) return;
  expenseField('exp-card').value = '';
  syncExpensePayment();
  setExpenseCardStatus(error.message);
  expenseField('exp-card').focus();
}

async function deleteExpense(id) {
  const expense = expenses.find(e => e.id === id);
  if (!expense) return;
  if (expense.is_fixed) {
    showFixedScopeModal('delete', 'expense', id, expense.name, null);
    return;
  }
  await runConfirmedDeletion({
    resource: 'expense', id, title: expense.spread_installments ? 'Excluir compra parcelada?' : 'Excluir gasto?',
    message: expense.spread_installments
      ? `A compra “${expense.name}” e todas as parcelas serão removidas.`
      : `O gasto “${expense.name}” será removido.`,
    success: 'Gasto excluído', focusId: 'add-expense',
  }, async () => {
    await API.deleteExpense(id);
    expenses = expenses.filter(e => e.id !== id);
    invalidateAllCache();
  });
}

// Income modal
function openIncomeModal(id, scope) {
  const original = incomes.find(income => income.id === id);
  const originalType = INCOME_TYPES.find(type => type.id === original?.type_id);
  if (originalType?.behavior === 'recurring' && !scope) {
    showFixedScopeModal('edit', 'income', id, original.name);
    return;
  }
  editingIncomeId = id || null;
  editingIncomeScope = scope ? { scope, month: viewMonth, year: viewYear } : null;
  document.getElementById('modal-income-title').textContent =
    scope === 'month' ? 'Editar receita deste mês' : scope === 'all' ? 'Editar receita recorrente original' : id ? 'Editar receita' : 'Nova receita';
  document.getElementById('income-type-field').hidden = scope === 'month';
  const sel = document.getElementById('inc-type');
  sel.innerHTML = INCOME_TYPES.map(t => `<option value="${t.id}">${esc(t.label)}</option>`).join('');

  if (id) {
    const i = scope === 'all' ? original : getMonthIncomes(viewMonth, viewYear).find(x => x.id === id) || original;
    if (i) {
      document.getElementById('inc-name').value   = i.name;
      document.getElementById('inc-amount').value = i.amount;
      if (!INCOME_TYPES.some(type => type.id === i.type_id)) sel.add(new Option(getIncomeTypeLabel(i.type_id), i.type_id));
      sel.value = i.type_id;
    }
  } else {
    document.getElementById('inc-name').value   = '';
    document.getElementById('inc-amount').value = '';
  }
  openModal('modal-income');
}

function saveIncome() {
  return saveModal('save-income', persistIncome);
}

async function saveModal(buttonId, persist) {
  const button = document.getElementById(buttonId);
  if (pendingModalSaves.has(button)) return;
  const request = {};
  pendingModalSaves.set(button, request);
  button.disabled = true;
  const label = button.textContent;
  button.textContent = 'Salvando…';
  try {
    await persist();
  } finally {
    if (pendingModalSaves.get(button) === request) {
      pendingModalSaves.delete(button);
      button.disabled = false;
      button.textContent = label;
    }
  }
}

async function finishCashflowSave(dialogId, message) {
  closeModal(dialogId);
  try {
    await reloadCurrentYear();
    setSyncBadge('ok');
    showToast(message);
    render();
  } catch (error) {
    if (error.name === 'AbortError') return;
    setSyncBadge('error');
    showToast(`${message}. Não foi possível atualizar a lista. Selecione o período novamente.`, 'error');
  }
}

async function persistIncome() {
  const name    = document.getElementById('inc-name').value.trim();
  const amount  = parseFloat(document.getElementById('inc-amount').value);
  const type_id = document.getElementById('inc-type').value;

  if (!name || !Number.isFinite(amount) || amount <= 0 || !type_id) {
    showToast('Preencha a descrição, um valor positivo e o tipo de receita.', 'error');
    document.getElementById(!name ? 'inc-name' : !Number.isFinite(amount) || amount <= 0 ? 'inc-amount' : 'inc-type').focus();
    return;
  }

  if (editingIncomeId) {
    const id = editingIncomeId;
    const period = editingIncomeScope;
    const original = incomes.find(income => income.id === id);
    setSyncBadge('warn');
    try {
      if (period?.scope === 'month') {
        await API.addIncomeOverride({
          income_id: id, month: period.month, year: period.year,
          name: name === original.name ? null : name,
          amount: toCents(amount) === toCents(original.amount) ? null : amount,
        });
        invalidateCache(period.year);
      } else {
        await API.updateIncome(id, { name, amount, type_id });
        invalidateAllCache();
      }
      await finishCashflowSave('modal-income', 'Receita atualizada');
    } catch (err) {
      if (err.name === 'AbortError') return;
      setSyncBadge('error');
      showToast(err.message, 'error');
    }
  } else {
    const year = viewYear;
    const month = viewMonth;
    const data = { name, amount, type_id, month, year };
    const signature = JSON.stringify(data);
    if (!incomeCreateKeys.has(signature)) incomeCreateKeys.set(signature, crypto.randomUUID());
    const request_key = incomeCreateKeys.get(signature);
    setSyncBadge('warn');
    try {
      await API.addIncome({ ...data, request_key });
    } catch (err) {
      if (err.name === 'AbortError') return;
      if (err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) incomeCreateKeys.delete(signature);
      setSyncBadge('error');
      showToast(err.message, 'error');
      return;
    }
    incomeCreateKeys.delete(signature);
    if (INCOME_TYPES.find(type => type.id === type_id)?.behavior === 'recurring') invalidateAllCache();
    else invalidateCache(year);
    await finishCashflowSave('modal-income', 'Receita adicionada');
  }
}

async function deleteIncome(id) {
  const income = incomes.find(i => i.id === id);
  if (!income) return;
  const type = INCOME_TYPES.find(t => String(t.id) === String(income.type_id));
  if (type?.behavior === 'recurring') {
    showFixedScopeModal('delete', 'income', id, income.name, null);
    return;
  }
  await runConfirmedDeletion({
    resource: 'income', id, title: 'Excluir receita?',
    message: `A receita “${income.name}” será removida.`,
    success: 'Receita excluída', focusId: 'add-income',
  }, async () => {
    await API.deleteIncome(id);
    incomes = incomes.filter(i => i.id !== id);
    invalidateCache(income.year);
  });
}

// Category modal
function openCategoryModal() {
  document.getElementById('cat-name').value  = '';
  document.getElementById('cat-color').value = '#6366f1';
  document.getElementById('cat-color-hex').textContent = '#6366f1';
  openModal('modal-category');
}

document.getElementById('cat-color').addEventListener('input', function() {
  document.getElementById('cat-color-hex').textContent = this.value;
});

function saveCategory() {
  return saveModal('save-category', persistCategory);
}

async function persistCategory() {
  if (reorderingCategories) return;
  const name  = document.getElementById('cat-name').value.trim();
  const color = document.getElementById('cat-color').value;
  if (!name) {
    showToast('Informe o nome da categoria.', 'error');
    document.getElementById('cat-name').focus();
    return;
  }
  setSyncBadge('warn');
  try {
    const cat = await API.addCategory({ name, color });
    CATEGORIES.push(cat);
    setSyncBadge('ok');
    showToast('Categoria criada');
    closeModal('modal-category');
    renderSettings();
  } catch (err) {
    if (err.name === 'AbortError') return;
    setSyncBadge('error');
    showToast(err.message, 'error');
  }
}

async function deleteCategory(id) {
  if (reorderingCategories) return;
  const category = CATEGORIES.find(item => item.id === id);
  if (!category) return;
  await runConfirmedDeletion({
    resource: 'category', id, title: 'Excluir categoria?',
    message: `A categoria “${category.name}” será removida das opções de cadastro.`,
    success: 'Categoria excluída', focusId: 'add-category',
  }, async () => {
    await API.deleteCategory(id);
    CATEGORIES = CATEGORIES.filter(c => c.id !== id);
  });
}

// Income type modal
function openIncomeTypeModal() {
  document.getElementById('it-label').value    = '';
  document.getElementById('it-behavior').value = 'recurring';
  openModal('modal-income-type');
}

function saveIncomeType() {
  return saveModal('save-income-type', persistIncomeType);
}

async function persistIncomeType() {
  const label    = document.getElementById('it-label').value.trim();
  const behavior = document.getElementById('it-behavior').value;
  if (!label) {
    showToast('Informe o nome do tipo de receita.', 'error');
    document.getElementById('it-label').focus();
    return;
  }
  setSyncBadge('warn');
  try {
    const it = await API.addIncomeType({ label, behavior });
    INCOME_TYPES.push(it);
    setSyncBadge('ok');
    showToast('Tipo de receita criado');
    closeModal('modal-income-type');
    renderSettings();
  } catch (err) {
    if (err.name === 'AbortError') return;
    setSyncBadge('error');
    showToast(err.message, 'error');
  }
}

async function deleteIncomeType(id) {
  const type = INCOME_TYPES.find(item => item.id === id);
  if (!type?.deletable) return;
  await runConfirmedDeletion({
    resource: 'income-type', id, title: 'Excluir tipo de receita?',
    message: `O tipo “${type.label}” será removido das opções de cadastro.`,
    success: 'Tipo excluído', focusId: 'add-income-type',
  }, async () => {
    await API.deleteIncomeType(id);
    INCOME_TYPES = INCOME_TYPES.filter(t => t.id !== id);
  });
}

// ============================================================
// FIXED SCOPE MODAL (gastos/receitas fixos)
// ============================================================
function showFixedScopeModal(action, type, id, name) {
  fixedScopeCtx = { action, type, id, month: viewMonth, year: viewYear };
  const noun = type === 'expense' ? 'gasto' : 'receita';
  const verb = action === 'delete' ? 'Excluir' : 'Editar';
  const paymentScopes = action === 'edit' && type === 'expense';
  document.getElementById('modal-fixed-scope-from').hidden = !paymentScopes;
  document.getElementById('modal-fixed-scope-title').textContent = `${verb} ${noun} fixo`;
  document.getElementById('modal-fixed-scope-msg').textContent =
    action === 'delete'
      ? `Como deseja excluir "${name}"?`
    : `Qual período você quer editar para “${name}”?`;
  document.getElementById('modal-fixed-scope-month-label').textContent =
    paymentScopes ? 'Só neste mês' : `Apenas ${MONTHS[viewMonth]}/${viewYear}`;
  document.getElementById('modal-fixed-scope-all-help').textContent = action === 'delete'
    ? 'Remove o registro dos meses em que ele aparece.'
    : paymentScopes ? 'Edita os dados do cadastro original. Para mudar o pagamento, escolha um mês.'
      : 'Abre o lançamento original. Alterações já feitas em meses específicos são preservadas.';
  const submit = document.getElementById('modal-fixed-scope-action');
  submit.className = action === 'delete' ? 'btn-danger' : 'btn-primary';
  submit.textContent = action === 'delete' ? 'Excluir' : 'Continuar para edição';
  document.querySelector('input[name="fixed-scope"][value="month"]').checked = true;
  openModal('modal-fixed-scope');
}

async function confirmFixedScope() {
  if (!fixedScopeCtx || !document.getElementById('modal-fixed-scope').open) return;
  const scope = document.querySelector('input[name="fixed-scope"]:checked').value;
  const { action, type, id, month, year } = fixedScopeCtx;
  fixedScopeCtx = null;
  closeModal('modal-fixed-scope');
  if (action === 'edit') {
    if (type === 'expense') openExpenseModal(id, scope);
    else openIncomeModal(id, scope);
    return;
  }
  setSyncBadge('warn');

  try {
    if (scope === 'month') {
      if (type === 'expense') {
        await API.addExpenseException({ expense_id: id, month, year });
      } else {
        await API.addIncomeException({ income_id: id, month, year });
      }
      invalidateCache(year);
    } else {
      if (type === 'expense') {
        await API.deleteExpense(id);
        expenses = expenses.filter(e => e.id !== id);
      } else {
        await API.deleteIncome(id);
        incomes = incomes.filter(i => i.id !== id);
      }
      invalidateAllCache();
    }
    await reloadCurrentYear();
    setSyncBadge('ok');
    showToast(type === 'expense' ? 'Gasto excluído' : 'Receita excluída');
    render();
  } catch (err) {
    if (err.name === 'AbortError') return;
    setSyncBadge('error');
    showToast(err.message, 'error');
  }
}

// ============================================================
// CACHE HELPERS
// ============================================================
function invalidateCache(year) {
  delete yearCache[year];
  yearRequests.delete(year);
  dashboardHistoryYears.delete(year);
}

function invalidateAllCache() {
  yearCache = {};
  yearRequests.clear();
  dashboardHistoryYears.clear();
}

async function reloadCurrentYear() {
  const version = sessionVersion;
  const year = viewYear;
  const snapshot = await loadYearData(year);
  ensureCurrentSession(version);
  if (year === viewYear) applyYearData(snapshot);
}

// ============================================================
// UTILITIES
// ============================================================
function esc(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function catBadge(name) {
  const color = getCategoryColor(name);
  return `<span class="badge badge-gray">
    <span class="badge-dot" style="background:${color}"></span>${esc(name)}
  </span>`;
}

// ============================================================
// BOOT
// ============================================================
document.getElementById('dashboard-categories').addEventListener('click', handleDashboardCategoryClick);
document.getElementById('dashboard-history').addEventListener('click', event => {
  const retry = event.target.closest('[data-retry-history]');
  if (!retry) return;
  dashboardHistoryYears.delete(Number(retry.dataset.retryHistory));
  renderDashboardHistory();
});
try {
  localStorage.removeItem('token');
  localStorage.removeItem('userEmail');
} catch {}
window.addEventListener('storage', event => {
  if (event.key === sessionStorageKey) void refreshSession(true);
});
window.addEventListener('pagehide', () => {
  document.documentElement.classList.add('session-check');
  clearSessionState();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) void refreshSession(true);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) document.documentElement.classList.add('session-check');
  else void refreshSession();
});
