const assert = require('node:assert/strict');
module.exports = async ({ ctx, selected, pages, fixture, h, until, total, delay, cap }) => {
  const chat = await fixture('chatgpt', selected);
  await chat.evaluate(() => {
    document.body.innerHTML =
      '<div id="app"><aside>History</aside><div id="thread"><div>hello new version added to extension</div><div>Old reply which should never count.</div></div><div contenteditable="true" id="editor"></div></div>';
    const ed = document.querySelector('#editor'),
      thread = document.querySelector('#thread');
    ed.style.minHeight = '40px';
    ed.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const user = document.createElement('div');
      user.innerHTML = '<div><span></span></div>';
      user.querySelector('span').textContent = ed.innerText;
      thread.append(user);
      ed.textContent = '';
      const r = document.createElement('div');
      r.innerHTML = '<div role="status">Thinking…</div>';
      thread.append(r);
      setTimeout(() => {
        r.innerHTML = '<div><p>Hello</p><button>Copy</button></div>';
      }, 600);
      setTimeout(() => {
        r.querySelector('p').textContent = 'Hello, world!';
      }, 1100);
      document.querySelector('aside').textContent = 'Unrelated sidebar';
    });
  });
  const editor = chat.locator('#editor');
  const send = async (text) => {
    await editor.fill(text);
    await editor.press('Enter');
  };
  await send('hello new version added to extension');
  await delay(400);
  assert.equal(total().output, 0, 'do not count status labels');
  await delay(1900);
  assert.equal(total().output, 4, 'unlabelled reply streamed after echoed prompt');
  await send('hello new version added to extension');
  await until(() => total().output === 8, 'identical replies');
  assert.equal(total().turns, 2);
  console.log(
    'PASS No message attributes, repeated prompts, streamed replacement, status and controls ignored',
  );
  const popup = await ctx.newPage();
  await popup.setViewportSize({ width: 398, height: 600 });
  await popup.goto('https://extension.test/popup.html');
  await popup.locator('#check-tab').click();
  await popup.getByText(/New text after prompt/).waitFor();
  const report = await popup.locator('dialog').innerText();
  assert.ok(
    !/hello new version|Hello, world|https?:|Old reply/.test(report),
    'no user text or URLs in diagnostics',
  );
  await cap(popup, 'tabcheck');
  await popup.close();
  console.log('PASS Tab diagnostics exclude conversation text and URLs');
  await chat.evaluate(() => {
    document.body.innerHTML = '<main><div id="host"></div><textarea></textarea></main>';
    const root = document.querySelector('#host').attachShadow({ mode: 'open' });
    const ed = document.querySelector('textarea');
    ed.onkeydown = (e) => {
      e.preventDefault();
      const p = document.createElement('div');
      p.innerText = ed.value;
      root.append(p);
      ed.value = '';
      const reply = document.createElement('div');
      reply.innerHTML = '<div><p>Hello, world!</p><span hidden>Invisible</span></div>';
      root.append(reply);
    };
  });
  await chat.locator('textarea').fill('A test prompt');
  await chat.locator('textarea').press('Enter');
  await until(() => total().output === 12, 'shadow reply');
  assert.equal(total().turns, 3);
  console.log('PASS Open shadow root with ordinary input, hidden text excluded');
  await chat.evaluate(() => {
    const ed = document.querySelector('textarea');
    ed.onkeydown = (e) => {
      e.preventDefault();
      ed.value = '';
      document.querySelector('main').insertAdjacentHTML('beforeend', '<p>Unrelated page mutation</p>');
    };
  });
  await chat.locator('textarea').fill('Prompt never echoed');
  await chat.locator('textarea').press('Enter');
  await delay(1200);
  assert.equal(total().output, 12);
  console.log('PASS Unrelated page changes without a matching prompt are ignored');
  await h.send({ type: 'clear' });
  const partial = crypto.randomUUID(),
    missing = crypto.randomUUID(),
    when = Date.now();
  const makeReceipt = (output, at) => ({ tool: 'chatgpt', output, date: Ledger.day(), at });
  Object.assign(h.access(), {
    days: { [Ledger.day()]: { chatgpt: { input: 8, output: 6, turns: 2 } } },
    receipts: { [partial]: makeReceipt(6, when - 50000), [missing]: makeReceipt(0, when - 70000) },
  });
  const review = await ctx.newPage();
  await review.setViewportSize({ width: 398, height: 600 });
  await review.goto('https://extension.test/popup.html');
  await review.locator('#edit-output').waitFor();
  assert.equal(await review.locator('#inShare').innerText(), '57.1%');
  assert.equal(await review.locator('#outShare').innerText(), '42.9%');
  assert.equal(await review.locator('.toolPercent').innerText(), '100%');
  await cap(review, 'user-example');
  await review.locator('#edit-output').click();
  await review.locator('dialog textarea').fill('The quick brown fox jumps over the lazy dog.');
  await review.getByText(/Replace 6 with 10 output tokens/).waitFor();
  await review.locator('dialog [type="submit"]').click();
  await until(() => total().output === 10, 'replacing partial token count');
  assert.deepEqual(total(), { turns: 2, input: 8, output: 10, total: 18 });
  assert.equal(
    (await h.send({ type: 'correct', uid: partial, id: 'chatgpt', previous: 6, output: 'stale reply' })).ok,
    false,
  );
  await h.send({ type: 'budget', id: 'all', period: 'day', amount: 50 });
  await until(async () => (await review.locator('#pct').innerText()) === '36%', 'budget percentage');
  assert.match(await review.locator('#left').innerText(), /64% left/);
  await h.send({ type: 'budget', id: 'all', period: 'day', amount: 10 });
  await until(async () => (await review.locator('#pct').innerText()) === '180%', 'over budget');
  assert.match(await review.locator('#left').innerText(), /0% left/);
  await h.send({ type: 'budget', id: 'all', period: 'day', amount: 0 });
  await review.close();
  await h.send({ type: 'clear' });
  await delay(180);
  console.log(
    'PASS 8 input, 6 output, missing and partial entries, correction, percentages and over-budget display',
  );
  await chat.evaluate(() => {
    document.body.innerHTML =
      '<main><div id="thread"></div><textarea></textarea><footer>ChatGPT can make mistakes.</footer></main>';
    const thread = document.querySelector('#thread'),
      ed = document.querySelector('textarea');
    ed.onkeydown = (e) => {
      e.preventDefault();
      const m = document.createElement('div');
      m.className = 'markdown';
      m.textContent = ed.value;
      thread.append(m);
      ed.value = '';
      setTimeout(
        () => thread.insertAdjacentHTML('beforeend', '<div><p>ChatGPT can make mistakes.</p></div>'),
        300,
      );
      setTimeout(() => thread.insertAdjacentHTML('beforeend', '<div><p>Hello, world!</p></div>'), 1400);
    };
  });
  await chat.locator('textarea').fill('hello new version added to extension');
  await chat.locator('textarea').press('Enter');
  await delay(900);
  assert.equal(total().input, 6);
  assert.equal(total().output, 0, 'Prompt echo and disclaimer should not be included as answers');
  await until(() => total().output === 4, 'reply after false 6-token candidates');
  console.log('PASS The echoed 6-token prompt and common disclaimer do not become model output');
  await chat.close();
  pages.delete(selected);
  await h.send({ type: 'clear' });
};
