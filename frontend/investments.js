(() => {
  'use strict';

  const colors = {
    'Renda fixa': '#818cf8', 'Ações': '#5ee1bf', FIIs: '#f6b96f',
    Exterior: '#60a5fa', Cripto: '#e993b8', Moedas: '#bda8e9',
    Fundos: '#d8df91', ETFs: '#64d1df', BDRs: '#d199ef', Outros: '#a4aec2',
  };
  const types = ['Dividendo', 'Juros sobre capital próprio', 'Rendimento de FII', 'Juros', 'Staking', 'Outros'];
  const tabs = { positions: 'Carteira', trades: 'Movimentações', income: 'Proventos' };
  const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 8 });
  const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
  const monthFormat = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const monthShort = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  const chartNumber = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
  const MAX_PDF_BYTES = 1_048_576;
  const MAX_CENTS = 999_999_999_999;

  let root;
  let observer;
  let dialogTrigger;
  let generation = 0;
  let pending;
  let state = newState();

  function newState() {
    return { data: null, tab: 'positions', period: '', incomeStatus: '', kind: '', notice: '' };
  }

  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
  const amount = cents => money.format(cents / 100);
  const sum = rows => rows.reduce((total, row) => total + row.valueCents, 0);
  const isoDate = date => date.split('-').reverse().join('/');
  const monthDate = period => new Date(`${period}-01T00:00:00Z`);
  const month = period => monthFormat.format(monthDate(period));
  const shortMonth = period => monthShort.format(monthDate(period));
  const today = () => new Date().toLocaleDateString('sv-SE');
  const option = (value, label, selected) => `<option value="${escape(value)}"${value === selected ? ' selected' : ''}>${escape(label)}</option>`;
  const find = selector => root?.querySelector(selector);
  const dialog = () => find('[data-inv-dialog]');
  const post = data => API._fetch('/investments', { method: 'POST', body: JSON.stringify(data) });
  const deny = (endpoint, id) => API._fetch(`/${endpoint}/${encodeURIComponent(id)}`, { method: 'DELETE' });
  const errorMessage = error => escape(error?.message || 'Falha ao acessar investimentos. Tente novamente.');
  const currentReport = () => state.data.reports.at(-1);
  const positionLabel = row => row.symbol === 'CDB' && row.name ? `CDB ${row.name}` : row.symbol;

  function labelLots(positions) {
    const lots = new Map();
    for (const row of positions) {
      if (row.kind !== 'Renda fixa' || !row.maturity) continue;
      const key = JSON.stringify([row.symbol, row.name, row.institution, row.maturity]);
      if (!lots.has(key)) lots.set(key, []);
      lots.get(key).push(row);
    }
    for (const group of lots.values()) {
      if (group.length < 2) continue;
      group.sort((a, b) => a.key.localeCompare(b.key, 'pt-BR', { numeric: true }));
      group.forEach((row, index) => { row.lot = index + 1; });
    }
    return positions;
  }

  function portfolio() {
    const { records } = state.data;
    const report = currentReport();
    const costs = new Map(records.filter(record => record.kind === 'cost' && record.data.reportId === report?.id)
      .map(record => [record.data.positionKey, record]));
    const positions = report ? labelLots(report.positions.map(data => {
      const cost = costs.get(data.key);
      return { ...data, reportId: report.id, period: report.period, costCents: cost?.data.valueCents, costId: cost?.id };
    })) : [];
    const linked = new Set(reconciliations().map(link => link.data.manualRecordId));
    return [...positions, ...records.filter(record => record.kind === 'position' && !linked.has(record.id))
      .map(record => ({ ...record.data, recordId: record.id }))];
  }

  function income() {
    const linked = new Set(reconciliations().map(link => link.data.manualRecordId));
    return [
      ...state.data.reports.flatMap(report => report.income.map(row => ({ ...row, status: 'received' }))),
      ...state.data.records.filter(record => record.kind === 'income' && !linked.has(record.id))
        .map(record => ({ ...record.data, recordId: record.id })),
    ];
  }

  function reconciliations() {
    return state.data.records.filter(record => record.kind === 'reconciliation');
  }

  const normalizedLabel = value => value.normalize('NFD').replace(/\p{Mark}/gu, '').trim().toUpperCase();
  const incomeIdentity = row => JSON.stringify([normalizedLabel(row.symbol), row.date, row.valueCents]);
  const positionIdentity = row => JSON.stringify([normalizedLabel(positionLabel(row)), row.kind, normalizedLabel(row.institution)]);

  function possibleDuplicates() {
    const links = reconciliations();
    const linkedManual = new Set(links.map(({ data }) => data.manualRecordId));
    const sourceId = (reportId, section, sourceKey) => JSON.stringify([reportId, section, sourceKey]);
    const linkedSources = new Set(links.map(({ data }) => sourceId(data.reportId, data.section, data.sourceKey)));
    const sources = new Map();
    function add(report, section, sourceKey, row, identity) {
      const id = sourceId(report.id, section, sourceKey);
      if (linkedSources.has(id)) return;
      const key = section + identity(row);
      const group = sources.get(key) || [];
      group.push({ id, row, period: report.period });
      sources.set(key, group);
    }
    const current = currentReport();
    current?.positions.forEach(row => add(current, 'positions', row.key, row, positionIdentity));
    for (const report of state.data.reports) {
      report.income.forEach((row, index) => add(report, 'income', String(index), row, incomeIdentity));
    }
    return state.data.records.flatMap(record => {
      if (linkedManual.has(record.id)) return [];
      const { kind, data } = record;
      if (kind !== 'position' && !(kind === 'income' && data.status === 'received')) return [];
      const key = kind === 'position' ? 'positions' + positionIdentity(data) : 'income' + incomeIdentity(data);
      const matches = sources.get(key);
      return matches ? [{ record, matches }] : [];
    });
  }

  function incomePeriods(entries) {
    return [...new Set([
      today().slice(0, 7),
      ...state.data.reports.map(report => report.period),
      ...entries.map(row => row.date.slice(0, 7)),
      ...(state.period ? [state.period] : []),
    ])].sort().reverse();
  }

  function allocation(positions, total) {
    const values = new Map();
    for (const row of positions) values.set(row.kind, (values.get(row.kind) || 0) + row.valueCents);
    const groups = [...values].filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]);
    if (!groups.length) return '<p class="inv-empty">Adicione posições com valor para ver a alocação.</p>';
    return `<div class="inv-bar" aria-hidden="true">${groups.map(([kind, value]) =>
      `<span style="flex:${value};background:${colors[kind] || colors.Outros}"></span>`).join('')}</div>
      <ul class="inv-allocation">${groups.map(([kind, value]) => `<li>
        <span class="inv-dot" style="background:${colors[kind] || colors.Outros}"></span>
        <span>${escape(kind)}</span><span class="inv-number">${percent.format(value / total)}</span>
      </li>`).join('')}</ul>`;
  }

  function render() {
    observer?.disconnect();
    if (!state.data) return;
    const positions = portfolio();
    const entries = income();
    const reports = state.data.reports;
    const latest = currentReport();
    const total = sum(positions);
    state.period ||= latest?.period || incomePeriods(entries)[0];
    const received = entries.filter(row => row.status === 'received' && row.date.startsWith(state.period));
    const covered = reports.some(report => report.period === state.period);
    const duplicates = possibleDuplicates().length;
    const references = [latest && `B3 em ${month(latest.period)}.`, positions.some(row => row.recordId) && 'Posições manuais com datas próprias.']
      .filter(Boolean).join(' ');

    root.innerHTML = `
      <div class="inv-heading">
        <div><h1>Investimentos</h1><p class="inv-caption">Posições, movimentações e proventos da sua carteira.</p></div>
        <div class="inv-actions">
          <button type="button" data-action="import">Importar B3</button>
          <button type="button" data-action="add-position">+ Nova posição</button>
          <button type="button" data-action="add-income" class="inv-primary">+ Novo provento</button>
        </div>
      </div>
      <p class="inv-status" role="status">${escape(state.notice)}</p>
      ${duplicates || reconciliations().length ? `<div class="inv-duplicates">
        ${duplicates ? `<span>${duplicates} ${duplicates === 1 ? 'registro manual pode corresponder' : 'registros manuais podem corresponder'} a registros da B3.</span>` : ''}
        <button type="button" data-action="reconciliation">${duplicates ? 'Conferir duplicidades' : 'Ver registros vinculados'}</button></div>` : ''}
      <section class="inv-summary" aria-label="Resumo da carteira">
        <div class="inv-metric"><span>Patrimônio das posições</span><strong class="inv-number">${positions.length ? amount(total) : '—'}</strong>
          <small>${escape(references || 'Importe a B3 ou adicione uma posição manual.')}</small></div>
        <div class="inv-metric"><span>Aportes líquidos</span><strong class="inv-number">—</strong><small>Histórico de aportes incompleto</small></div>
        <div class="inv-metric"><span>Proventos recebidos</span><strong class="inv-number inv-green">${covered || received.length ? amount(sum(received)) : '—'}</strong>
          <small>${month(state.period)}${covered ? '' : ' · Sem relatório B3'}</small></div>
      </section>
      <div class="inv-visuals">
        <section class="inv-panel" aria-labelledby="inv-chart-title">
          <div class="inv-panel-head">
            <h2 id="inv-chart-title">Evolução do patrimônio na B3</h2>
            ${reports.length ? `<button type="button" class="inv-link" data-action="reports">${reports.length} ${reports.length === 1 ? 'mês disponível' : 'meses disponíveis'}</button>` : ''}
          </div>
          ${reports.length ? `<canvas data-inv-chart role="img" aria-label="${escape(reports.map(report =>
            `${month(report.period)}: ${amount(sum(report.positions))}`).join('. '))}"></canvas>` : ''}
          <p class="inv-caption">${chartCaption(reports)}</p>
        </section>
        <section class="inv-panel"><h2>Alocação por classe</h2>${allocation(positions, total)}</section>
      </div>
      <section class="inv-panel inv-history" aria-label="Detalhes da carteira">
        <div class="inv-toolbar">
          <div class="inv-tabs" role="tablist" aria-label="Dados da carteira">
            ${Object.entries(tabs).map(([key, label]) => `<button type="button" id="inv-tab-${key}" role="tab"
              aria-controls="inv-tab-content" aria-selected="${state.tab === key}" tabindex="${state.tab === key ? 0 : -1}"
              data-action="tab" data-tab="${key}">${label}</button>`).join('')}
          </div>
          <div class="inv-filters">
            <select data-filter="period" aria-label="Mês dos proventos"${state.tab !== 'income' ? ' hidden' : ''}>
              ${incomePeriods(entries).map(period => option(period, month(period), state.period)).join('')}
            </select>
            <select data-filter="incomeStatus" aria-label="Situação dos proventos"${state.tab !== 'income' ? ' hidden' : ''}>
              ${option('', 'Todos os status', state.incomeStatus)}${option('received', 'Recebidos', state.incomeStatus)}${option('expected', 'Previstos', state.incomeStatus)}
            </select>
            <select data-filter="kind" aria-label="Classe da posição"${state.tab !== 'positions' ? ' hidden' : ''}>
              ${option('', 'Todas as classes', state.kind)}${Object.keys(colors).map(kind => option(kind, kind, state.kind)).join('')}
            </select>
          </div>
        </div>
        <div id="inv-tab-content" role="tabpanel" aria-labelledby="inv-tab-${state.tab}" tabindex="0">${tableContent(positions, entries)}</div>
      </section>
      <dialog class="app-dialog" data-inv-dialog aria-labelledby="inv-dialog-title"></dialog>`;

    const canvas = find('[data-inv-chart]');
    if (canvas) {
      if (typeof ResizeObserver === 'function') {
        observer = new ResizeObserver(() => drawChart(canvas, reports));
        observer.observe(canvas);
      }
      drawChart(canvas, reports);
    }
  }

  function chartCaption(reports) {
    if (!reports.length) return 'Importe um relatório mensal para registrar o primeiro fechamento.';
    if (reports.length === 1) return `Posição de ${month(reports[0].period)}. Importe outro mês para comparar.`;
    return `Fechamentos da B3 de ${month(reports[0].period)} a ${month(reports.at(-1).period)}.`;
  }

  function drawChart(canvas, reports) {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(scale, scale);

    const values = reports.map(report => sum(report.positions) / 100);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const padding = Math.max((max - min) * .15, max * .015, 1);
    const low = Math.max(0, min - padding);
    const high = max + padding;
    const [left, right, top, bottom] = [48, width - 8, 14, height - 26];
    const monthIndex = period => Number(period.slice(0, 4)) * 12 + Number(period.slice(5));
    const first = monthIndex(reports[0].period);
    const elapsed = monthIndex(reports.at(-1).period) - first;
    const points = values.map((value, index) => [
      elapsed ? left + (right - left) * (monthIndex(reports[index].period) - first) / elapsed : (left + right) / 2,
      bottom - (bottom - top) * (value - low) / (high - low),
    ]);

    const style = getComputedStyle(canvas);
    const muted = style.getPropertyValue('--inv-muted').trim();
    const accent = style.getPropertyValue('--inv-accent').trim();
    ctx.font = `11px ${style.fontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = muted;
    ctx.strokeStyle = style.getPropertyValue('--inv-border').trim();
    for (let i = 0; i <= 3; i++) {
      const y = top + i * (bottom - top) / 3;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.fillText(chartNumber.format(high - (high - low) * i / 3), 0, y);
    }
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.lineWidth = 2;
    ctx.strokeStyle = accent;
    ctx.stroke();
    ctx.fillStyle = accent;
    for (const [x, y] of points) {
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = muted;
    let previousX = -Infinity;
    points.forEach(([x], index) => {
      const last = index === points.length - 1;
      if (index && !last && (x - previousX < 57 || right - x < 68)) return;
      ctx.textAlign = points.length === 1 ? 'center' : last ? 'right' : index ? 'center' : 'left';
      ctx.fillText(shortMonth(reports[index].period), x, height - 8);
      previousX = x;
    });
  }

  function tableContent(positions = portfolio(), entries = income()) {
    if (state.tab === 'positions') {
      const rows = positions.map((row, index) => ({ row, index }))
        .filter(({ row }) => !state.kind || row.kind === state.kind)
        .sort((left, right) => right.row.valueCents - left.row.valueCents);
      return rows.length ? `<table class="inv-rows"><thead><tr>
        <th scope="col">Ativo</th><th scope="col" class="inv-wide">Classe</th>
        <th scope="col" class="inv-wide table-number">Quantidade</th><th scope="col" class="table-number">Valor de referência</th>
        </tr></thead><tbody>${rows.map(({ row, index }) => `<tr>
          <td><button type="button" class="inv-link" data-action="position" data-index="${index}"><strong>${escape(positionLabel(row))}</strong></button>
            <small>${row.lot ? `Aplicação ${row.lot} · ` : ''}${escape(row.institution)} · ${row.reportId ? 'B3' : 'Manual'}</small>
            ${row.maturity ? `<small>Vencimento em ${isoDate(row.maturity)}</small>` : ''}
            ${row.costCents == null ? '<small class="inv-pending">Custo pendente</small>' : ''}</td>
          <td class="inv-wide">${escape(row.kind)}</td><td class="inv-wide table-number">${number.format(row.quantity)}</td>
          <td class="table-number"><strong>${amount(row.valueCents)}</strong><small>${row.period ? shortMonth(row.period) : isoDate(row.date)}</small></td>
        </tr>`).join('')}</tbody></table>` : '<p class="inv-empty">Nenhuma posição para este filtro.</p>';
    }
    if (state.tab === 'income') {
      const rows = entries.map((row, index) => ({ row, index }))
        .filter(({ row }) => row.date.startsWith(state.period) && (!state.incomeStatus || row.status === state.incomeStatus))
        .sort((left, right) => right.row.date.localeCompare(left.row.date));
      const covered = state.data.reports.some(report => report.period === state.period);
      const note = covered ? `Cobertura B3 em ${month(state.period)}.` : `Sem relatório da B3 em ${month(state.period)}. Apenas lançamentos manuais nesse mês.`;
      return `<p class="inv-table-notice">${note}</p>` + (rows.length ? `<table class="inv-rows"><thead><tr>
        <th scope="col">Provento</th><th scope="col" class="inv-wide">Data</th><th scope="col" class="table-number">Valor líquido</th>
        </tr></thead><tbody>${rows.map(({ row, index }) => `<tr>
          <td>${row.recordId ? `<button type="button" class="inv-link" data-action="edit-income" data-index="${index}"><strong>${escape(row.symbol)}</strong></button>` : `<strong>${escape(row.symbol)}</strong>`}
            <small>${escape(row.type)}${row.institution ? ` · ${escape(row.institution)}` : ''}</small><small class="inv-mobile">${isoDate(row.date)}</small></td>
          <td class="inv-wide">${isoDate(row.date)}</td>
          <td class="table-number"><strong${row.status === 'received' ? ' class="inv-green"' : ''}>${amount(row.valueCents)}</strong>
            <small>${row.status === 'received' ? 'Recebido' : 'Previsto'} · ${row.recordId ? 'Manual' : 'B3'}</small></td>
        </tr>`).join('')}</tbody></table>` : '<p class="inv-empty">Nenhum provento para este mês e situação.</p>');
    }

    const rows = tradeLegs(state.data.reports.flatMap(report => report.trades))
      .sort((left, right) => right.date.localeCompare(left.date));
    return '<p class="inv-table-notice">As negociações compõem o histórico. O patrimônio usa as posições de fechamento da B3.</p>' +
      (rows.length ? `<table class="inv-rows"><thead><tr><th scope="col">Movimentação</th>
        <th scope="col" class="inv-wide">Data</th><th scope="col" class="table-number">Valor negociado</th></tr></thead><tbody>
        ${rows.map(row => `<tr>
          <td><strong>${escape(row.symbol)}</strong>
            <small>${row.type} · ${number.format(row.quantity)} × ${amount(row.price)} · ${escape(row.institution)}</small>
            ${row.originalCode && row.originalCode !== row.symbol ? `<small>Código B3 ${escape(row.originalCode)}</small>` : ''}
            <small class="inv-mobile">${isoDate(row.date)}</small></td>
          <td class="inv-wide">${isoDate(row.date)}</td><td class="table-number"><strong>${amount(Math.round(row.quantity * row.price))}</strong></td>
        </tr>`).join('')}</tbody></table>` : '<p class="inv-empty">Nenhuma negociação nos relatórios importados.</p>');
  }

  function tradeLegs(trades) {
    return trades.flatMap(row => [
      row.buyQuantity > 0 && { ...row, type: 'Compra', quantity: row.buyQuantity, price: row.buyPriceCents },
      row.sellQuantity > 0 && { ...row, type: 'Venda', quantity: row.sellQuantity, price: row.sellPriceCents },
    ].filter(Boolean));
  }

  function changeTab(tab, focus = false) {
    state.tab = tab;
    for (const button of root.querySelectorAll('[data-tab]')) {
      const selected = button.dataset.tab === tab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      if (selected && focus) button.focus();
    }
    find('[data-filter="period"]').hidden = tab !== 'income';
    find('[data-filter="incomeStatus"]').hidden = tab !== 'income';
    find('[data-filter="kind"]').hidden = tab !== 'positions';
    updateTable();
  }

  function updateTable() {
    const content = find('#inv-tab-content');
    content.setAttribute('aria-labelledby', `inv-tab-${state.tab}`);
    content.innerHTML = tableContent();
  }

  function openDialog(title, contents) {
    const element = dialog();
    if (!element.open) dialogTrigger = document.activeElement;
    element.innerHTML = `<div class="modal-header"><h2 id="inv-dialog-title" tabindex="-1">${escape(title)}</h2>
      <button type="button" aria-label="Fechar" class="inv-close" data-action="close">×</button></div>
      <div class="inv-dialog-body">${contents}<p class="inv-dialog-error" role="alert"></p></div>`;
    if (!element.open) element.showModal();
    (element.querySelector('input, select') || element.querySelector('#inv-dialog-title'))?.focus({ preventScroll: true });
    return element;
  }

  const cancelButton = '<button type="button" data-action="close">Cancelar</button>';
  const saveButton = label => `<button class="inv-primary" type="submit">${label}</button>`;
  const textField = (name, label, value = '', attributes = '') =>
    `<label>${label}<input name="${name}" value="${escape(value)}" ${attributes}></label>`;
  const dateField = 'type="date" min="2000-01-01" max="2100-12-31"';
  const moneyField = `type="number" inputmode="decimal" min="0" max="${MAX_CENTS / 100}" step="0.01"`;
  const valueInput = cents => cents == null ? '' : cents / 100;
  const cents = value => Math.round(Number(value) * 100);

  function showPosition(row, index) {
    const facts = [
      ['Classe', row.kind], ['Instituição / carteira', row.institution],
      ['Quantidade', number.format(row.quantity)], ['Valor de referência', amount(row.valueCents)],
      ['Data de referência', row.period ? month(row.period) : isoDate(row.date)],
      ['Origem', row.reportId ? 'Relatório da B3' : 'Registro manual'],
    ];
    if (row.maturity) facts.push(['Vencimento', isoDate(row.maturity)]);
    if (row.lot) facts.push(['Aplicação', number.format(row.lot)]);
    if (row.currency && row.nativeValue != null) {
      const nativeValue = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: row.currency, maximumFractionDigits: 8, currencyDisplay: 'code' }).format(row.nativeValue);
      facts.push(['Valor na moeda original', nativeValue]);
      if (row.fxDate && row.nativeValue > 0) {
        const rate = row.valueCents / 100 / row.nativeValue;
        facts.push(['Câmbio de referência', `R$ ${number.format(rate)} por ${row.currency} em ${isoDate(row.fxDate)}`]);
      }
    }
    facts.push(['Custo total da posição', row.costCents == null ? 'Pendente' : amount(row.costCents)]);
    if (row.costCents != null) facts.push(['Variação sobre o custo', amount(row.valueCents - row.costCents)]);

    openDialog(positionLabel(row), `${row.symbol !== 'CDB' && row.name && row.name !== row.symbol ? `<p class="inv-caption">${escape(row.name)}</p>` : ''}
      <dl class="inv-facts">${facts.map(([key, value]) => `<div><dt>${key}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
      ${row.reportId ? `<form data-form="cost" data-index="${index}">
        ${textField('value', 'Custo total em reais', valueInput(row.costCents), `${moneyField} required`)}
        <p class="inv-caption">Informe o custo de aquisição da quantidade deste fechamento.</p>
        <div class="inv-modal-actions">${row.costId ? `<button type="button" class="inv-danger" data-action="delete-cost" data-index="${index}">Remover custo</button>` : cancelButton}${saveButton('Salvar custo')}</div></form>` :
        `<div class="inv-modal-actions"><button type="button" class="inv-danger" data-action="delete-position" data-index="${index}">Excluir posição</button>
        <button type="button" class="inv-primary" data-action="edit-position" data-index="${index}">Editar posição</button></div>`}`);
  }

  function showPositionForm(row = {}, index = '') {
    const selectedKind = row.kind || 'Renda fixa';
    openDialog(row.recordId ? 'Editar posição' : 'Nova posição', `<form data-form="position" data-index="${index}">
      ${textField('symbol', 'Ativo', row.symbol, 'required maxlength="130"')}
      <div class="inv-form-grid">
        <label>Classe<select name="kind">${Object.keys(colors).map(kind => option(kind, kind, selectedKind)).join('')}</select></label>
        ${textField('institution', 'Instituição / carteira', row.institution, 'required maxlength="120"')}
        ${textField('date', 'Data de referência', row.date || today(), `${dateField} required`)}
        ${textField('quantity', 'Quantidade', row.quantity, 'type="number" inputmode="decimal" min="0.00000001" max="10000000000" step="0.00000001" required')}
        ${textField('value', 'Valor de referência em reais', valueInput(row.valueCents), `${moneyField} required`)}
        ${textField('cost', 'Custo total em reais (opcional)', valueInput(row.costCents), moneyField)}
        ${textField('maturity', 'Vencimento (opcional)', row.maturity, dateField)}
      </div>
      <details class="inv-detail"${row.currency ? ' open' : ''}><summary>Valor em moeda estrangeira</summary>
        <p class="inv-caption">Informe o valor na moeda original e a data da conversão para reais.</p>
        <div class="inv-form-grid">
          ${textField('currency', 'Código da moeda (ex. USD)', row.currency, 'pattern="[A-Za-z]{3}" minlength="3" maxlength="3"')}
          ${textField('nativeValue', 'Valor na moeda original', row.nativeValue, 'type="number" inputmode="decimal" min="0.00000001" max="10000000000" step="0.00000001"')}
          ${textField('fxDate', 'Data do câmbio', row.fxDate, dateField)}
        </div>
      </details>
      <div class="inv-modal-actions">${cancelButton}${saveButton('Salvar posição')}</div>
    </form>`);
  }

  function showIncomeForm(row = {}, index = '') {
    const symbols = [...new Set([...portfolio().map(positionLabel), ...income().map(entry => entry.symbol)])];
    const selectedType = row.type || types[0];
    openDialog(row.recordId ? 'Editar provento' : 'Novo provento', `<form data-form="income" data-index="${index}">
      ${textField('symbol', 'Ativo', row.symbol, 'list="inv-symbol-options" required maxlength="130"')}
      <datalist id="inv-symbol-options">${symbols.map(symbol => option(symbol, symbol)).join('')}</datalist>
      <div class="inv-form-grid">
        <label>Tipo<select name="type">${[...new Set([...types, selectedType])].map(type => option(type, type, selectedType)).join('')}</select></label>
        <label>Situação<select name="status">${option('received', 'Recebido', row.status || 'received')}${option('expected', 'Previsto', row.status)}</select></label>
        ${textField('date', 'Data', row.date || (state.period === today().slice(0, 7) ? today() : `${state.period}-01`), `${dateField} required`)}
        ${textField('value', 'Valor líquido em reais', valueInput(row.valueCents), `type="number" inputmode="decimal" min="0.01" max="${MAX_CENTS / 100}" step="0.01" required`)}
      </div>
      <div class="inv-modal-actions">${row.recordId ? `<button type="button" class="inv-danger" data-action="delete-income" data-index="${index}">Excluir provento</button>` : cancelButton}
        ${saveButton('Salvar provento')}</div>
    </form>`);
  }

  function showImport() {
    openDialog('Revisar importação da B3', `<p class="inv-caption">Selecione um relatório mensal em PDF, de até 1 MB.</p>
      <form data-form="preview">
        <label>Relatório mensal<input name="pdf" type="file" accept="application/pdf,.pdf" required></label>
        <div class="inv-modal-actions">${cancelButton}${saveButton('Conferir relatório')}</div>
      </form>`);
  }

  function reviewRows(items, details) {
    return items.length ? `<ul class="inv-review-rows">${items.map(details).join('')}</ul>` : '<p class="inv-caption">Nenhum registro nesta seção.</p>';
  }

  function showImportReview(element, { report, alreadyImported }, pdf) {
    const latest = currentReport();
    const historical = !!latest && report.period < latest.period;
    const sameMonth = state.data.reports.some(item => item.period === report.period);
    const positions = labelLots(report.positions.map(row => ({ ...row })));
    const notice = alreadyImported ? 'Este relatório já foi importado.' : sameMonth ?
      'Já existe outro relatório neste mês. Veja os relatórios importados para conferir o fechamento.' :
      historical ? `A carteira continua usando o fechamento de ${month(latest.period)}.` :
      'Este fechamento será a referência atual das posições da B3.';
    openDialog('Revisar importação da B3', `<p class="inv-reference">${month(report.period)}</p>
      <section class="inv-review"><h3>Posições</h3>
        <p>${report.positions.length} ${report.positions.length === 1 ? 'posição' : 'posições'} · ${amount(sum(report.positions))}</p>
        ${reviewRows(positions, row => `<li><strong>${escape(positionLabel(row))}</strong><small>${row.lot ? `Aplicação ${row.lot} · ` : ''}${escape(row.institution)} · ${number.format(row.quantity)} un.${row.maturity ? ` · Vence em ${isoDate(row.maturity)}` : ''}</small><span>${amount(row.valueCents)}</span></li>`)}
      </section>
      <section class="inv-review"><h3>Proventos</h3>
        <p>${report.income.length} ${report.income.length === 1 ? 'pagamento' : 'pagamentos'} · ${amount(sum(report.income))} líquidos</p>
        ${reviewRows(report.income, row => `<li><strong>${escape(row.symbol)}</strong><small>${escape(row.type)} · ${isoDate(row.date)}</small><span>${amount(row.valueCents)}</span></li>`)}
      </section>
      <section class="inv-review"><h3>Negociações</h3><p>${report.trades.length} ${report.trades.length === 1 ? 'registro' : 'registros'} no histórico</p>
        ${reviewRows(tradeLegs(report.trades), row => `<li><strong>${escape(row.symbol)}</strong><small>${row.type} · ${isoDate(row.date)}${row.originalCode !== row.symbol ? ` · ${escape(row.originalCode)}` : ''}</small><span>${number.format(row.quantity)} × ${amount(row.price)}</span></li>`)}
        ${report.trades.length ? '<p class="inv-caption">A posição de fechamento já reflete as negociações do mês.</p>' : ''}
      </section>
      <p class="inv-note">${notice}</p>
      <form data-form="import" class="inv-modal-actions">
        <button type="button" data-action="import">Escolher outro PDF</button>
        ${alreadyImported || sameMonth ? '<button type="button" data-action="close">Fechar</button>' : saveButton(historical ? 'Adicionar ao histórico' : 'Importar relatório')}
      </form>`);
    element.querySelector('[data-form="import"]').pdfContent = pdf;
  }

  function showReports() {
    const reports = [...state.data.reports].reverse();
    openDialog('Relatórios importados', `<ul class="inv-reports">${reports.map((report, index) => `<li>
      <div><strong>${month(report.period)}</strong><small>${amount(sum(report.positions))}${index === 0 ? ' · Referência atual da B3' : ''}</small></div>
      <button type="button" class="inv-danger" data-action="delete-report" data-index="${index}">Excluir</button>
      </li>`).join('')}</ul>`);
  }

  function showReconciliation(limit = 20) {
    const matches = possibleDuplicates();
    const records = new Map(state.data.records.map(record => [record.id, record]));
    const reports = new Map(state.data.reports.map(report => [report.id, report]));
    const linked = reconciliations();
    const label = (row, period) => [
      positionLabel(row), period ? month(period) : isoDate(row.date), row.institution || row.type, amount(row.valueCents),
    ].filter(Boolean).join(' · ');
    openDialog('Conferir duplicidades', `
      ${matches.length ? `<p>Vincule apenas registros que representam a mesma posição ou o mesmo pagamento.</p>
        ${matches.slice(0, limit).map(({record, matches: sources}) => `<form class="inv-review" data-form="reconcile" data-id="${escape(record.id)}">
          <p><strong>Manual</strong> ${escape(label(record.data))}</p>
          <label>Registro da B3 <select name="source" required>
            <option value="">Selecione</option>${sources.map(({ id, row, period }) =>
              option(id, label(row, record.kind === 'position' ? period : ''), '')
            ).join('')}</select></label>
          <div class="inv-modal-actions">${saveButton('Vincular registros')}</div>
        </form>`).join('')}
        ${matches.length > limit ? `<button type="button" data-action="more-reconciliation" data-index="${limit + 20}">Mostrar mais</button>` : ''}` : ''}
      ${linked.length ? `<section class="inv-review"><h3>Registros vinculados</h3><p>Desfaça o vínculo para voltar a contar o registro manual separadamente.</p>
        <ul class="inv-reports">${linked.map(link => {
          const record = records.get(link.data.manualRecordId);
          const report = reports.get(link.data.reportId);
          if (!record || !report) return '';
          return `<li><div><strong>${escape(label(record.data))}</strong><small>B3 de ${month(report.period)}</small></div>
            <form data-form="undo-reconcile" data-id="${escape(link.id)}">${saveButton('Desfazer vínculo')}</form></li>`;
        }).join('')}</ul></section>` : ''}`);
  }

  function confirmDelete(kind, label, index) {
    const messages = {
      report: 'A exclusão remove as posições, os proventos, as negociações e os custos desse fechamento. Registros manuais vinculados voltam a contar separadamente.',
      income: 'O lançamento será removido da lista de proventos.',
      position: 'A posição manual será removida da carteira.',
      cost: 'O custo desta posição voltará a aparecer como pendente.',
    };
    openDialog(`Excluir ${label}?`, `<p class="inv-note">${messages[kind]}</p>
      <form data-form="delete-${kind}" data-index="${index}" class="inv-modal-actions">
      ${cancelButton}<button class="btn-danger" type="submit">Excluir</button></form>`);
  }

  function handleClick(event) {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const { action, tab, index } = button.dataset;
    switch (action) {
      case 'retry': void show(); break;
      case 'tab': changeTab(tab); break;
      case 'import': showImport(); break;
      case 'reports': showReports(); break;
      case 'reconciliation': showReconciliation(); break;
      case 'more-reconciliation': showReconciliation(Number(index)); break;
      case 'add-position': showPositionForm(); break;
      case 'add-income': showIncomeForm(); break;
      case 'position': showPosition(portfolio()[index], index); break;
      case 'edit-position': showPositionForm(portfolio()[index], index); break;
      case 'edit-income': showIncomeForm(income()[index], index); break;
      case 'delete-position': confirmDelete('position', portfolio()[index].symbol, index); break;
      case 'delete-income': confirmDelete('income', `provento de ${income()[index].symbol}`, index); break;
      case 'delete-cost': confirmDelete('cost', `custo de ${positionLabel(portfolio()[index])}`, index); break;
      case 'delete-report': confirmDelete('report', `relatório de ${month(state.data.reports.at(-1 - Number(index)).period)}`, index); break;
      case 'close': dialog().close(); break;
    }
  }

  function handleChange(event) {
    const { filter } = event.target.dataset;
    if (!filter) return;
    state[filter] = event.target.value;
    if (filter === 'period') {
      render();
      find('[data-filter="period"]').focus();
    } else {
      updateTable();
    }
  }

  function handleKey(event) {
    const tab = event.target.dataset.tab;
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const keys = Object.keys(tabs);
    const index = keys.indexOf(tab);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 :
      (index + (event.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length;
    changeTab(keys[next], true);
  }

  function readPdf(file) {
    if (!file || !/\.pdf$/i.test(file.name)) throw new Error('Selecione um arquivo PDF.');
    if (!file.size || file.size > MAX_PDF_BYTES) throw new Error('Selecione um PDF com até 1 MB.');
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener('load', () => resolve(reader.result.split(',')[1]));
      reader.addEventListener('error', () => reject(new Error('Não foi possível ler o PDF. Selecione o arquivo novamente.')));
      reader.readAsDataURL(file);
    });
  }

  function readPosition(fields) {
    const data = {
      symbol: fields.get('symbol').trim(), kind: fields.get('kind'),
      institution: fields.get('institution').trim(), date: fields.get('date'),
      valueCents: cents(fields.get('value')), quantity: Number(fields.get('quantity')),
    };
    const cost = fields.get('cost');
    if (cost !== '') data.costCents = cents(cost);
    const maturity = fields.get('maturity');
    if (maturity) data.maturity = maturity;

    const currency = fields.get('currency').trim().toUpperCase();
    const native = fields.get('nativeValue');
    const date = fields.get('fxDate');
    if (currency || native !== '' || date) {
      if (!currency || currency === 'BRL' || native === '' || !date) {
        throw new Error('Preencha a moeda, o valor original e a data do câmbio para registrar a conversão.');
      }
      if (date > data.date || !data.valueCents) {
        throw new Error('Informe um valor positivo em reais e uma data de câmbio até a data de referência.');
      }
      data.currency = currency;
      data.nativeValue = Number(native);
      data.fxDate = date;
    }
    return data;
  }

  async function saveForm(form, fields) {
    const index = form.dataset.index;
    switch (form.dataset.form) {
      case 'position': {
        const id = index === '' ? undefined : portfolio()[index].recordId;
        await post({ action: 'save', kind: 'position', id, data: readPosition(fields) });
        return { notice: 'Posição salva.', tab: 'positions', kind: '' };
      }
      case 'income': {
        const id = index === '' ? undefined : income()[index].recordId;
        const data = {
          symbol: fields.get('symbol').trim(), date: fields.get('date'), type: fields.get('type'),
          valueCents: cents(fields.get('value')), status: fields.get('status'),
        };
        await post({ action: 'save', kind: 'income', id, data });
        return { notice: 'Provento salvo.', tab: 'income', period: data.date.slice(0, 7), incomeStatus: '' };
      }
      case 'cost': {
        const row = portfolio()[index];
        await post({ action: 'save', kind: 'cost', id: row.costId,
          data: { reportId: row.reportId, positionKey: row.key, valueCents: cents(fields.get('value')) } });
        return { notice: 'Custo salvo para este fechamento.' };
      }
      case 'reconcile': {
        const [reportId, section, sourceKey] = JSON.parse(fields.get('source'));
        await post({ action:'save', kind:'reconciliation',
          data:{ reportId, section, sourceKey, manualRecordId:form.dataset.id } });
        return { notice:'Registros vinculados. O lançamento manual foi preservado.' };
      }
      case 'undo-reconcile':
        await deny('investments', form.dataset.id);
        return { notice:'Vínculo desfeito. O registro manual voltou a contar separadamente.' };
      case 'delete-position':
        await deny('investments', portfolio()[index].recordId);
        return { notice: 'Posição excluída.' };
      case 'delete-income':
        await deny('investments', income()[index].recordId);
        return { notice: 'Provento excluído.' };
      case 'delete-cost':
        await deny('investments', portfolio()[index].costId);
        return { notice: 'Custo removido deste fechamento.' };
      case 'delete-report':
        await deny('investments-report', state.data.reports.at(-1 - Number(index)).id);
        return { notice: 'Relatório excluído.' };
      case 'import': {
        const { report, alreadyImported } = await post({ action: 'import', pdf: form.pdfContent });
        const historical = !!currentReport() && report.period < currentReport().period;
        return {
          notice: alreadyImported ? 'Este relatório já foi importado.' :
            historical ? 'Relatório adicionado ao histórico.' : 'Relatório importado e posições da B3 atualizadas.',
          period: report.period,
        };
      }
    }
  }

  async function handleSubmit(event) {
    const form = event.target.closest('[data-form]');
    if (!form) return;
    event.preventDefault();
    const token = generation;
    const element = dialog();
    if (element.dataset.busy) return;
    const fields = new FormData(form);
    const controls = Array.from(element.querySelectorAll('button, input, select')).filter(control => !control.disabled);
    const status = element.querySelector('.inv-dialog-error');
    const submit = event.submitter || form.querySelector('[type="submit"]');
    const label = submit?.textContent;
    const stillOpen = () => token === generation && element.open;
    status.textContent = '';
    element.dataset.busy = 'true';
    for (const control of controls) control.disabled = true;
    if (submit) submit.textContent = form.dataset.form === 'preview' ? 'Conferindo…' : 'Salvando…';

    try {
      if (form.dataset.form === 'preview') {
        const pdf = await readPdf(fields.get('pdf'));
        if (!stillOpen()) return;
        const response = await post({ action: 'preview', pdf });
        if (stillOpen()) showImportReview(element, response, pdf);
        return;
      }
      const changes = await saveForm(form, fields);
      if (!stillOpen()) return;
      Object.assign(state, changes);
      element.close();
      await refresh();
      if (token === generation) find(`[data-tab="${state.tab}"]`)?.focus();
    } catch (error) {
      if (stillOpen()) status.textContent = error?.message || 'Falha ao salvar. Tente novamente.';
    } finally {
      delete element.dataset.busy;
      for (const control of controls) control.disabled = false;
      if (submit) submit.textContent = label;
    }
  }

  async function load() {
    const token = generation;
    try {
      const reports = [];
      const records = [];
      let page = 0;
      let hasMore;
      do {
        const data = await API._fetch(page ? `/investments?page=${page}` : '/investments');
        if (token !== generation) return;
        reports.push(...data.reports);
        records.push(...data.records);
        hasMore = data.hasMore;
        page += 1;
      } while (hasMore);
      state.data = { records, reports: reports.sort((a, b) => a.period.localeCompare(b.period)) };
      render();
    } catch (error) {
      if (token !== generation) return;
      state.data = null;
      root.innerHTML = `<div class="inv-panel"><p class="inv-caption" role="alert">${errorMessage(error)}</p>
        <button class="inv-retry" type="button" data-action="retry">Tentar novamente</button></div>`;
    }
  }

  function show() {
    if (!root) {
      root = document.getElementById('investments-root');
      if (!root) return Promise.resolve();
      root.addEventListener('click', handleClick);
      root.addEventListener('change', handleChange);
      root.addEventListener('keydown', handleKey);
      root.addEventListener('submit', handleSubmit);
      root.addEventListener('cancel', event => {
        if (event.target.dataset.busy) event.preventDefault();
      }, true);
      root.addEventListener('close', () => {
        if (dialogTrigger?.isConnected) dialogTrigger.focus({ preventScroll: true });
        dialogTrigger = null;
      }, true);
    }
    return pending || (state.data ? Promise.resolve() : refresh());
  }

  function refresh() {
    observer?.disconnect();
    observer = null;
    root.innerHTML = '<p class="inv-caption" role="status">Carregando investimentos…</p>';
    const token = generation;
    pending = load().finally(() => {
      if (token === generation) pending = null;
    });
    return pending;
  }

  function reset() {
    generation += 1;
    pending = null;
    state = newState();
    observer?.disconnect();
    observer = null;
    const element = dialog();
    if (element?.open) element.close();
    if (root) root.innerHTML = '';
  }

  window.addEventListener?.('app-themechange', () => {
    const chart = find('[data-inv-chart]');
    if (chart && state.data?.reports.length) drawChart(chart, state.data.reports);
  });
  window.Investments = { show, reset };
})();
