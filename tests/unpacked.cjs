'use strict';
// Exercise the unpacked extension in a temporary profile. No live account or provider requests.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const extension = require('node:path').resolve(__dirname, '../extension');

async function run() {
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  try {
    ctx.setDefaultTimeout(8000);
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    await ctx.route(/^https?:/, (route) => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><main>
        <section aria-label="Conversation">
          <div id="thread"></div>
          <h4>Latest response</h4>
          <div contenteditable="true" id="prompt-textarea" aria-label="Work with ChatGPT"></div>
          <span>Extra High</span>
        </section>
        <aside>Summary</aside>
      </main>`,
    }));
    const page = await ctx.newPage();
    await page.goto('https://chatgpt.com/');
    const send = (type) => worker.evaluate(async (type) => {
      const [tab] = await chrome.tabs.query({active:true,lastFocusedWindow:true});
      return chrome.tabs.sendMessage(tab.id, {type}, {frameId:0});
    }, type);
    await page.locator('[data-token-ledger="launcher"]').waitFor({state:'attached'});
    const initial = await send('diagnose');
    console.log('Tracker ready:', initial.ready, initial.lastError);
    assert.ok(initial.ready);
    await page.evaluate(() => {
      const editor = document.querySelector('[contenteditable]');
      editor.onkeydown = (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        const thread = document.querySelector('#thread');
        thread.insertAdjacentHTML('beforeend',
          '<div data-turn-transcript><div><h4 class="sr-only" data-conversation-role="user"><span hidden>You</span>You said:</h4><div class="question"></div><button>Copy message</button></div></div>');
        const question = thread.lastElementChild.querySelector('.question');
        question.innerHTML = '<div>'.repeat(12) + '<span></span>' + '</div>'.repeat(12);
        question.querySelector('span').textContent = editor.innerText;
        editor.textContent = '';
        history.replaceState({}, '', '/c/example');
      };
    });
    const input = page.locator('#prompt-textarea');
    await input.fill('Reply with only the word banana');
    await input.press('Enter');
    const stats = () => worker.evaluate(async () => {
      const {ledger} = await chrome.storage.local.get('ledger');
      return Object.values(ledger.days)[0]?.chatgpt;
    });
    async function waitForCount(output) {
      for (let i = 0; i < 50; i++) {
        const row = await stats();
        if (row?.output === output && row.turns === 1 && row.input === 6) return;
        await new Promise(resolve => setTimeout(resolve,100));
      }
      console.log('Diagnostics', await send('diagnose'));
      assert.deepEqual(await stats(), {turns:1,input:6,output});
    }
    await waitForCount(0);
    await page.evaluate(() => {
      document.querySelector('[data-turn-transcript]').insertAdjacentHTML('beforeend',
        '<div data-turn-response><div data-final-response data-chatgpt-assistant-response>' +
        '<h4 class="sr-only" data-conversation-role="assistant"><span hidden>ChatGPT</span>ChatGPT said:</h4>' +
        '<div data-response-body><p>banana</p></div></div><button>Copy</button><button>Feedback</button></div>');
      document.querySelector('main').insertAdjacentHTML('beforeend',
        '<div hidden data-chatgpt-assistant-response><div data-response-body>Other chat</div></div>');
    });
    await waitForCount(1);
    console.log('Automatic count', await stats());
    const pairs = await send('findReplies');
    assert.deepEqual(pairs.pairs, [{prompt:'Reply with only the word banana',reply:'banana'}]);
    const report = await send('diagnose');
    assert.equal(report.chars, 6);
    assert.equal(report.visibleChars, 6);
    assert.equal(report.questions, 1);
    assert.equal(report.answered, 1);
    await page.locator('#thread p').evaluate(el => { el.textContent = 'Hello, world!'; });
    await waitForCount(4);
    assert.equal((await send('diagnose')).chars, 13);
    await page.locator('#thread p').evaluate(el => { el.textContent = 'banana'; });
    await waitForCount(1);
    console.log('PASS Unpacked extension, message matching, real storage and reply review');
  } finally {
    await ctx.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });


