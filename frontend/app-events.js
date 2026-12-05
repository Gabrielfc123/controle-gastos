'use strict';

let pendingInvestmentAssets;

function loadInvestmentAsset(element, url) {
  return new Promise((resolve, reject) => {
    element.addEventListener('load', resolve, { once:true });
    element.addEventListener('error', () => {
      element.remove();
      reject(new Error('Falha ao carregar investimentos.'));
    }, { once:true });
    if (element.tagName === 'SCRIPT') element.src = url;
    else element.href = url;
    document.head.append(element);
  });
}

function ensureInvestmentAssets() {
  if (!pendingInvestmentAssets) {
    pendingInvestmentAssets = (async () => {
      if (!document.getElementById('investments-style')) {
        const style = document.createElement('link');
        style.id = 'investments-style';
        style.rel = 'stylesheet';
        await loadInvestmentAsset(style, '/investments.css');
      }
      if (!window.Investments) await loadInvestmentAsset(document.createElement('script'), '/investments.js');
    })().catch(error => {
      pendingInvestmentAssets = null;
      throw error;
    });
  }
  return pendingInvestmentAssets;
}

async function showInvestments() {
  const version = sessionVersion;
  const root = document.getElementById('investments-root');
  if (!window.Investments && !root.firstElementChild) {
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = 'Carregando investimentos…';
    root.replaceChildren(status);
  }
  try {
    await ensureInvestmentAssets();
    if (version === sessionVersion && currentTab === 'investments' && activeUserId) await window.Investments.show();
  } catch {
    if (version !== sessionVersion || currentTab !== 'investments') return;
    const message = document.createElement('p');
    message.setAttribute('role', 'alert');
    message.textContent = 'Falha ao carregar investimentos.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn-sm';
    retry.dataset.appClick = 'retry-investments';
    retry.textContent = 'Tentar novamente';
    root.replaceChildren(message, retry);
  }
}

const appClickActions = {
  logout: () => API.logout(),
  'clear-expense-filters': () => clearExpenseFilters(),
  'confirm-fixed-scope': () => confirmFixedScope(),
  'go-today': () => goToday(),
  'new-category': () => openCategoryModal(),
  'new-income-type': () => openIncomeTypeModal(),
  'new-expense': () => openExpenseModal(),
  'expense-card-add': (value, trigger) => openExpenseCardEditor(null, trigger),
  'expense-close': () => { if (!backFromExpenseCards()) closeModal('modal-expense'); },
  'expense-card-back': () => backFromExpenseCards(),
  'expense-card-manage': () => openExpenseCardManager(),
  'expense-card-rename': (id, trigger) => openExpenseCardEditor(id, trigger),
  'expense-card-cancel': () => closeExpenseCardEditor(),
  'expense-card-save': () => saveExpenseCardName(),
  'expense-card-remove': id => manageExpenseCard(id, 'remove'),
  'expense-card-archive': id => manageExpenseCard(id, 'archive'),
  'expense-card-restore': id => manageExpenseCard(id, 'restore'),
  'new-income': () => openIncomeModal(),
  'forgot-password': () => openForgotPassword(),
  'save-category': () => saveCategory(),
  'save-income': () => saveIncome(),
  'save-income-type': () => saveIncomeType(),
  'toggle-sort': () => setExpenseSort(expenseSort.key),
  tab: value => switchTab(value),
  'close-modal': value => closeModal(value),
  'delete-category': value => deleteCategory(value),
  'delete-expense': value => deleteExpense(value),
  'delete-income': value => deleteIncome(value),
  'delete-income-type': value => deleteIncomeType(value),
  'expense-details': value => openExpenseDetails(value),
  'edit-expense': value => openExpenseModal(value),
  'edit-income': value => openIncomeModal(value),
  'auth-form': value => toggleAuthForm(value),
  month: value => changeMonth(Number(value)),
  'move-category': (value, element) => moveCategory(value, Number(element.dataset.appDirection)),
  'sort-expenses': value => setExpenseSort(value, undefined, true),
  'retry-investments': () => showInvestments(),
  'annual-year-step': value => stepAnnualYear(Number(value)),
  'annual-month': value => chooseAnnualMonth(Number(value)),
  'annual-semester': value => chooseAnnualSemester(Number(value)),
  'annual-jump': () => jumpAnnualMonth(),
};

const appSubmitActions = {
  'forgot-password': handleForgotPassword,
  login: handleLogin,
  register: handleRegister,
  'reset-password': handleResetPassword,
  expense: submitExpense,
};

function handleAppField(event) {
  const source = event.target.closest('[data-app-' + event.type + ']');
  const action = source?.dataset[event.type === 'input' ? 'appInput' : 'appChange'];
  if (action === 'registration-confirmation') clearRegistrationConfirmationError(event.target);
  if (action === 'expense-filters') renderExpensesTab();
  if (action === 'expense-payment') {
    if (event.type === 'input') expenseField('expense-amount-hint').textContent = '';
    expenseField('expense-form-error').textContent = '';
    syncExpensePayment();
  }
  if (action === 'expense-amount-mode') changeExpenseAmountMode(source.value);
  if (action === 'select-expense-sort') setExpenseSort(source.value);
  if (action === 'annual-year') changeAnnualYear(Number(source.value));
}

document.addEventListener('click', event => {
  const trigger = event.target.closest('[data-app-click]');
  const action = trigger?.dataset.appClick;
  if (!Object.hasOwn(appClickActions, action)) return;
  event.preventDefault();
  appClickActions[action](trigger.dataset.appValue, trigger);
});
document.addEventListener('submit', event => {
  const action = event.target.dataset.appSubmit;
  if (!Object.hasOwn(appSubmitActions, action)) return;
  appSubmitActions[action](event);
});
document.addEventListener('input', handleAppField);
document.addEventListener('change', handleAppField);

const expenseDialog = document.getElementById('modal-expense');
expenseDialog.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.key === 'Enter' && event.target.id === 'expense-card-name') {
    event.preventDefault();
    void saveExpenseCardName();
  }
  if (event.key === 'Escape' && (event.repeat || backFromExpenseCards())) event.preventDefault();
});
expenseDialog.addEventListener('cancel', event => {
  if (backFromExpenseCards()) event.preventDefault();
});
expenseDialog.addEventListener('close', () => {
  if (expenseDialog.open) return;
  resetExpenseCardPanel();
  expensePaymentDraft = null;
});

if (!openRecoveryLink()) bootApp();
