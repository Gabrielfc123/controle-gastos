const {
  invalid, requireText, requirePositiveNumber, requireInteger, requireBoolean, requireValidMonth, requireValidYear,
} = require('./validate');
const { paymentChanges } = require('./expense-payments');

const fields = {
  name: value => requireText(value, 'name', 150),
  amount: value => requirePositiveNumber(value, 'amount'),
  category: value => requireText(value, 'category', 100),
  is_fixed: value => requireBoolean(value, 'is_fixed'),
  is_credit: value => requireBoolean(value, 'is_credit'),
  installments: value => requireInteger(value, 'installments', 1, 360),
  day: value => value == null ? null : requireInteger(value, 'day', 1, 31),
  month: requireValidMonth,
  year: requireValidYear,
  obs: value => requireText(value, 'obs', 1000, true),
};

function expenseChanges(body, previous) {
  const changes = {};
  for (const [key, validate] of Object.entries(fields)) {
    if (body[key] !== undefined) changes[key] = validate(body[key]);
  }

  const effective = { installments: 1, is_fixed: false, ...previous, ...changes };
  const installmentsChanged = changes.installments !== undefined && changes.installments !== previous?.installments;
  const payment = paymentChanges(body);
  if (payment.payment_method) {
    if (previous?.is_fixed) throw invalid('Escolha o mês a partir do qual o pagamento muda');
    changes.is_credit = payment.payment_method === 'credit';
    Object.assign(changes, payment);
  }
  if ((!previous || installmentsChanged || (payment.payment_method && previous.payment_method === 'credit'))
    && effective.installments > 1) {
    const method = payment.payment_method ?? previous?.payment_method;
    if (method && method !== 'credit') throw invalid('Parcelas estão disponíveis para gastos avulsos no crédito');
  }
  if (!previous || installmentsChanged) {
    if (effective.is_fixed && effective.installments > 1) throw invalid('Escolha gasto fixo ou parcelamento');
    if (effective.installments > 1 || previous?.spread_installments) {
      changes.spread_installments = effective.installments > 1;
    }
  }

  if (changes.spread_installments ?? previous?.spread_installments) {
    if (effective.is_fixed) throw invalid('Escolha gasto fixo ou parcelamento');
    if (Math.round(Number(effective.amount) * 100) < effective.installments) {
      throw invalid('O valor total deve cobrir pelo menos R$ 0,01 por parcela');
    }
  }
  return changes;
}

module.exports = { expenseChanges, expenseFields: fields };
