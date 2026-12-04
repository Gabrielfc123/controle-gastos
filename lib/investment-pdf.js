const { createHash } = require('node:crypto');
const { MAX_CENTS, MAX_REPORT_QUANTITY, MAX_REPORT_NAME, validInvestmentYear } = require('./investments');

const MAX_INVESTMENT_PDF_BYTES = 1024 * 1024;
const MAX_PAGES = 40;
const MAX_PAGE_ITEMS = 16000;
const MAX_REPORT_ITEMS = 48000;
const MAX_REPORT_TEXT = 1500000;
const TITLE = 'relatorio mensal consolidado';
const EMPTY = 'voce nao possui dados disponiveis no periodo selecionado.';
const POSITIONS = 'posicao';
const INCOME = 'proventos recebidos';
const REIMBURSEMENTS = 'reembolsos de emprestimos de ativos';
const TRADES = 'negociacao';
const TRADE_SUMMARY = 'resumo dos negocios no periodo';
const TRADE_NOTE = 'contempla apenas os valores de investimentos em renda variavel como acoes, bdrs, etfs, fiis e derivativos.';
const MONTHS = 'janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro'.split(' ');
const TICKER = /^[A-Z][A-Z0-9]{3}\d{1,2}$/;

// The B3 report uses different column boundaries for each table, in A4 points.
// Its quantity or date column stays on a single baseline when other cells wrap.
const TABLES = {
  'posicao - acoes': {
    kind: 'Ações', edges: [146, 178, 320, 388, 490],
    header: ['produto', 'tipo', 'instituicao', 'quantidade', 'preco de fechamento', 'valor atualizado'],
    anchor: 3,
  },
  'posicao - cdb - certificado de deposito bancario': {
    kind: 'Renda fixa', edges: [186, 259, 320, 383, 490],
    header: ['produto', 'instituicao', 'vencimento', 'quantidade', 'preco unitario atualizado', 'valor atualizado'],
    anchor: 3,
  },
  'posicao - fii - fundo de investimento imobiliario': {
    kind: 'FIIs', edges: [248, 284, 388, 452, 515],
    header: ['produto', 'tipo', 'instituicao', 'quantidade', 'preco de fechamento', 'valor atualizado'],
    anchor: 3,
  },
  [INCOME]: {
    edges: [237, 296, 353, 431, 487, 529],
    header: ['produto', 'pagamento', 'tipo de evento', 'instituicao', 'quantidade', 'preco unitario', 'valor liquido'],
    anchor: 1,
  },
  [TRADE_SUMMARY]: {
    edges: [77, 130, 261, 321, 377, 434, 496],
    header: ['codigo', 'periodo', 'instituicao', 'quantidade de compra', 'quantidade de venda', 'quantidade liquida', 'preco medio de compra', 'preco medio de venda'],
    anchor: 1,
  },
};

class InvestmentPdfError extends Error {
  constructor(message = 'O PDF não corresponde a um relatório mensal consolidado da B3 compatível.') {
    super(message);
    this.name = 'InvestmentPdfError';
    this.status = 422;
    this.statusCode = 422;
  }
}

function requireFormat(condition) {
  if (!condition) throw new InvestmentPdfError();
}

function normalized(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[–—]/g, '-').toLowerCase();
}

function collapse(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function groupLines(items) {
  const lines = [];
  for (const item of items.sort((a, b) => b.y - a.y || a.x - b.x)) {
    const last = lines.at(-1);
    if (last && last.y - item.y <= 1.3) {
      last.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x);
  return lines;
}

function textOf(items) {
  return collapse(items.map((item) => item.text).join(' '));
}

function lineText(line) {
  return line ? normalized(textOf(line.items)) : '';
}

function leftLine(line) {
  return line?.items[0].x < 48 ? lineText(line) : '';
}

async function extractPage(document, pageNumber, budget) {
  const page = await document.getPage(pageNumber);
  const [left, bottom, right, top] = page.view;
  requireFormat(page.rotate === 0 && Math.abs(right - left - 595) < 2 && Math.abs(top - bottom - 842) < 2);
  const reader = page.streamTextContent().getReader();
  const items = [];
  let count = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    count += value.items.length;
    budget.items += value.items.length;
    requireFormat(count <= MAX_PAGE_ITEMS && budget.items <= MAX_REPORT_ITEMS);
    for (const item of value.items) {
      const raw = item.str ?? '';
      budget.text += raw.length;
      requireFormat(raw.length <= 1200 && budget.text <= MAX_REPORT_TEXT);
      const text = collapse(raw);
      if (!text) continue;
      const x = item.transform[4] - left;
      const y = item.transform[5] - bottom;
      requireFormat(text.length <= 400 && Number.isFinite(x) && Number.isFinite(y));
      items.push({ text, x, y });
    }
  }
  page.cleanup();

  const lines = groupLines(items);
  const title = lines.shift();
  const footer = lines.pop();
  requireFormat(title?.y > 755 && leftLine(title) === TITLE);
  requireFormat(footer?.y < 48 && footer?.y > 15
    && lineText(footer) === 'acesse investidor.b3.com.br ' + pageNumber + '/' + document.numPages);
  return lines.map((line) => ({ ...line, pageNumber }));
}

function dateIso(value) {
  const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  requireFormat(parts);
  const [, d, m, y] = parts;
  const iso = [y, m, d].join('-');
  const date = new Date(iso + 'T00:00:00Z');
  requireFormat(validInvestmentYear(y) && Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === iso);
  return iso;
}

function inPeriod(date, period) {
  requireFormat(date.slice(0, 7) === period);
  return date;
}

function decimalParts(value, precision, signed = false) {
  const syntax = precision === 2
    ? /^(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})$/
    : /^(-?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,8}))?$/;
  const match = syntax.exec(value);
  requireFormat(match && value.length <= 30);
  const [sign, whole, fraction = ''] = precision === 2 ? ['', ...match.slice(1)] : match.slice(1);
  requireFormat(signed || !sign);
  return [sign, whole.replace(/\./g, ''), fraction];
}

function money(value, max = MAX_CENTS) {
  requireFormat(/^R\$\s*/.test(value));
  const [, whole, fraction] = decimalParts(value.replace(/^R\$\s*/, ''), 2);
  const cents = Number(whole + fraction);
  requireFormat(Number.isSafeInteger(cents) && cents <= max);
  return cents;
}

function quantity(value, signed = false) {
  const [sign, whole, fraction] = decimalParts(value, 8, signed);
  const encoded = BigInt(sign + whole + fraction.padEnd(8, '0'));
  const number = Number(sign + whole + '.' + fraction);
  requireFormat(Math.abs(number) < MAX_REPORT_QUANTITY + 1 && (!sign || number !== 0));
  // Compare the exact decimal persisted through JSON, including exponent notation for small quantities.
  const [mantissa, exponent = '0'] = JSON.stringify(number).split('e');
  const [integer, decimals = ''] = mantissa.split('.');
  const shift = 8 + Number(exponent) - decimals.length;
  requireFormat(shift >= 0 && BigInt(integer + decimals) * 10n ** BigInt(shift) === encoded);
  return { number, encoded };
}

function product(value, pattern = TICKER) {
  const match = /^(\S+)\s*-\s*(.+)$/.exec(value);
  requireFormat(match && pattern.test(match[1]));
  return { symbol: match[1], name: nonempty(match[2]) };
}

function nonempty(value) {
  requireFormat(value && Array.from(value).length <= MAX_REPORT_NAME && !value.includes('\0') && /[\p{L}\p{N}]/u.test(value));
  return value;
}

function columnFor(item, edges) {
  const index = edges.findIndex((edge) => item.x < edge);
  return index === -1 ? edges.length : index;
}

function readColumns(items, edges) {
  const columns = Array.from({ length: edges.length + 1 }, () => []);
  for (const item of items) columns[columnFor(item, edges)].push(item);
  return columns.map(textOf);
}

function readPosition(cells, kind) {
  const bond = kind === 'Renda fixa';
  const [asset, second, third, amount, price, total] = cells;
  const instrument = product(asset, bond ? /^CDB$/ : TICKER);
  if (!bond) {
    requireFormat(kind === 'FIIs' ? normalized(second) === 'cotas' : /^(?:ON|PN[A-Z]?|UNIT)$/i.test(second));
  }
  const institution = nonempty(bond ? second : third);
  const detail = bond ? { maturity: dateIso(third) } : {};
  money(price, Number.MAX_SAFE_INTEGER);
  return { ...instrument, kind, institution, quantity: quantity(amount).number, valueCents: money(total), ...detail };
}

function readIncome(cells, period) {
  const [asset, payment, type, institution, amount, price, total] = cells;
  requireFormat(/^[\p{L}][\p{L} .()/-]{0,79}$/u.test(type));
  money(price, Number.MAX_SAFE_INTEGER);
  return {
    ...product(asset), institution: nonempty(institution), date: inPeriod(dateIso(payment), period),
    type, quantity: quantity(amount).number, valueCents: money(total),
  };
}

function readTrade(cells, period) {
  const [originalCode, transactionDate, institution, purchased, sold, balance, buyPrice, sellPrice] = cells;
  const symbol = originalCode.replace(/F$/, '');
  requireFormat(TICKER.test(symbol));
  const buy = quantity(purchased);
  const sell = quantity(sold);
  requireFormat(buy.encoded - sell.encoded === quantity(balance, true).encoded);
  return {
    symbol, originalCode, institution: nonempty(institution), date: inPeriod(dateIso(transactionDate), period),
    buyQuantity: buy.number, sellQuantity: sell.number, buyPriceCents: money(buyPrice), sellPriceCents: money(sellPrice),
  };
}

function readTablePage(lines, table, readRow, hasTotal) {
  const header = [];
  let first = 0;
  while (first < lines.length && lines[0].y - lines[first].y <= 14) {
    header.push(...lines[first].items);
    first++;
  }
  requireFormat(readColumns(header, table.edges).map(normalized).every((cell, i) => cell === table.header[i]));
  let data = lines.slice(first);
  let reportedTotal;
  if (hasTotal) {
    const totalIndex = data.findIndex((line) => lineText(line) === 'total' && line.items[0].x >= 500);
    requireFormat(totalIndex > 0 && totalIndex < data.length - 1);
    const printed = data.slice(totalIndex + 1).flatMap((line) => line.items);
    requireFormat(printed.every((item) => item.x >= 490));
    reportedTotal = money(textOf(printed), Number.MAX_SAFE_INTEGER);
    data = data.slice(0, totalIndex);
  }

  const rows = data.filter((line) => line.items.some((item) => columnFor(item, table.edges) === table.anchor))
    .map((line) => ({ y: line.y, items: [] }));
  requireFormat(rows.length > 0);
  let nearest = 0;
  for (const line of data) {
    while (nearest + 1 < rows.length && Math.abs(rows[nearest + 1].y - line.y) < Math.abs(rows[nearest].y - line.y)) nearest++;
    requireFormat(Math.abs(rows[nearest].y - line.y) <= 17);
    rows[nearest].items.push(...line.items);
  }

  return { records: rows.map((row) => readRow(readColumns(row.items, table.edges))), reportedTotal };
}

function readTable(lines, table, readRow, hasTotal) {
  if (lines.length === 1 && leftLine(lines[0]) === EMPTY) return [];
  requireFormat(lines.length > 1);
  const pages = [];
  for (const line of lines) {
    const previous = pages.at(-1);
    if (previous?.[0].pageNumber === line.pageNumber) {
      previous.push(line);
    } else {
      requireFormat(!previous || line.pageNumber === previous[0].pageNumber + 1);
      pages.push([line]);
    }
  }

  const records = [];
  let reportedTotal;
  for (const [index, page] of pages.entries()) {
    const finalPage = index === pages.length - 1;
    const parsed = readTablePage(page, table, readRow, hasTotal && finalPage);
    records.push(...parsed.records);
    if (finalPage) reportedTotal = parsed.reportedTotal;
  }
  if (hasTotal) {
    const sum = records.reduce((total, record) => total + BigInt(record.valueCents), 0n);
    requireFormat(sum === BigInt(reportedTotal));
  }
  return records;
}

function expectLine(lines, expected) {
  requireFormat(leftLine(lines.shift()) === expected);
}

function takeTable(lines, isNextSection) {
  const end = lines.findIndex((line) => isNextSection(leftLine(line)));
  return lines.splice(0, end === -1 ? lines.length : end);
}

function positionKeys(positions) {
  const groups = new Map();
  for (const position of positions) {
    const identity = JSON.stringify([position.kind, position.symbol, normalized(position.institution),
      position.maturity ?? '', position.maturity ? normalized(position.name) : '']);
    const group = groups.get(identity) ?? [];
    group.push(position);
    groups.set(identity, group);
  }
  for (const [identity, group] of groups) {
    const hash = createHash('sha256').update(identity).digest('hex');
    group.sort((a, b) => a.quantity - b.quantity || a.valueCents - b.valueCents || a.name.localeCompare(b.name));
    group.forEach((position, index) => { position.key = hash + '-' + (index + 1); });
  }
  return positions;
}

function readReport(lines) {
  if (lines[0]?.pageNumber === 1 && lines[0].y > 730 && /\|\s*cpf\/cnpj:/i.test(lineText(lines[0]))) lines.shift();
  const periodLine = lines.shift();
  const periodParts = /^data:\s*(0[1-9]|1[0-2])\/(\d{4})$/.exec(leftLine(periodLine));
  requireFormat(periodLine?.pageNumber === 1 && periodParts && validInvestmentYear(periodParts[2]));
  const period = periodParts[2] + '-' + periodParts[1];
  const periodLabel = MONTHS[Number(periodParts[1]) - 1] + ' de ' + periodParts[2];

  expectLine(lines, POSITIONS);
  const positions = [];
  if (leftLine(lines[0]) === EMPTY) {
    lines.shift();
  } else {
    requireFormat(leftLine(lines[0]).startsWith('posicao - '));
    while (leftLine(lines[0]).startsWith('posicao - ')) {
      const title = leftLine(lines.shift());
      const table = TABLES[title];
      if (!table?.kind) throw new InvestmentPdfError('O relatório inclui uma classe de posição que o leitor ainda não reconhece.');
      const rows = takeTable(lines, (heading) => heading.startsWith('posicao - ') || heading === INCOME);
      positions.push(...readTable(rows, table, (cells) => readPosition(cells, table.kind), true));
    }
  }

  expectLine(lines, INCOME);
  expectLine(lines, INCOME + ' - ' + periodLabel);
  const income = readTable(takeTable(lines, (heading) => heading === REIMBURSEMENTS), TABLES[INCOME],
    (cells) => readIncome(cells, period), true);
  expectLine(lines, REIMBURSEMENTS);
  expectLine(lines, REIMBURSEMENTS + ' - ' + periodLabel);
  if (leftLine(lines.shift()) !== EMPTY) {
    throw new InvestmentPdfError('O relatório inclui reembolsos de empréstimo de ativos que o leitor ainda não reconhece.');
  }

  expectLine(lines, TRADES);
  expectLine(lines, TRADE_NOTE);
  expectLine(lines, TRADE_SUMMARY);
  const trades = readTable(lines, TABLES[TRADE_SUMMARY], (cells) => readTrade(cells, period), false);
  return { period, positions: positionKeys(positions), income, trades };
}

async function parseInvestmentPdf(bytes) {
  requireFormat(Buffer.isBuffer(bytes) && bytes.length <= MAX_INVESTMENT_PDF_BYTES
    && /^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(bytes.toString('ascii', 0, 10)));

  let loading;
  try {
    const [pdf, worker] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.mjs'),
    ]);
    globalThis.pdfjsWorker = worker;
    loading = pdf.getDocument({
      data: new Uint8Array(bytes),
      stopAtErrors: true,
      useSystemFonts: false,
      useWorkerFetch: false,
      useWasm: false,
      disableFontFace: true,
      isEvalSupported: false,
      verbosity: pdf.VerbosityLevel.ERRORS,
    });
    const document = await loading.promise;
    requireFormat(document.numPages > 0 && document.numPages <= MAX_PAGES);
    const lines = [];
    const budget = { items: 0, text: 0 };
    for (let page = 1; page <= document.numPages; page++) {
      lines.push(...await extractPage(document, page, budget));
    }
    return readReport(lines);
  } catch (error) {
    if (error instanceof InvestmentPdfError) throw error;
    throw new InvestmentPdfError();
  } finally {
    await loading?.destroy().catch(() => {});
  }
}

module.exports = { InvestmentPdfError, MAX_INVESTMENT_PDF_BYTES, parseInvestmentPdf };
