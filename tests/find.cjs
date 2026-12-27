const assert = require('node:assert/strict');
module.exports = async ({ fixture, selected, h, delay, until, total, pages, ctx, cap }) => {
  await h.send({ type: 'clear' });
  const page = await fixture('chatgpt', selected);
  const inputs = [
    'Hello, I have successfully installed the extension.',
    'Reply with only the word banana',
    'Hello, world!',
  ];
  const replies = ['こんにちは', 'banana', 'Hello, world!'];
  const key = await Ledger.pageId(selected);
  for (const [index, input] of [9, 6, 4].entries()) {
    Ledger.apply(
      h.access(),
      'chatgpt',
      '12345678-1234-1234-1234-12345678900' + index,
      input,
      0,
      Date.now() - (3 - index) * 60000,
    );
    Object.values(h.access().receipts).at(-1).page = key;
  }
  await page.evaluate(
    ({ inputs, replies }) => {
      document.querySelector('#history').innerHTML = inputs
        .map(
          (p, i) =>
            '<section data-turn="user"><div data-message-author-role="user">' +
            p +
            '</div></section><section data-turn="assistant"><h6 class="sr-only">ChatGPT said:</h6><div data-message-author-role="assistant"><div class="markdown">' +
            replies[i] +
            '</div></div><button>Copy</button></section>',
        )
        .join('');
    },
    { inputs, replies },
  );
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 398, height: 600 });
  await pop.goto('https://extension.test/popup.html');
  await pop.getByText('3 prompts have no reply yet.').waitFor();
  await cap(pop, 'missing19');
  await pop.locator('#find-replies').click();
  await pop.getByText(/Add 6 output tokens/).waitFor();
  assert.equal(await pop.locator('dialog select').count(), 3);
  await cap(pop, 'scan19');
  assert.equal(
    await pop.evaluate(
      () => document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth,
    ),
    true,
  );
  assert.equal(total().output, 0);
  await pop.locator('dialog select').nth(1).selectOption('1');
  assert.ok(await pop.locator('dialog [type=submit]').isDisabled());
  await pop.locator('dialog select').nth(1).selectOption('2');
  await pop.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(total().output, 0);
  await pop.locator('#find-replies').click();
  await pop.getByText(/Add 6 output tokens/).waitFor();
  await pop.getByRole('button', { name: 'Save replies' }).click();
  await until(() => total().output === 6, 'saving all reviewed replies');
  await pop.locator('dialog').waitFor({ state: 'detached' });
  assert.deepEqual(total(), { input: 19, output: 6, total: 25, turns: 3 });
  assert.equal(await pop.locator('#output').innerText(), '6');
  assert.equal(await pop.locator('#outShare').innerText(), '24%');
  const result = Ledger.pageUsage(h.access(), 'chatgpt', key);
  assert.equal(result.waiting, 0);
  assert.deepEqual(result.local, total());
  for (const sample of [...inputs, ...replies]) assert.ok(!JSON.stringify(h.access()).includes(sample));
  await cap(pop, 'recovered19');
  console.log(
    'PASS Find replies, duplicate prevention, cancel, save and widget totals for 3 entries and 19 input tokens',
  );
  await pop.close();
  await page.close();
  pages.delete(selected);
  await h.send({ type: 'clear' });
};
