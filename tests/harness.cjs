// Test double for Chrome APIs. Production code and the tokenizer run unchanged.
const { readFileSync } = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm');
const base = path.resolve(__dirname, '../extension');
const source = (f) => readFileSync(path.join(base, f), 'utf8');
function harness() {
  let ledger, background, configInstalled, removed;
  const local = {},
    session = {};
  const observers = [],
    scripts = new Map(),
    grants = new Set(),
    badge = {};
  const noop = { addListener() {} };
  const chrome = {
    runtime: {
      id: 'test',
      openOptionsPage: async () => {},
      getManifest: () => require('../extension/manifest.json'),
      getURL: (s) => 'chrome-extension://test/' + s,
      onMessage: { addListener: (fn) => (background = fn) },
      onInstalled: { addListener: (fn) => (configInstalled = fn) },
      onStartup: noop,
    },
    action: {
      setBadgeText: async (r) => (badge.text = r.text),
      setBadgeBackgroundColor: async (r) => (badge.color = r.color),
      setTitle: async (r) => (badge.title = r.title),
    },
    storage: {
      session: {
        get: async (key) => ({ [key]: session[key] }),
        set: async (obj) => Object.assign(session, obj),
        remove: async (key) => {
          delete session[key];
        },
        clear: async () => {
          for (const k of Object.keys(session)) delete session[k];
        },
      },
      local: {
        get: async (key) => (key === 'ledger' ? { ledger: structuredClone(ledger) } : { [key]: local[key] }),
        remove: async (key) => {
          delete local[key];
        },
        set: async (values) => {
          if (!('ledger' in values)) {
            Object.assign(local, values);
            return;
          }
          const change = {
            ledger: { oldValue: structuredClone(ledger), newValue: structuredClone(values.ledger) },
          };
          ledger = structuredClone(values.ledger);
          for (const fn of observers) fn(change);
        },
      },
    },
    alarms: { onAlarm: noop, create: async () => {} },
    scripting: {
      getRegisteredContentScripts: async ({ ids } = {}) =>
        [...scripts.values()].filter((x) => !ids || ids.includes(x.id)),
      updateContentScripts: async (items) =>
        items.forEach((item) => scripts.set(item.id, { ...scripts.get(item.id), ...item })),
      registerContentScripts: async (items) => items.forEach((s) => scripts.set(s.id, s)),
      unregisterContentScripts: async (opt) => opt.ids.forEach((id) => scripts.delete(id)),
    },
    permissions: {
      onRemoved: { addListener: (fn) => (removed = fn) },
      contains: async (opt) => opt.origins.every((p) => grants.has(p)),
    },
  };
  const ctx = vm.createContext({
    chrome,
    crypto,
    console,
    URL,
    TextEncoder,
    TextDecoder,
    structuredClone,
    importScripts: (...paths) => paths.forEach((f) => vm.runInContext(source(f), ctx, { filename: f })),
  });
  vm.runInContext(source('worker.js'), ctx, { filename: 'worker.js' });
  function send(msg, url = 'chrome-extension://test/dashboard.html', extra = {}) {
    return new Promise((resolve) => {
      background(msg, { id: 'test', url, tab: { id: 1, incognito: false }, frameId: 0, ...extra }, resolve);
    });
  }
  return {
    send,
    access: () => ledger,
    grants,
    scripts,
    observers,
    badge,
    install: configInstalled,
    removed,
    source,
    base,
  };
}
module.exports = harness;
