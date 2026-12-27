'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const manifest = require('../extension/manifest.json');
require('../extension/core.js');
require('../extension/limits.js');
require('../extension/lib/count.js');
const L = global.Ledger;
test('all built-in hosts are covered and use exact host boundaries', () => {
  assert.equal(Object.keys(L.sites).length, 15);
  for (const [host, id] of L.byHost) {
    const pattern = manifest.content_scripts[0].matches.find((x) => x.startsWith('https://' + host + '/'));
    assert.ok(pattern, host);
    assert.equal(L.identify(pattern.replace('*', '')).id, id);
  }
  assert.equal(L.identify('https://chatgpt.com.other.test').builtin, false);
  assert.equal(L.identify('https://openrouter.ai/keys'), null);
  assert.equal(L.identify('chrome://settings'), null);
  assert.equal(L.identify('http://untrusted.test'), null);
  assert.equal(L.identify('http://localhost:1234/chat').pattern, 'http://localhost/*');
});
test('offline tokenizer handles multilingual text, punctuation and special markers as literal text', () => {
  for (const [str, n] of [
    ['', 0],
    ['Hello, world!', 4],
    ['2 + 2 = 4', 7],
    ['こんにちは', 1],
    ['નમસ્તે', 4],
    ['नमस्ते', 4],
    ['<|endoftext|>', 7],
  ])
    assert.equal(countText(str), n, str);
});
test('prompt is counted once and updates replace streaming replies even across midnight', () => {
  const d = L.initial(),
    when = new Date(2026, 10, 9, 23, 59, 55).getTime();
  L.apply(d, 'claude', '1', 7, 0, when);
  for (const n of [10, 16, 16, 11]) L.apply(d, 'claude', '1', 7, n, when + 9000);
  assert.deepEqual(L.totals(d, 'day', 'all', when), { input: 7, output: 11, total: 18, turns: 1 });
  assert.equal(L.totals(d, 'day', 'all', when + 9000).total, 0);
});
test('independent tool budgets, including weekly, monthly and over budget', () => {
  const d = L.initial(),
    now = new Date(2026, 11, 7, 9).getTime();
  d.limits.chatgpt = { period: 'week', amount: 25 };
  d.limits.all = { period: 'month', amount: 40 };
  L.apply(d, 'chatgpt', '1', 10, 5, now - 24 * 3600000);
  L.apply(d, 'chatgpt', '2', 9, 1, now);
  L.apply(d, 'gemini', '3', 20, 5, now);
  assert.deepEqual(L.meter(d, 'chatgpt', now), {
    amount: 25,
    period: 'week',
    used: 10,
    left: 15,
    ratio: 0.4,
  });
  assert.equal(L.meter(d, 'all', now).left, 0);
  assert.equal(L.meter(d, 'gemini', now), null);
  assert.equal(L.meter(d, 'all', new Date(2027, 0, 1)).left, 40);
  assert.equal(L.totals(d, '7d', 'all', now).total, 50);
});
test('calendar periods use local dates and Monday resets', () => {
  const d = new Date(2027, 0, 3, 0, 0, 1);
  assert.equal(L.start('week', d), '2026-12-28');
  assert.equal(L.start('month', d), '2027-01-01');
  assert.equal(L.start('7d', d), '2026-12-28');
  assert.equal(L.start('30d', d), '2026-12-05');
});
test('retention removes stale aggregate records, snapshots and receipts', () => {
  const d = L.initial(),
    now = Date.now();
  d.days[L.day(now, -365)] = {};
  d.days[L.day(now, -364)] = {};
  d.snapshots.a = { at: now - 86400001 };
  d.receipts.b = { at: now - 7200001 };
  L.trim(d, now);
  assert.deepEqual(Object.keys(d.days), [L.day(now, -364)]);
  assert.deepEqual(d.snapshots, {});
  assert.deepEqual(d.receipts, {});
});
test('CSV includes totals and guards formula-like site names', () => {
  const d = L.initial();
  L.apply(d, 'site:https://-a.example/*', '1', 20, 30);
  assert.match(L.csv(d), /"'-a.example",20,30,50,1/);
  assert.ok(!L.csv(d).includes('https:'));
});
test('usage settings preserve units and ignore used token counts or ambiguous numbers', () => {
  const parse = LimitReader.parse;
  assert.deepEqual(parse('Current session\n30% used\nWeekly limits\nAll models\n46% remaining'), [
    { name: 'Session', unit: '%', left: 70 },
    { name: 'Weekly', unit: '%', left: 46 },
  ]);
  assert.deepEqual(parse('12,345 tokens left\n11 messages remaining'), [
    { name: 'Plan', unit: 'tokens', left: 12345 },
    { name: 'Plan', unit: 'messages', left: 11 },
  ]);
  assert.deepEqual(parse('Remaining: 38%'), [{ name: 'Plan', unit: '%', left: 38 }]);
  assert.deepEqual(parse('31 tokens used\n100%\nStorage 40% remaining\n120% left'), []);
});
test('multi-line balances, zero values and token labels keep the correct units', () => {
  const parse = LimitReader.parse;
  assert.deepEqual(parse('Tokens remaining: 8,124'), [{ name: 'Plan', unit: 'tokens', left: 8124 }]);
  assert.deepEqual(parse('Weekly limit\n17\n%\nused'), [{ name: 'Weekly', unit: '%', left: 83 }]);
  assert.deepEqual(parse('Daily\n0 tokens left'), [{ name: 'Daily', unit: 'tokens', left: 0 }]);
  assert.deepEqual(parse('Tokens remaining: 10k'), []);
});
test('percentages keep provider, personal budget and tracked text shares distinct', () => {
  assert.equal(L.percent(8, 14), '57.1%');
  assert.equal(L.percent(6, 14), '42.9%');
  assert.equal(L.percent(0, 0), '—');
  assert.equal(L.percent(0, 250), '0%');
  assert.equal(L.percent(1, 50000), '<0.1%');
  assert.equal(L.percent(49999, 50000), '>99.9%');
  assert.equal(L.percent(100, 100), '100%');
  assert.equal(L.percent(151, 100), '151%');
  assert.equal(L.percent(75, 100), '75%');
});
test('page views share simple fragments and queries, but not different paths or hash routes', async () => {
  const id = await L.pageId('https://chatgpt.com/c/one?secret=test');
  assert.equal(id, await L.pageId('https://chatgpt.com/c/one/#last'));
  assert.notEqual(id, await L.pageId('https://chatgpt.com/c/two'));
  assert.notEqual(
    await L.pageId('https://demo.test/#/thread/1'),
    await L.pageId('https://demo.test/#/thread/2'),
  );
  assert.match(id, /^[0-9a-f]{32}$/);
  const d = L.initial(),
    then = new Date(2026, 9, 10, 22).getTime();
  L.apply(d, 'chatgpt', 'a', 6, 3, then);
  d.receipts.a.page = id;
  L.apply(d, 'chatgpt', 'a', 0, 7, then);
  L.apply(d, 'chatgpt', 'b', 1, 1, then);
  L.apply(d, 'claude', 'c', 3, 2, then);
  const view = L.pageUsage(d, 'chatgpt', id, then);
  assert.equal(view.local.total, 13);
  assert.equal(view.site.total, 15);
  assert.equal(L.pageUsage(d, 'chatgpt', id, then + 86400000).local.total, 0);
  assert.ok(!JSON.stringify(d).includes('/c/one'));
});
test('claude image tokens scale oversized images and follow 28x28 patch rules', () => {
  assert.equal(L.claudeImageTokens(0, 100), 0);
  assert.equal(L.claudeImageTokens(-5, 100), 0);
  assert.equal(L.claudeImageTokens(28, 28), 1);
  assert.equal(L.claudeImageTokens(29, 29), 4);
  assert.equal(L.claudeImageTokens(500, 400), 18 * 15);
  assert.equal(L.claudeImageTokens(1568, 784, false), 1568);
  assert.equal(L.claudeImageTokens(1568, 1568, false), 1521);
  assert.ok(L.claudeImageTokens(4000, 3000, false) <= 1568);
  assert.equal(L.claudeImageTokens(2576, 1449, true), 4784);
  assert.equal(L.claudeImageTokens(3840, 2160, true), 4784);
  assert.equal(L.claudeImageTokens(4000, 4000, true), 4761);
  assert.equal(L.claudeImageTokens(10000, 10, true), 92);
});
