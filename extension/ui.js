'use strict';
const L = globalThis.Ledger,
  $ = (id) => document.getElementById(id);
let state = L.initial(),
  active = 'other';
function make(type, cls, value) {
  const el = document.createElement(type);
  if (cls) el.className = cls;
  if (value !== undefined) el.textContent = value;
  return el;
}
const icons = {
  right: 'M9 6l6 6-6 6',
  arrow: 'M5 19 19 5M6 5h13v13',
  plus: 'M12 5v14M5 12h14',
  lock: 'M6 10h12a1 1 0 0 1 1 1v9H5v-9a1 1 0 0 1 1-1m2 0V7a4 4 0 1 1 8 0v3m-4 4v2',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
};
const toolIcons = {
  claude: 'M12 3v18M3 12h18M5.64 5.64l12.72 12.72M18.36 5.64 5.64 18.36',
  chatgpt:
    'M12 8.9L15.98 6.6A3.52 3.52 0 0 1 18.67 12.75L14.68 10.45M14.68 10.45L18.67 12.75A3.52 3.52 0 0 1 14.68 18.15L14.68 13.55M14.68 13.55L14.68 18.15A3.52 3.52 0 0 1 8.02 17.4L12 15.1M12 15.1L8.02 17.4A3.52 3.52 0 0 1 5.33 11.25L9.32 13.55M9.32 13.55L5.33 11.25A3.52 3.52 0 0 1 9.32 5.85L9.32 10.45M9.32 10.45L9.32 5.85A3.52 3.52 0 0 1 15.98 6.6L12 8.9',
};
function svgIcon(d) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
    p = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', d);
  svg.append(p);
  return svg;
}
document.querySelectorAll('[data-icon]').forEach((el) => {
  el.append(svgIcon(icons[el.dataset.icon]));
});
const notice = make('div', 'toast');
notice.role = 'status';
notice.hidden = true;
document.body.append(notice);
let timer;
function notify(text) {
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (notice.hidden = true), 4200);
}
async function api(type, fields = {}) {
  const result = await chrome.runtime.sendMessage({ type, ...fields });
  if (!result?.ok)
    throw Error(result?.error || 'Extension unavailable. Reload the extension and refresh the tab.');
  return result.value;
}
function run(task) {
  return (...args) =>
    Promise.resolve()
      .then(() => task(...args))
      .catch((e) => notify(e.message));
}
function btn(title, cls, action) {
  const b = make('button', cls, title);
  b.type = 'button';
  b.onclick = run(action);
  return b;
}
function toolName(id) {
  const name = make('div', 'toolName'),
    glyph = toolIcons[id],
    mark = make('span', 'mark', glyph ? undefined : L.label(id).slice(0, 1).toUpperCase());
  if (glyph) mark.append(svgIcon(glyph));
  mark.style.setProperty('--ink', L.sites[id]?.[2] || '#416b5e');
  name.append(mark, make('b', '', L.label(id)));
  return name;
}
function ids() {
  return [
    ...new Set([
      ...Object.keys(L.sites),
      ...Object.keys(state.custom),
      'other',
      ...Object.values(state.days).flatMap(Object.keys),
      ...Object.keys(state.limits),
    ]),
  ].filter((id) => id !== 'all');
}
function entries(period) {
  return ids()
    .map((id) => ({ id, ...L.totals(state, period, id) }))
    .filter((n) => n.turns > 0)
    .sort((a, b) => b.total - a.total);
}
function bar(fraction, color) {
  const rail = make('div', 'rail'),
    fill = make('div');
  fill.style.width = Math.min(100, fraction * 100) + '%';
  if (color) fill.style.backgroundColor = color;
  rail.append(fill);
  return rail;
}
function snapshot(id) {
  const snap = state.snapshots[id],
    age = snap ? Date.now() - snap.at : Infinity;
  const box = make('div', 'snapshot');
  if (age >= 86400000) return null;
  const mins = Math.max(0, Math.floor(age / 60000));
  box.append(
    make(
      'p',
      'stamp',
      'Provider snapshot · ' +
        (mins >= 60 ? Math.floor(mins / 60) + 'h ago' : mins ? mins + 'm ago' : 'just now'),
    ),
  );
  for (const { name, unit, left } of snap.values) {
    const row = make('div', 'line');
    row.append(
      make('span', '', name),
      make(
        'b',
        '',
        unit === '%'
          ? L.fmt(100 - left) + '% used · ' + L.fmt(left) + '% left'
          : L.fmt(left) + ' ' + unit + ' left',
      ),
    );
    box.append(row);
    if (unit === '%')
      box.append(bar((100 - left) / 100, left <= 0 ? '#b03923' : left <= 20 ? '#ae6318' : '#20745f'));
  }
  return box;
}
const help = { claude: 'Settings → Usage', chatgpt: 'Settings → Usage', gemini: 'Settings → Usage limits' };
function dialog(title, action, save = 'Save') {
  const d = make('dialog'),
    form = make('form'),
    head = make('div', 'line'),
    body = make('div', 'fields');
  const close = btn('×', 'x', () => d.close());
  close.ariaLabel = 'Close';
  head.append(make('h2', '', title), close);
  const foot = make('div', 'actions'),
    submit = make('button', '', save),
    warn = make('p', 'warn');
  warn.role = 'alert';
  submit.type = 'submit';
  foot.append(
    btn('Cancel', 'outline', () => d.close()),
    submit,
  );
  form.append(head, body, warn, foot);
  d.append(form);
  document.body.append(d);
  d.onclose = () => d.remove();
  form.onsubmit = async (e) => {
    e.preventDefault();
    submit.disabled = true;
    warn.textContent = '';
    try {
      await action();
      d.close();
    } catch (err) {
      warn.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  };
  return { d, body, submit, foot, warn };
}
function field(parent, title, kind, items = {}) {
  const lab = make('label', '', title);
  const el = make(['select', 'textarea'].includes(kind) ? kind : 'input');
  if (kind === 'select') for (const [key, name] of Object.entries(items)) el.add(new Option(name, key));
  if (el.tagName === 'INPUT') el.type = kind;
  if (kind === 'number') {
    el.min = 0;
    el.max = 1e9;
    el.step = 1;
    el.placeholder = '0';
  }
  el.autocomplete = 'off';
  lab.append(el);
  parent.append(lab);
  return el;
}
function budgetDialog(id = 'all') {
  const { d, body, foot } = dialog(
    'Personal budget',
    async () => {
      await change('budget', { id: sel.value, period: per.value, amount: Number(amount.value) });
      notify('Budget saved.');
    },
    'Save budget',
  );
  const sel = field(
    body,
    'Tool',
    'select',
    Object.fromEntries(['all', ...ids()].map((k) => [k, L.label(k)])),
  );
  sel.value = id;
  const per = field(body, 'Reset', 'select', L.periods),
    amount = field(body, 'Token budget', 'number');
  amount.min = 1;
  amount.required = true;
  amount.placeholder = 'e.g. 10000';
  const hint = make('p', 'hint');
  body.append(hint);
  const remove = btn('Remove', 'link', async () => {
    await change('budget', { id: sel.value, period: per.value, amount: 0 });
    d.close();
    notify('Budget removed.');
  });
  foot.prepend(remove);
  per.onchange = () => {
    const total = L.totals(state, per.value, sel.value).total;
    hint.textContent =
      L.fmt(total) + ' tokens counted this period. This is your own budget, separate from your plan.';
  };
  sel.onchange = () => {
    const limit = state.limits[sel.value];
    per.value = limit?.period || 'day';
    amount.value = limit?.amount || '';
    remove.hidden = !limit;
    per.onchange();
  };
  sel.onchange();
  d.showModal();
}
function manualDialog() {
  const uid = crypto.randomUUID();
  const { d, body } = dialog(
    'Add usage',
    async () => {
      const asText = mode.value === 'text';
      await change('log', {
        uid,
        id: sel.value,
        asText,
        input: asText ? prompt.value : Number(input.value),
        output: asText ? reply.value : Number(output.value),
      });
      notify('Entry added to today’s usage.');
    },
    'Add entry',
  );
  const sel = field(body, 'Tool', 'select', Object.fromEntries(ids().map((k) => [k, L.label(k)])));
  sel.value =
    ids().includes(active) && active !== 'other'
      ? active
      : active === 'other' && document.body.classList.contains('popup')
        ? 'other'
        : 'chatgpt';
  const mode = field(body, 'Entry method', 'select', {
    numbers: 'Enter token counts',
    text: 'Count pasted text locally',
  });
  const numeric = make('div', 'twocol'),
    texts = make('div', 'fields'),
    hint = make('p', 'hint');
  body.append(numeric, texts, hint);
  const input = field(numeric, 'Input tokens', 'number'),
    output = field(numeric, 'Output tokens', 'number');
  const prompt = field(texts, 'Prompt', 'textarea'),
    reply = field(texts, 'Reply', 'textarea');
  let wait,
    seq = 0;
  function update() {
    clearTimeout(wait);
    const n = ++seq;
    numeric.hidden = mode.value === 'text';
    texts.hidden = !numeric.hidden;
    input.disabled = output.disabled = numeric.hidden;
    hint.textContent = 'Only add usage that hasn’t already been counted.';
    if (!texts.hidden)
      wait = setTimeout(async () => {
        try {
          const [a, b] = await Promise.all([
            api('count', { value: prompt.value }),
            api('count', { value: reply.value }),
          ]);
          if (n === seq)
            hint.textContent =
              L.fmt(a) + ' in + ' + L.fmt(b) + ' out = ' + L.fmt(a + b) + ' tokens · Text stays local.';
        } catch (e) {
          hint.textContent = e.message;
        }
      }, 160);
  }
  mode.onchange = prompt.oninput = reply.oninput = update;
  update();
  d.showModal();
}
function draw() {
  $('pause').classList.toggle('off', state.paused);
  $('pause').lastElementChild.textContent = state.paused ? 'Paused' : 'Tracking';
  $('pause').title = state.paused ? 'Resume automatic tracking' : 'Pause automatic tracking';
  render();
}
async function change(type, args) {
  state = await api(type, args);
  draw();
}
async function startUI() {
  $('pause').onclick = run(() => change('pause', { value: !state.paused }));
  $('manual').onclick = manualDialog;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.ledger?.newValue) {
      state = changes.ledger.newValue;
      draw();
    }
  });
  state = await api('get');
  draw();
  setInterval(draw, 60000);
}
