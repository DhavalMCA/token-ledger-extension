// Regression checks for input-only ChatGPT entries and version 1.0.0 data.
const assert = require('node:assert/strict');
module.exports = async function ({ ctx, selected, pages, fixture, h, until, total, delay, cap }) {
  const prompt = 'Hello, I have successfully installed the extension.';
  const chat = await fixture('chatgpt', selected, 'section data-turn="assistant"');
  const editor = chat.locator('#editor');
  await editor.fill(prompt);
  await editor.press('Enter');
  await delay(1950);
  assert.deepEqual(total(), { turns: 1, input: 9, output: 4, total: 13 }, 'section-based ChatGPT reply');
  console.log('PASS A 9-token prompt plus a streamed ChatGPT section reply');
  await chat.evaluate(() => {
    const history = document.getElementById('history');
    history.insertAdjacentHTML(
      'beforeend',
      '<section data-turn="assistant" id="slot" style="display:contents"><div class="markdown"></div></section>',
    );
    const ed = document.getElementById('editor');
    ed.addEventListener(
      'keydown',
      (e) => {
        e.stopImmediatePropagation();
        e.preventDefault();
        const user = document.createElement('div');
        user.dataset.turn = 'user';
        user.innerText = ed.value;
        document.querySelector('#slot').before(user);
        ed.value = '';
        document.querySelector('#slot .markdown').innerText = 'Hello, world!';
      },
      true,
    );
  });
  await editor.fill(prompt);
  await editor.press('Enter');
  await until(() => total().output === 8, 'reused placeholder reply');
  console.log('PASS Reused display-contents placeholder with an identical reply');
  await chat.reload();
  const inject = async () => {
    for (const file of ['core.js', 'limits.js', 'widget.js', 'track.js'])
      await chat.addScriptTag({ path: require('path').join(h.base, file) });
    await until(() => chat.evaluate(() => getStatus().then((r) => r.ready)), 'injection');
  };
  await inject();
  await chat.evaluate(() => {
    const ed = document.querySelector('textarea');
    ed.onkeydown = (e) => {
      e.preventDefault();
      document.querySelector('#history').innerHTML = '<div data-message-author-role="user"></div>';
      document.querySelector('#history div').innerText = ed.value;
      ed.value = '';
    };
  });
  await chat.locator('textarea').fill(prompt);
  await chat.locator('textarea').press('Enter');
  await until(() => total().turns === 3, 'pending turn before reload');
  assert.equal(total().output, 8);
  await chat.reload();
  await inject();
  await chat.evaluate(() => {
    document.querySelector('#history').innerHTML =
      '<div data-turn="user">An older prompt</div><div class="markdown">Previous answer</div>';
  });
  await delay(900);
  assert.equal(total().output, 8);
  await chat.evaluate((p) => {
    document
      .querySelector('#history')
      .insertAdjacentHTML(
        'beforeend',
        '<section data-turn="user"><div data-message-author-role="user">' +
          p +
          '</div></section><section><div class="markdown">Hello, world!</div></section>',
      );
  }, prompt);
  await until(() => total().output === 12, 'resumed reply after a page refresh');
  assert.deepEqual(total(), { turns: 3, input: 27, output: 12, total: 39 });
  console.log('PASS Refresh resumes the matching pending prompt and ignores unrelated history');
  await h.send({ type: 'clear' });
  const uid = crypto.randomUUID();
  const old = {
    days: { [Ledger.day()]: { chatgpt: { turns: 1, input: 9, output: 0 } } },
    receipts: { [uid]: { tool: 'chatgpt', output: 0, date: Ledger.day(), at: Date.now() } },
    epoch: h.access().epoch,
  };
  Object.assign(h.access(), old);
  const popup = await ctx.newPage();
  await popup.setViewportSize({ width: 398, height: 600 });
  await popup.goto('https://extension.test/popup.html');
  await popup.locator('#recover').waitFor();
  await cap(popup, 'missing');
  await popup.locator('#recover').click();
  await until(
    async () => (await popup.locator('dialog textarea').inputValue()) === 'Hello, world!',
    'reply preview',
  );
  await cap(popup, 'recover');
  await popup.locator('dialog [type="submit"]').click();
  await until(() => total().output === 4, 'manual recovery');
  assert.deepEqual(total(), { turns: 1, input: 9, output: 4, total: 13 });
  assert.equal((await h.send({ type: 'repair', id: 'chatgpt', uid, output: 'Duplicate' })).ok, false);
  await h.send({ type: 'turn', uid, epoch: old.epoch, input: '', output: 'Late update' }, selected);
  assert.equal(total().output, 4);
  assert.ok(!JSON.stringify(h.access()).includes(prompt));
  await popup.locator('#recover').waitFor({ state: 'hidden' });
  await cap(popup, 'repaired');
  console.log('PASS Version 1.0.0 entry recovery preserves input, rejects duplicates and late updates');
  await popup.close();
  await chat.close();
  pages.delete(selected);
  await h.send({ type: 'clear' });
};
