const test = require('node:test'),
  assert = require('node:assert/strict'),
  harness = require('./harness.cjs');
require('../extension/core.js');
const h = harness();
const url = 'https://chatgpt.com/c/example';
const turn = (input = 'Hello, world!', output = '') => ({
  type: 'turn',
  uid: crypto.randomUUID(),
  input,
  output,
  epoch: 0,
});
test('worker serialises simultaneous tabs, stores only counts and rejects embedded/private tabs', async () => {
  h.install();
  const list = Array.from({ length: 20 }, () => turn());
  await Promise.all(list.map((m) => h.send(m, url)));
  assert.equal(Ledger.totals(h.access()).input, 80);
  await h.send({ ...list[0], output: '2 + 2 = 4' }, url);
  assert.equal(Ledger.totals(h.access()).output, 7);
  assert.ok(!JSON.stringify(h.access()).includes('Hello'));
  await h.send(turn(), url, { frameId: 3 });
  await h.send(turn(), url, { tab: { incognito: true } });
  await h.send(turn(), 'https://different.example.com/');
  await h.send({ type: 'clear' }, url);
  assert.equal(Ledger.totals(h.access()).turns, 20);
});
test('badge thresholds, pause and clear prevent late stream writes', async () => {
  const reply = await h.send({ type: 'budget', id: 'all', amount: 100, period: 'day' });
  assert.equal(reply.ok, true);
  assert.equal(h.badge.color, '#9c530f');
  await h.send({ type: 'budget', id: 'all', amount: 87, period: 'day' });
  assert.equal(h.badge.color, '#b03923');
  await h.send({ type: 'pause', value: true });
  assert.equal(h.badge.text, 'II');
  await h.send({ ...turn(), epoch: 1 }, url);
  assert.equal(Ledger.totals(h.access()).turns, 20);
  await h.send({ type: 'pause', value: false });
  await h.send({ type: 'clear' });
  await h.send({ ...turn(), epoch: 2 }, url);
  assert.equal(Ledger.totals(h.access()).total, 0);
  assert.equal(h.access().limits.all.amount, 87);
});
test('manual entry validation, duplicate submit and raw text privacy', async () => {
  const uid = crypto.randomUUID();
  const msg = { type: 'log', id: 'other', uid, asText: true, input: 'Hello, world!', output: 'こんにちは' };
  await h.send(msg);
  await h.send(msg);
  assert.equal(Ledger.totals(h.access()).total, 5);
  assert.equal(
    (await h.send({ ...msg, uid: crypto.randomUUID(), asText: false, input: -2, output: 3 })).ok,
    false,
  );
  assert.ok(!JSON.stringify(h.access()).includes('こんにちは'));
});
test('custom sites require explicit host grants and stop when removed', async () => {
  const address = 'https://custom.test/path',
    p = 'https://custom.test/*';
  assert.equal((await h.send({ type: 'addSite', url: address })).ok, false);
  h.grants.add(p);
  await h.send({ type: 'addSite', url: address });
  assert.equal(h.scripts.size, 1);
  const settings = (await h.send({ type: 'config' }, address)).value;
  assert.equal(settings.allowed, true);
  await h.send({ ...turn(), epoch: settings.epoch }, address);
  assert.equal(Ledger.totals(h.access(), 'day', 'site:' + p).input, 4);
  h.grants.clear();
  h.removed();
  assert.equal((await h.send({ type: 'config' }, address)).value.allowed, false);
  assert.equal(h.scripts.size, 0);
});
test('the floating icon stores bounded coordinates for the sending site and needs no extra privileges', async () => {
  const fx = harness();
  const opt = { type: 'widget', action: 'place', id: 'claude', x: 0.275, y: 0.5 };
  assert.ok((await fx.send(opt, url)).ok);
  assert.equal(fx.access().widgets.chatgpt.x, 0.275);
  assert.equal(fx.access().widgets.claude, undefined);
  assert.equal((await fx.send({ ...opt, x: 1.25 }, url)).ok, false);
  assert.equal((await fx.send(opt, 'https://example.org')).value, null);
  assert.equal((await fx.send({ type: 'widgetView' }, url, { frameId: 1 })).value, null);
  await fx.send({ type: 'pause', value: true });
  await fx.send({ type: 'widget', action: 'hide' }, url);
  assert.equal(fx.access().widgets.chatgpt.hidden, true);
  await fx.send({ type: 'widget', action: 'reset', id: 'chatgpt' });
  assert.equal(fx.access().widgets.chatgpt.hidden, false);
  assert.equal(fx.access().widgets.chatgpt.y, undefined);
});
test('an existing custom site gains the widget script when the extension updates', async () => {
  const fx = harness(),
    pattern = 'https://ai.local.test/*';
  fx.grants.add(pattern);
  await fx.send({ type: 'addSite', url: 'https://ai.local.test/' });
  const registration = [...fx.scripts.values()][0];
  registration.js = ['core.js', 'limits.js', 'track.js'];
  fx.install();
  await fx.send({ type: 'get' });
  assert.ok(fx.scripts.get(registration.id).js.includes('widget.js'));
});

test('late input-only delivery cannot erase counted output or move the entry', async () => {
  const fx = harness();
  const e = turn('Hello, world!', 'banana');
  await fx.send({ ...e, page: '1'.repeat(32) }, url);
  await fx.send({ ...e, output: '', page: '2'.repeat(32) }, url);
  assert.deepEqual(Ledger.totals(fx.access()), { turns: 1, input: 4, output: 1, total: 5 });
  assert.equal(fx.access().receipts[e.uid].page, '1'.repeat(32));
});
test('a delayed streaming fragment cannot replace a newer, shorter final answer', async () => {
  const fx = harness();
  const e = turn('Hello, world!', 'banana');
  await fx.send({ ...e, revision: 3 }, url);
  await fx.send({ ...e, revision: 2, output: 'This intermediate text arrived late.' }, url);
  assert.deepEqual(Ledger.totals(fx.access()), { turns: 1, input: 4, output: 1, total: 5 });
});
test('reviewed answers must still be missing at save time, with no partial commits', async () => {
  const fx = harness(),
    one = turn(),
    two = turn();
  await fx.send(one, url);
  await fx.send(two, url);
  const choose = {
    type: 'repairMany',
    id: 'chatgpt',
    items: [
      { uid: one.uid, output: 'banana' },
      { uid: two.uid, output: 'banana' },
    ],
  };
  await fx.send({ ...two, output: 'Hello, world!' }, url);
  assert.equal((await fx.send(choose)).ok, false);
  assert.equal(fx.access().receipts[one.uid].output, 0);
  assert.equal(fx.access().receipts[two.uid].output, 4);
  assert.equal((await fx.send({ ...choose, items: [choose.items[0], choose.items[0]] })).ok, false);
  assert.equal((await fx.send({ ...choose, items: [choose.items[0]] })).ok, true);
  assert.equal((await fx.send(choose)).ok, false);
  await fx.send({ ...one, output: 'This should not overwrite the previously recovered reply.' }, url);
  assert.deepEqual(Ledger.totals(fx.access()), { input: 8, output: 5, total: 13, turns: 2 });
});
test('claude counts uploaded image dimensions and keeps visible-tokens badge title', async () => {
  const fx = harness(),
    claudeUrl = 'https://claude.ai/chat/1';
  const imgTurn = {
    type: 'turn',
    uid: crypto.randomUUID(),
    input: 'Hello, world!',
    output: '',
    images: [{ width: 3840, height: 2160 }],
    highRes: true,
    epoch: 0,
  };
  await fx.send(imgTurn, claudeUrl);
  await fx.send({ ...imgTurn, input: '', output: 'banana', revision: 2 }, claudeUrl);
  assert.deepEqual(Ledger.totals(fx.access(), 'day', 'claude'), {
    turns: 1,
    input: 4 + 4784,
    output: 1,
    total: 4789,
  });
  assert.match(fx.badge.title, /estimated visible tokens today/);
  const imageOnly = {
    type: 'turn',
    uid: crypto.randomUUID(),
    input: '',
    output: 'banana',
    images: [
      { width: 28, height: 28 },
      { width: 3000, height: 3000 },
    ],
    highRes: false,
    epoch: 0,
  };
  await fx.send(imageOnly, claudeUrl);
  assert.equal(Ledger.totals(fx.access(), 'day', 'claude').input, 4 + 4784 + 1 + 1521);
  assert.equal((await fx.send({ ...imageOnly, uid: crypto.randomUUID(), images: [{ width: 0, height: 10 }] }, claudeUrl)).ok, false);
});
