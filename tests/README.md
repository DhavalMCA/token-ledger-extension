# Developer notes

The extension directory is self-contained. The tests are outside the installed extension. They use no real accounts or chat data.

## Run the checks

Use Node 22 or later from the extracted ZIP root. No npm dependencies are needed for the logic and worker tests.

```sh
node --test tests/core.test.cjs tests/worker.test.cjs
```

For offline browser fixtures, install Playwright in the extracted root and run the test script.

```sh
npm install --no-save playwright
npx playwright install chromium
node tests/browser.cjs
node tests/unpacked.cjs
```

Set CHROME_BIN to a Chromium executable to use a local browser. Both tests route page requests to local HTML. The browser.cjs harness runs the production worker in a Node VM and supplies test doubles for Chrome extension storage, tabs, messaging, permissions and scripting.

The unpacked.cjs test loads the actual extension in a temporary Chromium profile. It checks a deeply nested ChatGPT transcript with hidden author labels, a hidden second chat and a new conversation URL. It verifies automatic storage, the visible reply length, review pairs and streaming replacements. It requires a Chromium build that supports loading unpacked extensions via command-line flags.

## Tokenizer

The local bundle uses [gpt-tokenizer 4.1.2](https://github.com/niieani/gpt-tokenizer), under the MIT license in extension/lib/LICENSE.txt. It counts plain text with o200k_base and treats special-token strings as literal input. To rebuild the bundle from the root, use the commands below.

```sh
npm install --no-save gpt-tokenizer@4.1.2 esbuild@0.28.2
npx esbuild tests/tokenizer-entry.mjs --bundle --format=iife --target=chrome120 --charset=utf8 --outfile=extension/lib/count.js --legal-comments=none
```

## Design

The isolated content script waits for a user send action and confirmation in the DOM. One random receipt ID associates streaming updates with a single send. The service worker serialises writes, validates the sender and stores numeric totals. The dashboard and popup read the same local data. Pausing or clearing increments a counter so late updates from an earlier tracking session are ignored.

The transcript tests cover pages without standard role labels, open shadow roots, rejecting prompt echoes, privacy of the diagnostic display, percentage calculations, and correction of earlier automatic output counts. The test data is synthetic.

The widget tests use a test-only reference to the closed shadow root. Pointer and keyboard events come from Chromium. The tests cover per-page and per-tool totals, position persistence, viewport changes, changing chats and recovery. Set WIDGET_ONLY=1 to run just the widget browser checks.

## Version 1.1.1 checks

Set FIND_ONLY=1 for the three-entry ChatGPT review and save test. PENDING_ONLY=1 also covers automatic output before requesting popup diagnostics, manual recovery, partially rendered replies, history events, shadow roots, side panels and unrelated chat navigation. The worker test rejects stale updates, repeated IDs and edits to completed replies. It checks that a batch with a stale item leaves all other items unchanged.

Clicking Find replies reads completed, loaded pairs from the active ChatGPT tab. The popup offers a default selection only for unique equal input counts on the same page. This is a suggestion for review. The worker checks every selected entry before writing any updated counts. Conversations and answers are not saved to extension storage.
