// Offline Chromium checks. Playwright routes every request to local fixtures.
// Chrome extension APIs are test doubles. No requests reach the providers.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const harness = require('./harness.cjs');
require('../extension/core.js');
const L = Ledger,
  h = harness(),
  errors = [];
const samples = {
  chatgpt: 'div data-message-author-role="assistant"',
  claude: 'div class="font-claude-response"',
  gemini: 'model-response',
  perplexity: 'div data-testid="answer"',
  copilot: 'div data-content="ai-message"',
  grok: 'div class="response-content-markdown"',
  deepseek: 'div class="ds-markdown"',
  mistral: 'div data-message-role="assistant"',
  poe: 'div class="ChatMessage_botMessageBubble_321"',
  qwen: 'div class="qwen-markdown"',
  studio: 'ms-chat-turn class="model"',
  kimi: 'div class="segment-assistant"',
  meta: 'div data-testid="bot-message"',
  you: 'div data-testid="youchat-answer"',
  openrouter: 'div class="prose"',
};
const delay = (n) => new Promise((r) => setTimeout(r, n));
async function until(fn, note) {
  for (let i = 0; i < 90; i++) {
    if (await fn()) return;
    await delay(70);
  }
  throw Error('Timed out waiting for ' + note);
}
const total = (id = 'all') => L.totals(h.access(), 'day', id);
const cap = async (page, name) => {
  if (process.env.SHOTS)
    await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: true });
};
async function run() {
  const b = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined, headless: true });
  try {
    let selected = 'https://chatgpt.com/c/test';
    const ctx = await b.newContext({ viewport: { width: 1180, height: 890 } });
    const pages = new Map();
    ctx.setDefaultTimeout(4500);
    ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
    await ctx.route('**/*', async (r) => {
      const url = new URL(r.request().url()),
        isUi = url.host === 'extension.test';
      if (isUi) {
        const name = url.pathname.slice(1);
        if (
          !/^[a-zA-Z0-9./_-]+$/.test(name) ||
          name.includes('..') ||
          !fs.existsSync(path.join(h.base, name))
        )
          return r.abort();
        return r.fulfill({
          path: path.join(h.base, name),
          headers: {
            'Content-Security-Policy':
              "script-src 'self'; object-src 'none'; connect-src 'none'; base-uri 'none'",
          },
        });
      }
      return r.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><main><div id="history"></div><form><textarea></textarea><button type="submit" aria-label="Send message">Send</button></form></main>',
      });
    });
    await ctx.exposeBinding('deliver', ({ page }, msg) =>
      h.send(
        msg,
        page.url().startsWith('https://extension.test') ? 'chrome-extension://test/popup.html' : page.url(),
      ),
    );
    await ctx.exposeBinding('getTab', () => ({ id: 42, url: selected }));
    await ctx.exposeBinding('ping', async (_, msg) =>
      pages.get(selected)?.evaluate((m) => window.getStatus(m), msg),
    );
    await ctx.exposeBinding('grant', (_, { origins }) => {
      origins.forEach((p) => h.grants.add(p));
      return true;
    });
    await ctx.exposeBinding('revoke', (_, { origins }) => {
      origins.forEach((p) => h.grants.delete(p));
      return true;
    });
    await ctx.addInitScript(() => {
      // Keep a private test reference so the harness can inspect the closed
      // tree. Clicks, keyboard input and pointer movements still use Chromium.
      const attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (options) {
        const root = attach.call(this, options);
        if (this.dataset.tokenLedger === 'launcher') window.fixtureUI = root;
        return root;
      };
      const listeners = [];
      window.updateStorage = (c) => listeners.forEach((fn) => fn(c, 'local'));
      const api = {
        extension: { inIncognitoContext: false },
        runtime: {
          id: 'test',
          sendMessage: (msg) => window.deliver(msg),
          onMessage: {
            addListener: (fn) =>
              (window.getStatus = (msg = { type: 'ping' }) =>
                new Promise((reply) => fn(msg, { id: 'test' }, reply))),
          },
        },
        storage: { onChanged: { addListener: (fn) => listeners.push(fn) } },
        permissions: { request: window.grant, remove: window.revoke },
        tabs: {
          query: async () => [await window.getTab()],
          get: () => window.getTab(),
          sendMessage: (tab, msg) => window.ping(msg),
        },
      };
      Object.assign((window.chrome ||= {}), api);
    });
    h.observers.push((data) =>
      ctx.pages().forEach((p) => p.evaluate((c) => window.updateStorage(c), data).catch(() => {})),
    );
    h.install();
    await h.send({ type: 'get' });
    async function fixture(id, url, answer = samples[id]) {
      const page = await ctx.newPage();
      pages.set(url, page);
      await page.goto(url);
      await page.evaluate(
        ({ answer, id }) => {
          const history = document.querySelector('#history'),
            form = document.querySelector('form');
          const create = () => {
            history.insertAdjacentHTML(
              'beforeend',
              '<' + answer + '>Old content</' + answer.split(' ')[0] + '>',
            );
            return history.lastElementChild;
          };
          create();
          let ed = document.querySelector('textarea');
          if (['claude', 'gemini'].includes(id)) {
            const div = document.createElement('div');
            div.contentEditable = true;
            div.style.minHeight = '60px';
            ed.replaceWith(div);
            ed = div;
          }
          ed.id = 'editor';
          function submit(e) {
            e.preventDefault();
            const txt = ed.value ?? ed.innerText;
            if (!txt.trim()) return;
            if (ed.tagName === 'TEXTAREA') ed.value = '';
            else ed.innerText = '';
            const sent = document.createElement('div');
            sent.dataset.messageAuthorRole = 'user';
            sent.innerText = txt;
            history.append(sent);
            const a = create();
            a.innerText = 'Hello';
            setTimeout(() => (a.innerText = 'Hello, world!'), 600);
          }
          ed.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) submit(e);
          });
          form.onsubmit = submit;
        },
        { answer, id },
      );
      for (const file of ['core.js', 'limits.js', 'widget.js', 'track.js'])
        await page.addScriptTag({ path: path.join(h.base, file) });
      await until(() => page.evaluate(() => getStatus().then((r) => r.ready)), 'tracker ready');
      await until(() => page.evaluate(() => !!window.fixtureUI?.host.isConnected), 'floating icon on ' + id);
      assert.equal(
        await page.evaluate(() => window.fixtureUI.querySelector('.title').textContent),
        L.label(L.identify(url).id),
      );
      return page;
    }
    await require('./find.cjs')({ ctx, selected, pages, fixture, h, until, total, delay, cap });
    assert.deepEqual(errors, []);
    if (process.env.FIND_ONLY) return;
    await require('./pending.cjs')({ ctx, selected, pages, fixture, h, until, total, delay, cap });
    assert.deepEqual(errors, []);
    if (process.env.PENDING_ONLY) return;
    await require('./widget.cjs')({ ctx, selected, pages, fixture, h, until, total, delay, cap });
    assert.deepEqual(errors, []);
    if (process.env.WIDGET_ONLY) return;
    await require('./transcript.cjs')({ ctx, selected, pages, fixture, h, until, total, delay, cap });
    await require('./replies.cjs')({ ctx, selected, pages, fixture, h, until, total, delay, cap });
    assert.deepEqual(errors, []);
    if (process.env.REPLIES_ONLY) return;
    const chat = await fixture('chatgpt', selected),
      ed = chat.locator('#editor');
    await ed.fill('This draft must not count');
    await ed.press('Shift+Enter');
    await delay(400);
    assert.equal(total().turns, 0);
    const popup = await ctx.newPage();
    await popup.setViewportSize({ width: 398, height: 600 });
    await popup.goto('https://extension.test/popup.html');
    await popup.getByText('Listening for new messages.').waitFor();
    await cap(popup, 'empty');
    assert.equal(await popup.locator('#used').innerText(), '0');
    console.log('PASS No history, draft or Shift+Enter inflation');
    const go = async (page, click = false) => {
      await page.locator('#editor').fill('2 + 2 = 4');
      if (click) await page.locator('button').click();
      else await page.locator('#editor').press('Enter');
    };
    await go(chat);
    await until(() => total().output === 4, 'stream complete');
    assert.deepEqual(total(), { input: 7, output: 4, total: 11, turns: 1 });
    await go(chat, true);
    await until(() => total().output === 8, 'identical reply');
    assert.deepEqual(total(), { input: 14, output: 8, total: 22, turns: 2 });
    console.log('PASS Streaming, identical submissions, Enter and click/submit deduplication');
    await popup.locator('#limit').click();
    await popup.locator('dialog input').fill('10000');
    await popup.getByText('Save budget').click();
    await popup.locator('dialog').waitFor({ state: 'detached' });
    assert.match(await popup.locator('#left').innerText(), /9,978/);
    await popup.locator('#pause').click();
    await until(() => h.access().paused, 'pause');
    await go(chat);
    await delay(920);
    assert.equal(total().turns, 2);
    await popup.locator('#pause').click();
    await until(() => !h.access().paused, 'resume');
    await popup.locator('#manual').click();
    await popup.locator('dialog select').nth(1).selectOption('text');
    await popup.locator('dialog textarea').first().fill('Hello, world!');
    await popup.getByText(/4 in \+ 0 out/).waitFor();
    await popup.getByText('Add entry').click();
    await until(() => total().turns === 3, 'manual text');
    assert.equal(total().total, 26);
    console.log('PASS Popup budget, pause, resume, live token count and manual entry');
    for (let i = 1; i < Object.keys(samples).length; i += 4) {
      await Promise.all(
        Object.keys(samples)
          .slice(i, i + 4)
          .map(async (id, j) => {
            const host = L.sites[id][1].split(' ')[0],
              url = 'https://' + host + '/chat';
            const page = await fixture(id, url);
            await go(page, !!(j % 2));
            await until(() => total(id).output === 4, 'stream for ' + id);
            assert.deepEqual(total(id), { input: 7, output: 4, total: 11, turns: 1 }, id);
            await page.close();
          }),
      );
    }
    assert.equal(total().turns, 17);
    console.log('PASS All 15 built-in profiles with representative fixture markup');
    const countBeforeSwitch = total().total;
    await chat.evaluate(() => {
      window.history.pushState({}, '', '/c/different');
      document.querySelector('#history').innerHTML =
        '<div data-message-author-role="user">Different question</div><div data-message-author-role="assistant">An older answer that should never affect the totals</div>';
    });
    await delay(1800);
    assert.equal(total().total, countBeforeSwitch);
    console.log('PASS Switching conversations does not alter recorded usage');
    await chat.evaluate(() => {
      document.querySelector('#history').innerHTML =
        '<div data-message-author-role="assistant">Usage<br>Weekly limit<br>75% left</div>';
    });
    await chat.evaluate(() => getStatus());
    assert.equal(h.access().snapshots.chatgpt, undefined);
    await chat.evaluate(() => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div role="dialog">Usage<br>5-hour limit<br>78% remaining<br>Weekly limits<br>15% used</div>',
      );
    });
    await chat.evaluate(() => getStatus());
    await until(() => !!h.access().snapshots.chatgpt, 'snapshot');
    assert.equal(h.access().snapshots.chatgpt.values[1].left, 85);
    console.log('PASS Usage panel detection and rejection of chat text as plan data');
    for (const [id, input, output] of [
      ['chatgpt', 632, 1874],
      ['claude', 309, 405],
      ['gemini', 86, 201],
    ])
      await h.send({ type: 'log', id, uid: crypto.randomUUID(), input, output });
    await delay(150);
    await cap(popup, 'popup');
    const dash = await ctx.newPage();
    await dash.goto('https://extension.test/dashboard.html');
    await dash.locator('#activity tr').first().waitFor();
    assert.equal(await dash.locator('#activity tr').count(), 15);
    await cap(dash, 'dashboard');
    await dash.getByRole('button', { name: '30 days' }).click();
    assert.equal(await dash.locator('#graph button').count(), 30);
    const download = dash.waitForEvent('download');
    await dash.locator('#csv').click();
    const dl = await download;
    const csv = fs.readFileSync(await dl.path(), 'utf8');
    assert.ok(csv.includes('ChatGPT') && !csv.includes('Hello, world!') && !csv.includes('https:'));
    await dash.locator('nav a[href="#sites"]').click();
    await dash.locator('#balances .snapshot').waitFor();
    assert.match(await dash.locator('#balances .snapshot').innerText(), /22% used · 78% left/);
    assert.match(await dash.locator('#balances .snapshot').innerText(), /15% used · 85% left/);
    await cap(dash, 'sites');
    await dash.locator('#budget').click();
    await dash.locator('dialog select').first().selectOption('claude');
    await dash.locator('dialog input').fill('100');
    await dash.getByText('Save budget').click();
    await until(() => !!h.access().limits.claude, 'per-tool budget');
    assert.equal(L.meter(h.access(), 'claude').left, 0);
    console.log('PASS Dashboard, date filter, CSV download, provider section and individual budget');
    selected = 'https://custom.example.test/room';
    await popup.reload();
    await popup.locator('#enable').click();
    await until(() => h.scripts.size === 1, 'site permission');
    const custom = await fixture('custom', selected, 'div class="my-reply"');
    await dash.getByRole('button', { name: 'Selectors' }).first().click();
    await dash.locator('dialog input').nth(2).fill('.my-reply');
    await dash.getByRole('button', { name: 'Save', exact: true }).click();
    await delay(200);
    await go(custom);
    await until(() => total('site:https://custom.example.test/*').output === 4, 'custom reply');
    await custom.evaluate(() => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div data-testid="token-balance">Tokens remaining: 8,124</div>',
      );
    });
    await custom.evaluate(() => getStatus());
    await until(() => !!h.access().snapshots['site:https://custom.example.test/*'], 'reported tokens');
    assert.equal(h.access().snapshots['site:https://custom.example.test/*'].values[0].left, 8124);
    console.log('PASS Explicit token balance on a custom site');
    await dash.getByRole('button', { name: 'Remove', exact: true }).click();
    await until(() => !h.scripts.size, 'site removal');
    const before = total().turns;
    await go(custom);
    await delay(1000);
    assert.equal(total().turns, before);
    console.log('PASS Custom opt-in, CSS selectors and removal');
    await dash.locator('nav a[href="#settings"]').click();
    await dash.locator('#test').click();
    await dash.getByText(/Local checks passed/).waitFor();
    console.log('PASS In-app self-check');
    await dash.locator('#clear').click();
    await dash.locator('dialog .danger').click();
    await until(() => !total().turns, 'cleared');
    assert.equal(h.access().limits.all.amount, 10000);
    await delay(500);
    assert.deepEqual(errors, []);
    console.log('PASS Clear data while preserving budgets, no page exceptions');
  } finally {
    await b.close();
  }
}
run().catch((e) => {
  console.error(e, errors);
  process.exitCode = 1;
});
