/* Token Ledger's on-page view. The closed shadow tree keeps the UI and the
   site's transcript separate. All numbers are scoped to the current tool. */
(() => {
  if (globalThis.__ledgerWidgetLoaded || window.top !== window || chrome.extension?.inIncognitoContext)
    return;
  const L = globalThis.Ledger,
    site = L.identify(location.href);
  if (!site) return;
  globalThis.__ledgerWidgetLoaded = true;
  const id = site.id,
    name = L.label(id);
  const host = document.createElement('div');
  host.setAttribute('data-token-ledger', 'launcher');
  host.style.cssText =
    'all:initial!important;position:fixed!important;top:0!important;left:0!important;width:0!important;height:0!important;overflow:visible!important;pointer-events:none!important;z-index:2147483647!important;direction:ltr!important;transform:none!important';
  const root = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    *{box-sizing:border-box;letter-spacing:normal;line-height:1.4;font:inherit;direction:ltr;text-align:left;-webkit-text-size-adjust:100%}
    [hidden]{display:none!important}
    .surface{position:fixed;pointer-events:auto;font:13px/1.4 'Segoe UI',Arial,sans-serif;font-variant-numeric:tabular-nums;color:#143c32;color-scheme:light;user-select:none}
    button{border:0;padding:0;margin:0;background:none;color:inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;border-radius:8px}
    button:focus-visible{outline:3px solid #1c9e85;outline-offset:2px}
    .orb{width:50px;height:50px;padding:3px;cursor:grab;touch-action:none;outline:2px solid #fff;border-radius:50%;box-shadow:0 3px 14px #082b2638,0 1px 3px #10261f40;background:#113e34;justify-content:center;transition:box-shadow .15s}
    .orb:hover,.orb[aria-expanded=true]{box-shadow:0 4px 19px #092d2455,0 0 0 4px #80d6b44d}
    .orb.drag{cursor:grabbing}
    .logo{width:43px;height:43px;background:#103f36;position:relative;display:block;border-radius:50%}
    .logo i{background:#f4fff9;position:absolute;left:10px;height:5px;border-radius:3px 0 3px 0}
    .logo i:first-child{width:23px;top:10px;background:#bff28f}
    .logo i:nth-child(2){width:18px;top:18px}
    .logo i:nth-child(3){width:12px;top:26px}
    .logo i:last-child{width:6px;height:6px;top:26px;left:26px;border-radius:50%;background:#bff28f}
    .badge{background:#dbffb3;position:absolute;top:39px;left:50%;transform:translateX(-50%);min-width:26px;max-width:60px;border-radius:20px;font:700 11px/15px 'Segoe UI',Arial,sans-serif;text-align:center;white-space:nowrap;padding:0 6px;border:1px solid #103f36;color:#133d31}
    .orb.idle .badge{background:#e3e8e6;color:#414f4a}
    .panel{background:#fff;padding:0;width:min(316px,calc(100vw - 20px));border-radius:18px;border:1px solid #17392d20;overflow:auto;scrollbar-width:thin;box-shadow:0 14px 50px #102b2429,0 2px 8px #14362a20;overscroll-behavior:contain}
    .line{display:flex;align-items:center;justify-content:space-between;gap:10px}
    .head{padding:14px 15px 12px;gap:9px}
    .title{font-size:17px;font-weight:680;letter-spacing:-.45px;text-overflow:ellipsis;white-space:nowrap;overflow:hidden;min-width:0;flex:1}
    .state{padding:4px 9px;color:#14624b;background:#e6f5e8;font-size:11px;font-weight:600;border-radius:20px;white-space:nowrap;display:flex;gap:5px;align-items:center}
    .state:before{content:'';width:6px;height:6px;background:currentColor;border-radius:50%}
    .idle .state{color:#885222;background:#fff3d8}
    .close{font-size:21px;line-height:1;color:#3b6057;height:26px;width:26px}
    .close:hover,.foot button:hover{background:#eaf3ee}
    .tabs{background:#edf2ef;display:grid;grid-template-columns:1fr 1fr;border-radius:11px;padding:3px;margin:0 13px 12px}
    .tabs button{padding:7px;color:#516b61;font-weight:550;font-size:12px}
    .tabs button[aria-pressed=true]{background:#fff;color:#123d33;box-shadow:0 1px 3px #22423625}
    .box{background:#103f36;border-radius:13px;margin:0 12px;color:#fff;padding:15px}
    .kicker{color:#d5ebdf;font-size:12px}
    .main{font-size:34px;letter-spacing:-1.2px;font-weight:660;line-height:1.25;margin:1px 0;overflow-wrap:anywhere}
    .entries{font-size:11px;color:#cbe8dd;white-space:nowrap;align-self:flex-end;padding-bottom:5px}
    .rail{position:relative;height:6px;background:#7ac6b8;overflow:hidden;border-radius:5px;margin:11px 0}
    .rail div{background:#bff28f;height:100%;border-radius:4px}
    .pair{display:grid;grid-template-columns:1fr 1fr;gap:9px}
    .amount{display:flex;align-items:center;gap:5px;color:#dceddf;font-size:12px}
    .amount:before{content:'';background:#bff28f;border-radius:50%;width:7px;height:7px}
    .amount.out:before{background:#7ac6b8}
    .number{font-size:15px;color:white;font-weight:650;overflow-wrap:anywhere;margin-top:3px}
    .number span{font-weight:400;font-size:11px;color:#d3e8df;white-space:nowrap;margin-left:6px}
    .note{font-size:11.5px;color:#546d63;margin:9px 16px 0}
    .other{padding:12px 16px;font-size:12px}
    .other span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    b{font-weight:650}
    .balance{font-size:12px;margin:0 16px;padding:10px 0;border-top:1px solid #dfebe5}
    .balance .rail{height:5px;background:#e5eee9;margin:7px 0}
    .balance .rail div{background:#13795e}
    .cap{font-size:11px;color:#546d63}
    .balance .line + .line{margin-top:4px}
    .provider .line{margin-top:4px}
    .foot{padding:8px 11px;gap:2px;border-top:1px solid #dfebe5;flex-wrap:wrap}
    .foot button{color:#146251;font-size:11.5px;padding:6px 5px;font-weight:600}
    .foot .dash{background:#103f36;color:white;padding:7px 10px}
    .foot .dash:hover{background:#195949}
    @media print{.surface{display:none!important}}
  `);
  root.adoptedStyleSheets = [sheet];
  function el(parent, tag, cls, value) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (value !== undefined) node.textContent = value;
    parent.append(node);
    return node;
  }
  const div = (p, cls, v) => el(p, 'div', cls, v);
  function button(p, cls, title, fn) {
    const b = el(p, 'button', cls, title);
    b.type = 'button';
    if (fn)
      b.addEventListener('click', (e) => {
        if (e.isTrusted) fn(e);
      });
    return b;
  }
  const bubble = button(root, 'surface orb'),
    logo = el(bubble, 'span', 'logo');
  logo.ariaHidden = 'true';
  for (let i = 0; i < 4; i++) el(logo, 'i');
  const badge = el(bubble, 'span', 'badge');
  bubble.setAttribute('aria-expanded', 'false');
  bubble.setAttribute('aria-controls', 'token-ledger-panel');
  bubble.setAttribute(
    'aria-description',
    'Drag to move. With the icon focused, use arrow keys to move and Enter to open.',
  );
  const panel = div(root, 'surface panel');
  panel.id = 'token-ledger-panel';
  panel.role = 'dialog';
  panel.ariaLabel = name + ' token usage';
  panel.hidden = true;
  const top = div(panel, 'line head');
  const title = div(top, 'title', name);
  title.title = name;
  const status = el(top, 'span', 'state', 'Tracking');
  const close = button(top, 'close', '×', () => show(false, true));
  close.ariaLabel = 'Close usage panel';
  const tabs = div(panel, 'tabs');
  const here = button(tabs, '', 'This page', () => {
    across = false;
    paint();
  });
  const all = button(tabs, '', 'All pages', () => {
    across = true;
    paint();
  });
  const box = div(panel, 'box');
  div(box, 'kicker', 'Estimated visible tokens today');
  const row = div(box, 'line');
  const total = div(row, 'main', '0'),
    entries = div(row, 'entries');
  const rail = div(box, 'rail'),
    split = div(rail);
  const pair = div(box, 'pair');
  const parts = ['Input', 'Output'].map((label, i) => {
    const col = div(pair);
    div(col, 'amount' + (i ? ' out' : ''), label);
    const n = div(col, 'number');
    return { n: el(n, 'b'), share: el(n, 'span') };
  });
  const note = div(panel, 'note');
  const extra = div(panel, 'line other'),
    extraText = el(extra, 'span'),
    extraCount = el(extra, 'b');
  const budget = div(panel, 'balance'),
    bal = div(budget, 'line');
  const budgetName = el(bal, 'b'),
    used = el(bal, 'span'),
    fill = div(div(budget, 'rail')),
    left = div(budget, 'cap');
  const provider = div(panel, 'balance provider');
  const foot = div(panel, 'line foot');
  button(foot, '', 'Reset position', () => save('reset'));
  const hide = button(foot, '', 'Hide icon', () => save('hide'));
  hide.title = 'Show again from the Token Ledger toolbar popup';
  button(foot, 'dash', 'Dashboard', async () => {
    if (await message({ type: 'openLedger' })) show(false, false);
  });
  let view = null,
    across = false,
    px = 0,
    py = 0,
    drag = null,
    skipClick = false,
    requestNo = 0,
    route = '',
    day = '',
    minute = -1;
  const clamp = (x, a, b) => Math.max(a, Math.min(Math.max(a, b), x));
  const viewport = () => {
    const w = document.documentElement.clientWidth || innerWidth,
      h = innerHeight;
    return { w, h, rangeX: Math.max(0, w - 50 - 24), rangeY: Math.max(0, h - 58 - 24) };
  };
  function layout(x, y) {
    const { w, h, rangeX, rangeY } = viewport();
    px = Math.round(clamp(x, 12, 12 + rangeX));
    py = Math.round(clamp(y, 12, 12 + rangeY));
    bubble.style.left = px + 'px';
    bubble.style.top = py + 'px';
    if (panel.hidden) return;
    panel.style.maxHeight = Math.max(60, h - 20) + 'px';
    const width = panel.offsetWidth;
    let left = px - width - 13,
      top = py + 25 - panel.offsetHeight / 2;
    if (left < 10 && px + 63 + width <= w - 10) left = px + 63;
    else if (left < 10) {
      left = clamp(px + 25 - width / 2, 10, w - width - 10);
      const above = py - 20,
        below = h - py - 78;
      if (Math.max(above, below) > 145) {
        panel.style.maxHeight = Math.max(above, below) + 'px';
        top = above >= below ? py - 10 - panel.offsetHeight : py + 68;
      } else top = 10;
    }
    panel.style.left = Math.round(clamp(left, 10, w - width - 10)) + 'px';
    panel.style.top = Math.round(clamp(top, 10, h - panel.offsetHeight - 10)) + 'px';
  }
  function restore() {
    if (!view || !host.isConnected) return;
    const { rangeX, rangeY } = viewport();
    const { x, y } = view.settings;
    layout(12 + (x ?? 1) * rangeX, 12 + (y ?? 0.68) * rangeY);
  }
  function show(open, focus = false) {
    panel.hidden = !open;
    bubble.setAttribute('aria-expanded', String(open));
    if (open) {
      across = false;
      paint();
      refresh();
      if (focus) here.focus({ preventScroll: true });
    } else if (focus) bubble.focus({ preventScroll: true });
  }
  function paint() {
    if (!view || view.settings.hidden || !chrome.runtime.id) {
      show(false);
      host.remove();
      drag = null;
      return;
    }
    if (!host.isConnected) document.documentElement.append(host);
    const local = view.local,
      siteStats = view.site,
      scope = across ? siteStats : local;
    const m = view.meter;
    const text = name + ' · ' + L.fmt(local.total) + ' tokens on this page today';
    bubble.ariaLabel = 'Token Ledger · ' + text;
    bubble.title = text + ' · Click for details or drag to move';
    badge.textContent = view.paused ? 'II' : L.compact(local.total);
    bubble.classList.toggle('idle', view.paused);
    panel.classList.toggle('idle', view.paused);
    bubble.style.background = m
      ? 'conic-gradient(' +
        (m.ratio >= 1 ? '#ff9877' : m.ratio >= 0.8 ? '#ffd37c' : '#bff28f') +
        ' ' +
        Math.min(100, m.ratio * 100) +
        '%, #3e685f 0)'
      : '#103f36';
    status.textContent = view.paused ? 'Paused' : 'Tracking';
    if (panel.hidden) {
      if (!drag) restore();
      return;
    }
    here.setAttribute('aria-pressed', String(!across));
    all.setAttribute('aria-pressed', String(across));
    total.textContent = L.fmt(scope.total);
    entries.textContent = L.fmt(scope.turns) + (scope.turns === 1 ? ' entry' : ' entries');
    rail.style.background = scope.total ? '#7ac6b8' : '#41685f';
    split.style.width = (scope.total ? (100 * scope.input) / scope.total : 0) + '%';
    [scope.input, scope.output].forEach((n, i) => {
      parts[i].n.textContent = L.fmt(n);
      parts[i].share.textContent = L.percent(n, scope.total);
    });
    note.textContent = view.paused
      ? 'Automatic tracking is paused.'
      : !across && view.waiting
        ? view.waiting === 1
          ? '1 prompt has no detected reply.'
          : view.waiting + ' prompts have no detected reply.'
        : !scope.turns
          ? across
            ? 'No usage recorded for this tool today.'
            : 'Send a new prompt to track this page.'
          : '';
    note.hidden = !note.textContent;
    extraText.textContent = across ? 'This page today' : name + ' today · all pages';
    extraCount.textContent = L.fmt((across ? local : siteStats).total) + ' tokens';
    budget.hidden = !m;
    if (m) {
      budgetName.textContent = L.periods[m.period] + ' tool budget';
      used.textContent = L.percent(m.used, m.amount) + ' used';
      fill.style.width = Math.min(100, m.ratio * 100) + '%';
      fill.style.background = m.ratio >= 1 ? '#b03923' : m.ratio >= 0.8 ? '#b1771d' : '#13795e';
      left.textContent =
        L.fmt(m.left) + ' of ' + L.fmt(m.amount) + ' tokens left · ' + L.percent(m.left, m.amount) + ' left';
    }
    provider.replaceChildren();
    provider.hidden = !view.snap;
    if (view.snap) {
      const mins = Math.max(0, Math.floor((Date.now() - view.snap.at) / 60000));
      div(
        provider,
        'cap',
        'Provider snapshot · ' +
          (mins >= 60 ? Math.floor(mins / 60) + 'h ago' : mins ? mins + 'm ago' : 'just now'),
      );
      for (const { name, unit, left } of view.snap.values) {
        const line = div(provider, 'line');
        el(line, 'span', '', name);
        el(
          line,
          'b',
          '',
          unit === '%'
            ? L.fmt(100 - left) + '% used · ' + L.fmt(left) + '% left'
            : L.fmt(left) + ' ' + unit + ' left',
        );
      }
    }
    if (!drag) restore();
  }
  async function message(data) {
    try {
      if (!chrome.runtime.id) return null;
      const result = await chrome.runtime.sendMessage(data);
      return result?.ok ? result.value : null;
    } catch {
      return null;
    }
  }
  async function refresh(data) {
    const n = ++requestNo;
    route = location.href;
    day = L.day();
    minute = Math.floor(Date.now() / 60000);
    if (!chrome.runtime.id || L.identify(route)?.id !== id || (data && !site.builtin && !data.custom[id])) {
      view = null;
      paint();
      return;
    }
    let page;
    try {
      page = await L.pageId(route);
    } catch {}
    const next = data ? L.pageUsage(data, id, page) : await message({ type: 'widgetView', page });
    if (n !== requestNo) return;
    view = next;
    paint();
  }
  async function save(action, fields = {}) {
    if (!(await message({ type: 'widget', action, ...fields }))) {
      restore();
      return;
    }
    if (action === 'hide') show(false);
  }
  const persist = () => {
    const { rangeX, rangeY } = viewport();
    const x = clamp((px - 12) / (rangeX || 1), 0, 1),
      y = clamp((py - 12) / (rangeY || 1), 0, 1);
    if (view) view.settings = { ...view.settings, x, y };
    save('place', { x, y });
  };
  bubble.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || !e.isPrimary || e.button !== 0) return;
    skipClick = false;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: px, top: py, moved: false };
    bubble.setPointerCapture(e.pointerId);
  });
  bubble.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id || !e.isTrusted) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    bubble.classList.add('drag');
    layout(drag.left + dx, drag.top + dy);
  });
  function endDrag(e) {
    if (!drag || drag.id !== e.pointerId) return;
    const moved = drag.moved;
    drag = null;
    bubble.classList.remove('drag');
    if (moved) {
      skipClick = true;
      persist();
    }
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    bubble.addEventListener(type, endDrag);
  bubble.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    if (!skipClick || e.detail === 0) show(panel.hidden, e.detail === 0);
    skipClick = false;
  });
  bubble.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 48 : 12;
    const delta = { ArrowDown: [0, step], ArrowUp: [0, -step], ArrowRight: [step, 0], ArrowLeft: [-step, 0] }[
      e.key
    ];
    if (!delta || !e.isTrusted) return;
    e.preventDefault();
    layout(px + delta[0], py + delta[1]);
    persist();
  });
  for (const type of [
    'pointerdown',
    'pointerup',
    'click',
    'dblclick',
    'keydown',
    'keyup',
    'mousedown',
    'mouseup',
  ])
    root.addEventListener(type, (e) => e.stopPropagation());
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!panel.hidden && e.target !== host) show(false);
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !panel.hidden) {
        show(false, e.target === host);
        if (e.target === host) e.stopPropagation();
      }
    },
    true,
  );
  window.addEventListener('resize', restore);
  window.visualViewport?.addEventListener('resize', restore);
  const changed = () => refresh();
  window.addEventListener('pageshow', changed);
  window.addEventListener('popstate', changed);
  window.addEventListener('hashchange', changed);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.ledger) refresh(changes.ledger.newValue);
  });
  const tick = setInterval(() => {
    if (!chrome.runtime?.id) {
      host.remove();
      clearInterval(tick);
      return;
    }
    if (
      !document.hidden &&
      (route !== location.href ||
        day !== L.day() ||
        (!panel.hidden && minute !== Math.floor(Date.now() / 60000)))
    )
      refresh();
  }, 800);
  refresh();
})();
