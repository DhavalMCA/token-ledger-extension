'use strict';
let period = '7d';
const dateLabel = (key, options = { day: 'numeric', month: 'short' }) =>
  new Date(key + 'T12:00:00').toLocaleDateString('en-GB', options);
function graph() {
  const span = period === '30d' ? 30 : period === 'month' ? new Date().getDate() : 7;
  const values = Array.from({ length: span }, (_, i) => {
    const key = L.day(Date.now(), i - span + 1);
    return { key, ...L.totals(state, 'day', 'all', new Date(key + 'T12:00:00')) };
  });
  const max = Math.max(1, ...values.map((v) => v.total));
  $('graph').replaceChildren();
  $('span').textContent = period === 'month' ? 'This month' : 'Last ' + span + ' days';
  const say = (v) =>
    dateLabel(v.key) +
    ' · ' +
    L.fmt(v.input) +
    ' input + ' +
    L.fmt(v.output) +
    ' output = ' +
    L.fmt(v.total) +
    ' tokens';
  $('detail').textContent =
    max === 1 && !values.some((v) => v.total) ? 'New usage will appear here.' : say(values.at(-1));
  values.forEach((v, i) => {
    const col = make('button', 'col');
    col.type = 'button';
    col.title = say(v);
    col.ariaLabel = col.title;
    const stack = make('div', 'stack');
    for (const word of ['output', 'input']) {
      const part = make('div', word);
      part.style.height = (v[word] / max) * 100 + '%';
      stack.append(part);
    }
    const show = span <= 8 || i === span - 1 || (i % 5 === 0 && i < span - 3);
    const label = show ? dateLabel(v.key, span <= 8 ? { weekday: 'short' } : { day: 'numeric' }) : '';
    col.append(stack, make('small', '', label));
    col.onfocus =
      col.onmouseenter =
      col.onclick =
        () => {
          $('detail').textContent = col.title;
        };
    $('graph').append(col);
  });
}
function overview() {
  $('dateRange').textContent =
    period === 'day'
      ? dateLabel(L.day(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      : dateLabel(L.start(period)) +
        ' – ' +
        dateLabel(L.day(), { day: 'numeric', month: 'long', year: 'numeric' });
  for (const item of $('range').children) item.setAttribute('aria-pressed', String(item.value === period));
  const stats = L.totals(state, period);
  for (const key of ['total', 'input', 'output']) $(key).textContent = L.fmt(stats[key]);
  $('entries').textContent = L.fmt(stats.turns);
  $('inShare').textContent = L.percent(stats.input, stats.total);
  $('outShare').textContent = L.percent(stats.output, stats.total);
  $('csv').disabled = !Object.keys(state.days).length;
  graph();
  const m = L.meter(state),
    box = $('budgetCard');
  box.replaceChildren();
  $('edit').hidden = !m;
  if (m) {
    box.append(
      make('strong', '', L.fmt(m.left)),
      make('span', '', 'tokens left in your ' + L.periods[m.period].toLowerCase() + ' budget'),
      bar(m.ratio),
      make(
        'div',
        'percentLine',
        L.percent(m.used, m.amount) + ' used · ' + L.percent(m.left, m.amount) + ' left',
      ),
      make(
        'p',
        '',
        L.fmt(m.used) +
          ' used of ' +
          L.fmt(m.amount) +
          (m.used > m.amount ? ' · ' + L.fmt(m.used - m.amount) + ' over budget' : ''),
      ),
    );
  } else {
    box.append(
      make('h3', '', 'How many tokens do you want to use?'),
      make('p', '', 'Set a limit across all tools to see your remaining tokens.'),
      btn('Set a budget', 'light', () => budgetDialog()),
    );
  }
  const rows = entries(period);
  $('activity').replaceChildren();
  for (const item of rows) {
    const row = make('tr'),
      name = make('td');
    name.append(toolName(item.id));
    row.append(name);
    for (const key of ['input', 'output', 'total', 'turns'])
      row.append(make('td', key === 'total' ? 'heavy' : '', L.fmt(item[key])));
    row.append(make('td', 'shareCell', L.percent(item.total, stats.total)));
    const budget = make('td'),
      m = L.meter(state, item.id);
    budget.append(
      btn(
        m ? L.fmt(m.left) + ' · ' + L.percent(m.left, m.amount) + ' · ' + L.periods[m.period] : 'Set budget',
        'link',
        () => budgetDialog(item.id),
      ),
    );
    row.append(budget);
    $('activity').append(row);
  }
  if (!rows.length) {
    const tr = make('tr'),
      cell = make(
        'td',
        'empty',
        'No entries for this period. Send a new prompt on a connected site or add usage above.',
      );
    cell.colSpan = 7;
    tr.append(cell);
    $('activity').append(tr);
  }
}
function itemRow(target, label, info, controls = []) {
  const row = make('div', 'item line'),
    desc = make('div');
  desc.append(label, make('p', 'hint', info));
  row.append(desc);
  if (controls.length) {
    const buttons = make('div', 'actions');
    buttons.append(...controls);
    row.append(buttons);
  }
  $(target).append(row);
  return row;
}
function selectorDialog(id) {
  const config = (state.custom[id] || state.profiles[id])?.selectors || {};
  const { d, body } = dialog('Custom chat controls', async () => {
    const fields = { id };
    for (const [key, input] of Object.entries(controls)) {
      const selector = input.value.trim();
      if (selector)
        try {
          document.querySelector(selector);
        } catch {
          throw Error('Check the ' + key + ' CSS selector.');
        }
      fields[key] = selector;
    }
    await change('selectors', fields);
    notify('Controls saved.');
  });
  body.append(
    make(
      'p',
      'hint',
      'For ' +
        L.label(id) +
        '. Use a CSS selector for each element, or leave a field blank for automatic detection. Only select chat elements.',
    ),
  );
  const controls = {};
  for (const [key, title, example] of [
    ['editor', 'Prompt editor', 'textarea'],
    ['send', 'Send button', 'button.send'],
    ['answer', 'Each reply container', '.message.assistant'],
  ]) {
    const input = (controls[key] = field(body, title, 'text'));
    input.maxLength = 250;
    input.placeholder = example;
    input.value = config[key] || '';
  }
  d.showModal();
}
function sites() {
  for (const key of ['balances', 'limits', 'connected']) $(key).replaceChildren();
  for (const id of new Set([...Object.keys(help), ...Object.keys(state.snapshots)])) {
    const snap = snapshot(id),
      guide = help[id] || 'Visible usage panel';
    if (!snap && !help[id]) continue;
    itemRow('balances', toolName(id), guide, snap ? [snap] : [make('span', 'muted', 'No recent snapshot')]);
  }
  for (const id of new Set(['all', ...Object.keys(state.limits)])) {
    const m = L.meter(state, id),
      msg = m
        ? L.periods[m.period] +
          ' · ' +
          L.fmt(m.used) +
          ' of ' +
          L.fmt(m.amount) +
          ' used · ' +
          L.percent(m.used, m.amount) +
          ' used · ' +
          L.percent(m.left, m.amount) +
          ' left'
        : 'No budget set';
    itemRow('limits', toolName(id), msg, [
      make('b', '', m ? L.fmt(m.left) + ' left' : ''),
      btn(m ? 'Edit' : 'Set budget', 'outline small', () => budgetDialog(id)),
    ]);
  }
  for (const [id, item] of Object.entries(state.custom)) {
    itemRow('connected', toolName(id), 'Custom site', [
      btn('Selectors', 'outline small', () => selectorDialog(id)),
      btn('Remove', 'link', async () => {
        await change('removeSite', { id });
        await chrome.permissions.remove({ origins: [item.pattern] });
        notify('Site disabled. Saved totals are still available.');
      }),
    ]);
  }
  for (const [id, entry] of Object.entries(L.sites)) {
    itemRow(
      'connected',
      toolName(id),
      entry[1]
        .split(' ')
        .filter((x) => !x.startsWith('www.') || !entry[1].includes(x.slice(4) + ' '))
        .join(' · ') + (id === 'openrouter' ? ' /chat' : ''),
      [
        btn('Selectors', 'outline small', () => selectorDialog(id)),
        btn(state.limits[id] ? 'Edit budget' : 'Set budget', 'link', () => budgetDialog(id)),
      ],
    );
  }
  itemRow('connected', toolName('other'), 'Manual entries only', [
    btn('Set budget', 'link', () => budgetDialog('other')),
  ]);
}
function render() {
  const tab = ['#settings', '#sites'].includes(location.hash) ? location.hash : '#overview';
  for (const el of document.querySelectorAll('.page')) el.hidden = '#' + el.id !== tab;
  for (const a of document.querySelectorAll('nav a'))
    a.setAttribute('aria-current', a.hash === tab ? 'page' : 'false');
  if (tab === '#sites') sites();
  else if (tab === '#overview') overview();
}
window.onhashchange = () => {
  render();
  window.scrollTo(0, 0);
};
$('range').onclick = (e) => {
  if (e.target.value) {
    period = e.target.value;
    overview();
  }
};
$('edit').onclick = $('budget').onclick = () => budgetDialog();
$('csv').title = 'All saved dates and tools';
$('csv').onclick = () => {
  const blob = new Blob([L.csv(state)], { type: 'text/csv;charset=utf-8;' });
  const a = make('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'Token-Ledger-' + L.day() + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};
$('test').onclick = async () => {
  $('test').disabled = true;
  $('diagnostic').textContent = 'Checking this installation…';
  try {
    const result = await api('selfCheck');
    $('diagnostic').textContent =
      'Local checks passed. ' +
      result.profiles +
      ' built-in profiles and ' +
      result.custom +
      ' custom sites configured. This check does not contact live chat sites.';
  } catch (err) {
    $('diagnostic').textContent =
      'Check failed. ' +
      err.message +
      ' Reload Token Ledger in Chrome’s extension manager, then refresh your tabs.';
  } finally {
    $('test').disabled = false;
  }
};
$('clear').onclick = () => {
  const { body, d, submit } = dialog(
    'Clear all usage history?',
    async () => {
      await change('clear');
      notify('Usage history cleared.');
    },
    'Clear history',
  );
  body.append(
    make(
      'p',
      'hint',
      'This permanently deletes all entries and provider snapshots in this browser. You can export a CSV first from Overview.',
    ),
  );
  submit.className = 'danger';
  d.showModal();
};
run(startUI)();
