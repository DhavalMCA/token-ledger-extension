'use strict';
importScripts('core.js', 'lib/count.js');
const L = globalThis.Ledger;
let tail = Promise.resolve();
function serial(task) {
  const current = tail.then(task, task);
  tail = current.catch(() => {});
  return current;
}
const read = async () => (await chrome.storage.local.get('ledger')).ledger || L.initial();
const messageId = /^[0-9a-f-]{36}$/;
const validNumber = (n) => Number.isInteger(n) && n >= 0 && n <= 1000000000;
function tokens(value) {
  if (typeof value !== 'string' || value.length > 2000000)
    throw Error('Use up to 2 million characters per field.');
  return countText(value);
}
async function updateBadge(data) {
  const today = L.totals(data);
  const risk = Math.max(0, ...Object.keys(data.limits).map((id) => L.meter(data, id).ratio));
  const color = data.paused ? '#626c6a' : risk >= 1 ? '#b03923' : risk >= 0.8 ? '#9c530f' : '#126553';
  await Promise.all([
    chrome.action.setBadgeText({
      text: data.paused ? 'II' : today.total ? L.compact(today.total).slice(0, 4) : '',
    }),
    chrome.action.setBadgeBackgroundColor({ color }),
    chrome.action.setTitle({
      title: 'Token Ledger · ' + (data.paused ? 'Paused' : L.fmt(today.total) + ' estimated visible tokens today'),
    }),
  ]);
}
async function write(data) {
  await chrome.storage.local.set({ ledger: data });
  await updateBadge(data).catch(() => {});
}
const config = (data, site) => ({
  allowed: !!site && (site.builtin || !!data.custom[site.id]),
  paused: data.paused,
  epoch: data.epoch,
  selectors: (site?.builtin ? data.profiles?.[site.id] : data.custom[site?.id])?.selectors || {},
});
// Session-scoped matching for a ChatGPT page refresh. Never persist prompt text or URLs.
const pendingKey = (sender) => 'pending-chatgpt-' + sender.tab.id;
async function fingerprint(uid, value) {
  const bytes = new TextEncoder().encode(uid + '|' + value);
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join('.');
}
async function pendingFor(data, sender) {
  const key = pendingKey(sender);
  const pending = (await chrome.storage.session.get(key))[key];
  if (!pending) return null;
  const r = data.receipts[pending.uid];
  if (!r || r.output || r.tool !== 'chatgpt' || pending.epoch !== data.epoch || Date.now() - r.at > 600000) {
    await chrome.storage.session.remove(key);
    return null;
  }
  const path = new URL(sender.url).pathname;
  if (
    pending.page !== (await fingerprint(pending.uid, path)) &&
    !(pending.newChat && /^\/c\/[^/]+/.test(path))
  )
    return null;
  return { uid: pending.uid, at: r.at, match: pending.match, revision: r.revision || 0 };
}
async function rememberPending(msg, sender, first) {
  const key = pendingKey(sender);
  if (msg.output) {
    const prev = (await chrome.storage.session.get(key))[key];
    if (prev && (first || prev.uid === msg.uid)) await chrome.storage.session.remove(key);
  } else if (first) {
    const path = new URL(sender.url).pathname;
    const page = await fingerprint(msg.uid, path);
    const match = await fingerprint(msg.uid, msg.input.replace(/\s+/g, ' ').trim());
    await chrome.storage.session.set({
      [key]: { uid: msg.uid, epoch: msg.epoch, match, page, newChat: path === '/' || path === '/new' },
    });
  }
}
function setWidget(data, id, msg) {
  data.widgets ??= {};
  const opts = (data.widgets[id] ??= {});
  if (msg.action === 'show') opts.hidden = false;
  else if (msg.action === 'hide') opts.hidden = true;
  else if (msg.action === 'reset') {
    delete opts.x;
    delete opts.y;
    opts.hidden = false;
  } else if (msg.action === 'place' && [msg.x, msg.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) {
    opts.x = msg.x;
    opts.y = msg.y;
  } else throw Error('Invalid floating icon option.');
}
const isUI = (sender) => sender.url?.startsWith(chrome.runtime.getURL(''));
async function handle(msg, sender) {
  if (!msg || sender.id !== chrome.runtime.id) throw Error('Unknown sender.');
  const ui = isUI(sender);
  if (ui && msg.type === 'count') return tokens(msg.value);
  const data = await read();
  if (!ui) {
    const site = L.identify(sender.url);
    if (!sender.tab || sender.frameId !== 0 || sender.tab.incognito || !site) return null;
    const cfg = config(data, site);
    if (msg.type === 'config') {
      if (site.id === 'chatgpt' && !cfg.paused && cfg.allowed)
        cfg.pending = await pendingFor(data, sender).catch(() => null);
      return cfg;
    }
    if (!cfg.allowed) return null;
    if (msg.type === 'widgetView') return L.pageUsage(data, site.id, msg.page);
    if (msg.type === 'widget') {
      setWidget(data, site.id, msg);
      await write(data);
      return true;
    }
    if (msg.type === 'openLedger') {
      await chrome.runtime.openOptionsPage();
      return true;
    }
    if (cfg.paused || msg.epoch !== cfg.epoch) return null;
    if (msg.type === 'turn' && messageId.test(msg.uid)) {
      const r = data.receipts[msg.uid];
      if (r?.repaired) return { saved: true, repaired: true };
      let imageTokens = 0;
      if (!r && site.id === 'claude' && Array.isArray(msg.images)) {
        if (msg.images.length > 100) throw Error('Too many images in one message.');
        const highRes = !!msg.highRes;
        for (const img of msg.images) {
          if (
            !img ||
            !Number.isInteger(img.width) ||
            !Number.isInteger(img.height) ||
            img.width < 1 ||
            img.height < 1 ||
            img.width > 100000 ||
            img.height > 100000
          )
            throw Error('Invalid image dimensions.');
          imageTokens += L.claudeImageTokens(img.width, img.height, highRes);
        }
      }
      if (!r && !msg.input && !imageTokens) return null;
      if (r && r.tool !== site.id) return null;
      // A page ID is computed asynchronously. Late sends or stream fragments
      // must never roll a completed reply back to an older value.
      const revision = Number.isSafeInteger(msg.revision) && msg.revision > 0 ? msg.revision : 0;
      if (r && ((r.output && !msg.output) || (r.revision && revision <= r.revision))) {
        return { saved: true, stale: true };
      }
      const input = r ? 0 : tokens(msg.input ?? '') + imageTokens;
      const output = tokens(msg.output);
      L.apply(data, site.id, msg.uid, input, output);
      if (revision) data.receipts[msg.uid].revision = revision;
      if (typeof msg.page === 'string' && /^[a-f0-9]{32}$/.test(msg.page))
        data.receipts[msg.uid].page = msg.page;
      if (site.id === 'chatgpt' && (!r || !r.output)) await rememberPending(msg, sender, !r).catch(() => {});
      await write(data);
      return { saved: true };
    }
    if (msg.type === 'limits' && Array.isArray(msg.values)) {
      const values = msg.values
        .slice(0, 6)
        .filter(
          (x) =>
            ['Session', 'Weekly', 'Daily', 'Monthly', 'Plan'].includes(x.name) &&
            ['%', 'tokens', 'messages', 'credits'].includes(x.unit) &&
            Number.isFinite(x.left) &&
            x.left >= 0 &&
            x.left < 1e12 &&
            (x.unit !== '%' || x.left <= 100),
        )
        .map(({ name, unit, left }) => ({ name, unit, left }));
      if (values.length > 0) {
        data.snapshots[site.id] = { at: Date.now(), values };
        await write(data);
      }
      return true;
    }
    return null;
  }
  const id = msg.id;
  const known =
    typeof id === 'string' &&
    (Object.hasOwn(L.sites, id) ||
      Object.hasOwn(data.custom, id) ||
      id === 'other' ||
      Object.values(data.days).some((d) => Object.hasOwn(d, id)) ||
      Object.hasOwn(data.limits, id));
  switch (msg.type) {
    case 'get':
      return data;
    case 'selfCheck': {
      if (tokens('Hello, world!') !== 4 || tokens('こんにちは') !== 1)
        throw Error('Unexpected tokenizer result.');
      const key = 'probe-' + crypto.randomUUID();
      try {
        await chrome.storage.local.set({ [key]: 42 });
        if ((await chrome.storage.local.get(key))[key] !== 42) throw Error('Local storage is unavailable.');
      } finally {
        await chrome.storage.local.remove(key);
      }
      const matches = chrome.runtime.getManifest().content_scripts[0].matches;
      for (const host of L.byHost.keys())
        if (!matches.some((x) => x.startsWith('https://' + host + '/')))
          throw Error('A built-in host is missing.');
      const registered = await chrome.scripting.getRegisteredContentScripts();
      for (const item of Object.values(data.custom)) {
        if (
          !registered.some((x) => x.id === item.script) ||
          !(await chrome.permissions.contains({ origins: [item.pattern] }))
        )
          throw Error('Check the permissions for your custom sites.');
      }
      return { profiles: Object.keys(L.sites).length, custom: Object.keys(data.custom).length };
    }
    case 'widget':
      if (!Object.hasOwn(L.sites, id) && !Object.hasOwn(data.custom, id))
        throw Error('Enable this site first.');
      setWidget(data, id, msg);
      break;
    case 'pause':
      data.paused = !!msg.value;
      data.epoch++;
      break;
    case 'clear':
      data.days = {};
      data.receipts = {};
      data.snapshots = {};
      await chrome.storage.session.clear().catch(() => {});
      data.epoch++;
      break;
    case 'budget':
      if ((id !== 'all' && !known) || !validNumber(msg.amount) || !Object.hasOwn(L.periods, msg.period))
        throw Error('Choose a valid budget and period.');
      if (msg.amount === 0) delete data.limits[id];
      else data.limits[id] = { amount: msg.amount, period: msg.period };
      break;
    case 'repairMany': {
      if (id !== 'chatgpt' || !Array.isArray(msg.items) || !msg.items.length || msg.items.length > 12)
        throw Error('Choose up to 12 replies.');
      const seen = new Set();
      const edits = msg.items.map(({ uid, output }) => {
        const r = data.receipts[uid];
        if (
          !messageId.test(uid) ||
          !r ||
          r.manual ||
          r.tool !== id ||
          r.repaired ||
          r.output !== 0 ||
          !data.days[r.date]?.[id] ||
          Date.now() - r.at > 86400000 ||
          seen.has(uid)
        ) {
          throw Error('An entry changed or expired. Close this window and choose Find replies again.');
        }
        seen.add(uid);
        if (typeof output !== 'string' || !output.trim()) throw Error('Choose a completed answer.');
        return { uid, at: r.at, count: tokens(output.trim()) };
      });
      // Validate all selections first and commit their numeric updates together.
      for (const { uid, at, count } of edits) {
        L.apply(data, id, uid, 0, count);
        data.receipts[uid].repaired = true;
        data.receipts[uid].at = at;
      }
      break;
    }
    case 'correct':
    case 'repair': {
      const receipt = data.receipts[msg.uid];
      if (
        !messageId.test(msg.uid) ||
        !receipt ||
        receipt.tool !== id ||
        (msg.type === 'correct'
          ? !receipt.output || receipt.output !== msg.previous
          : receipt.output !== 0) ||
        receipt.manual ||
        !data.days[receipt.date]?.[id]
      )
        throw Error('This entry has already changed. Reopen the popup to check it.');
      if (typeof msg.output !== 'string' || !msg.output.trim())
        throw Error('Select or paste the missing reply.');
      const output = tokens(msg.output.trim());
      L.apply(data, id, msg.uid, 0, output);
      data.receipts[msg.uid].repaired = true;
      data.receipts[msg.uid].at = receipt.at;
      break;
    }
    case 'log': {
      if (!known || !messageId.test(msg.uid)) throw Error('Choose a tool.');
      if (data.receipts[msg.uid]) return data;
      const input = msg.asText ? tokens(msg.input) : msg.input;
      const output = msg.asText ? tokens(msg.output) : msg.output;
      if (!validNumber(input) || !validNumber(output) || !(input + output))
        throw Error('Enter text or at least one token.');
      L.apply(data, id, msg.uid, input, output);
      data.receipts[msg.uid].manual = true;
      break;
    }
    case 'addSite': {
      const site = L.identify(msg.url);
      if (!site || site.builtin || !(await chrome.permissions.contains({ origins: [site.pattern] })))
        throw Error('Site permission is required.');
      if (!data.custom[site.id]) {
        const script = 'ledger-' + crypto.randomUUID();
        await chrome.scripting.registerContentScripts([
          {
            id: script,
            js: ['core.js', 'limits.js', 'widget.js', 'track.js'],
            matches: [site.pattern],
            runAt: 'document_idle',
            persistAcrossSessions: true,
          },
        ]);
        data.custom[site.id] = { script, pattern: site.pattern, selectors: {} };
      }
      break;
    }
    case 'selectors': {
      data.profiles ??= {};
      const item = Object.hasOwn(L.sites, id) ? (data.profiles[id] ??= {}) : data.custom[id];
      if (!item) throw Error('Site is not enabled.');
      item.selectors = {};
      for (const key of ['editor', 'send', 'answer']) {
        const sel = msg[key];
        if (typeof sel !== 'string' || sel.length > 250) throw Error('Use a shorter CSS selector.');
        item.selectors[key] = sel;
      }
      data.epoch++;
      break;
    }
    case 'removeSite': {
      const item = data.custom[id];
      if (item) {
        await unregister(item);
        delete data.custom[id];
        if (data.widgets) delete data.widgets[id];
        data.epoch++;
      }
      break;
    }
    default:
      throw Error('Unsupported action.');
  }
  await write(data);
  return data;
}
async function unregister(item) {
  const scripts = await chrome.scripting.getRegisteredContentScripts({ ids: [item.script] });
  if (scripts.length) await chrome.scripting.unregisterContentScripts({ ids: [item.script] });
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  serial(() => handle(msg, sender)).then(
    (value) => reply({ ok: true, value }),
    (e) => reply({ ok: false, error: e.message || 'Could not save usage.' }),
  );
  return true;
});
async function reconcile() {
  const data = await read();
  const scripts = await chrome.scripting.getRegisteredContentScripts();
  for (const [id, item] of Object.entries(data.custom)) {
    if (!(await chrome.permissions.contains({ origins: [item.pattern] }))) {
      await unregister(item);
      delete data.custom[id];
      if (data.widgets) delete data.widgets[id];
      data.epoch++;
    } else if (scripts.some((s) => s.id === item.script && !s.js?.includes('widget.js'))) {
      await chrome.scripting.updateContentScripts([
        { id: item.script, js: ['core.js', 'limits.js', 'widget.js', 'track.js'] },
      ]);
    } else if (!scripts.some((s) => s.id === item.script)) {
      await chrome.scripting.registerContentScripts([
        {
          id: item.script,
          js: ['core.js', 'limits.js', 'widget.js', 'track.js'],
          matches: [item.pattern],
          runAt: 'document_idle',
          persistAcrossSessions: true,
        },
      ]);
    }
  }
  L.trim(data, Date.now());
  await write(data);
  const next = new Date();
  next.setHours(24, 0, 1, 0);
  await chrome.alarms.create('midnight', { when: next.getTime() });
}
function refresh() {
  serial(reconcile).catch(() => {});
}
chrome.runtime.onInstalled.addListener(refresh);
chrome.runtime.onStartup.addListener(refresh);
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'midnight') refresh();
});
chrome.permissions.onRemoved.addListener(refresh);
