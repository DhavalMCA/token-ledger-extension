const assert = require('node:assert/strict');
module.exports = async ({ fixture, selected, h, delay, until, total, pages, ctx }) => {
  const summary = [];
  const prompt = 'Reply with only the word banana';
  async function exercise(label, setup, options = {}) {
    const url = options.url || selected;
    await h.send({ type: 'clear' });
    const page = await fixture('chatgpt', url);
    await page.evaluate((opts) => {
      document.querySelector('main').innerHTML =
        '<div id="history"></div><div contenteditable="true" id="prompt-textarea" style="min-height:20px"></div>';
      const ed = document.querySelector('#prompt-textarea');
      if (opts.sidebar) {
        const side = document.createElement('aside');
        document.querySelector('#history').before(side);
        side.append(document.querySelector('#history'));
      }
      ed.onkeydown = (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const box = document.querySelector('#history');
        const p = document.createElement('div');
        p.dataset.messageAuthorRole = 'user';
        p.textContent = ed.innerText;
        box.append(p);
        ed.innerText = '';
      };
    }, options);
    const ed = page.locator('#prompt-textarea');
    await ed.fill(prompt);
    await ed.press('Enter');
    await until(() => total().input === 6, 'test prompt');
    assert.equal(total().output, 0, 'no reply before message');
    await page.evaluate(setup);
    if (options.expected === 0) await delay(1200);
    else
      await until(
        () => total().output === (options.expected ?? 4),
        'automatic update before any popup request: ' + label,
      );
    assert.equal(total().output, options.expected ?? 4);
    let info = await page.evaluate(() => getStatus({ type: 'diagnose' }));
    await delay(200);
    let val = total();
    let ok = val.turns === 1 && val.input === 6 && val.output === (options.expected ?? 4);
    console.log(ok ? 'PASS' : 'FAIL', label, val, 'saved via', info.method);
    if (!ok) summary.push(label);
    await page.close();
    pages.delete(url);
  }
  await exercise(
    'single-word tracking check for the user guide',
    () => {
      document
        .querySelector('#history')
        .insertAdjacentHTML(
          'beforeend',
          '<section data-testid="conversation-turn-4"><h6 class="sr-only">ChatGPT said:</h6><p>banana</p><button>Copy</button></section>',
        );
    },
    { expected: 1 },
  );
  await exercise('same conversation history event', () => {
    window.dispatchEvent(new PopStateEvent('popstate'));
    document
      .querySelector('#history')
      .insertAdjacentHTML('beforeend', '<article data-turn="assistant"><p>Hello, world!</p></article>');
  });
  await exercise(
    'new chat gets an address during the reply',
    () => {
      history.replaceState({}, '', '/c/fresh-id');
      window.dispatchEvent(new PopStateEvent('popstate'));
      document
        .querySelector('#history')
        .insertAdjacentHTML(
          'beforeend',
          '<section data-message-author-role="assistant"><p>Hello, world!</p></section>',
        );
    },
    { url: 'https://chatgpt.com/' },
  );
  await exercise(
    'ChatGPT thread inside a side panel',
    () => {
      document
        .querySelector('#history')
        .insertAdjacentHTML(
          'beforeend',
          '<article data-turn="assistant"><div class="markdown">Hello, world!</div></article>',
        );
    },
    { sidebar: true },
  );
  await exercise('final message after a placeholder in the same turn', () => {
    document
      .querySelector('#history')
      .insertAdjacentHTML(
        'beforeend',
        '<section data-turn="assistant"><div data-message-author-role="assistant"></div><div data-message-author-role="assistant"><p class="markdown">Hello, world!</p></div></section>',
      );
  });
  await exercise('completion within an initially empty open shadow root', () => {
    const host = document.createElement('div');
    document.querySelector('#history').append(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<section data-turn="assistant"><p>Hello, world!</p></section>';
  });
  await exercise('a markdown card elsewhere must not override an answer', () => {
    document
      .querySelector('#history')
      .insertAdjacentHTML('beforeend', '<section data-turn="assistant"><p>Hello, world!</p></section>');
    document
      .querySelector('main')
      .insertAdjacentHTML(
        'beforeend',
        '<div class="markdown">An unrelated card with a much longer message than the actual answer</div>',
      );
  });
  await exercise(
    'a different chat must not supply the reply',
    () => {
      history.pushState({}, '', '/c/unrelated');
      window.dispatchEvent(new PopStateEvent('popstate'));
      document.querySelector('#history').innerHTML =
        '<div data-turn="user">Other user</div><article data-turn="assistant">Wrong conversation</article>';
    },
    { expected: 0 },
  );
  await exercise(
    'unrelated sidebar stays excluded',
    () => {
      const side = document.createElement('aside');
      side.innerHTML = '<div data-turn="assistant">Unrelated</div>';
      document.body.append(side);
    },
    { expected: 0 },
  );
  await h.send({ type: 'clear' });
  assert.deepEqual(summary, [], 'tracking regressions');
  const uids = [],
    answers = ['banana', 'Hello, world!', 'こんにちは'];
  const chat = await fixture('chatgpt', selected);
  await chat.evaluate(() => {
    document.querySelector('#history').innerHTML =
      '<article data-turn="user">Old question</article><section data-turn="assistant">Old answer</section>';
  });
  for (const [i, input] of [9, 6, 4].entries()) {
    const uid = crypto.randomUUID();
    uids.push(uid);
    const ledger = h.access();
    Ledger.apply(ledger, 'chatgpt', uid, input, 0, Date.now() - (3 - i) * 60000);
    ledger.receipts[uid].page = await Ledger.pageId(selected);
  }
  const popup = await ctx.newPage();
  await popup.setViewportSize({ width: 398, height: 600 });
  await popup.goto('https://extension.test/popup.html');
  await popup.getByText('3 prompts have no reply yet.').waitFor();
  assert.deepEqual(total(), { turns: 3, input: 19, output: 0, total: 19 });
  const count = [1, 4, 1];
  let running = 0;
  for (const i of [2, 0, 1]) {
    await popup.locator('#recover').click();
    await popup.locator('dialog select').selectOption(uids[i]);
    const area = popup.locator('dialog textarea');
    assert.equal(await area.inputValue(), '', 'never duplicate a previous answer');
    await area.fill(answers[i]);
    await popup.locator('dialog [type="submit"]').click();
    await popup.locator('dialog').waitFor({ state: 'detached' });
    running += count[i];
    assert.deepEqual(total(), { turns: 3, input: 19, output: running, total: 19 + running });
    assert.equal(h.access().receipts[uids[i]].output, count[i]);
  }
  await popup.locator('#recover').waitFor({ state: 'hidden' });
  assert.equal(await popup.locator('#output').innerText(), '6');
  assert.equal(await popup.locator('#outShare').innerText(), '24%');
  const view = Ledger.pageUsage(h.access(), 'chatgpt', await Ledger.pageId(selected));
  assert.equal(view.waiting, 0);
  assert.equal(view.local.output, 6);
  assert.equal(view.local.turns, 3);
  console.log(
    'PASS Repair three input-only entries in any order. 19 input preserved, 6 output added, still 3 entries',
  );
  await popup.close();
  await chat.close();
  pages.delete(selected);
  await h.send({ type: 'clear' });
};
