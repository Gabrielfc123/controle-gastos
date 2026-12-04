const { invalid, requireText, requireUuid, sendError } = require('./validate');

const methods = new Set(['pix', 'credit', 'debit', 'cash', 'boleto', 'transfer', 'other']);
const paymentColumns = 'payment_method,payment_description,card_id';

function paymentChanges(body) {
  const { payment_method: method, payment_description: description, card_id: card } = body;
  if (method === undefined && description === undefined && card === undefined) return {};
  if (!methods.has(method)) throw invalid('Selecione uma forma de pagamento válida');
  const usesCard = method === 'credit' || method === 'debit';
  if (usesCard && !card) throw invalid('Selecione um cartão');
  if ((!usesCard && card != null) || (method !== 'other' && description != null)) {
    throw invalid('Revise os detalhes da forma de pagamento');
  }
  return {
    payment_method: method,
    payment_description: method === 'other' && description != null
      ? requireText(description, 'Forma de pagamento', 80, true) || null : null,
    card_id: usesCard ? requireUuid(card, 'Cartão') : null,
  };
}

function sendExpensePaymentError(res, error) {
  if ((error.code === '23503' && error.message === 'Cartão não encontrado')
    || (error.code === '23514' && error.message === 'O cartão está arquivado')) {
    return res.status(409).json({ code: 'expense_card_unavailable', error: 'O cartão ficou indisponível. Escolha outro cartão.' });
  }
  return sendError(res, error);
}

module.exports = { paymentChanges, paymentColumns, sendExpensePaymentError };
