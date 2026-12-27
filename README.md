![Token Ledger v1.1.3 — local-only AI chat token estimator](assets/banner.svg)

# Token Ledger

Token Ledger (v1.1.3) is a local-only Chrome extension that estimates visible input and output tokens across AI web chats, tracks personal budgets, and reads supported usage panels.

![How Token Ledger works](assets/flow.svg)

## Screenshots

- Popup: `![Token Ledger popup](screenshots/popup.png)` *(placeholder — add your screenshot)*
- Dashboard: `![Token Ledger dashboard](screenshots/dashboard.png)` *(placeholder — add your screenshot)*

## Features

- Tracks new messages automatically on 15 built-in AI chat sites: ChatGPT, Claude, Gemini, Perplexity, Microsoft Copilot, Grok, DeepSeek, Mistral Le Chat, Poe, Qwen, Google AI Studio, Kimi, Meta AI, You.com, and OpenRouter (`/chat`).
- Supports optional custom sites (HTTPS sites, or `http://localhost` and `http://127.0.0.1`) enabled per hostname from the popup, with editable CSS selectors for the editor, send button, and reply container.
- Counts visible prompt and reply text locally with the `o200k_base` tokenizer (`gpt-tokenizer` bundled in `extension/lib/count.js`), ignoring buttons, toolbars, hidden elements, thinking blocks, search results/sources/citations, and `"Saved memory"` / `"Saved info"` status notes.
- Adds estimated image input tokens on Claude (`claude.ai`) using `⌈width / 28⌉ × ⌈height / 28⌉`, scaling oversized images down first (max edge `2576` px and `4,784` tokens on high-resolution models detected from the model selector such as `4.7+`, `5+`, or `Mythos`; `1568` px and `1,568` tokens on standard models). Supports text + image and image-only prompts.
- Popup: shows `Estimated visible tokens today`, input/output counts and percentages, entry count, progress ring (input share, or personal budget usage when set), active tab status, `Add usage`, `Edit output`, `Recover reply` (for missing replies), `Find replies` (ChatGPT only), `Check this tab`, top 4 tools under `Usage by tool` (with distinct icons for Claude and ChatGPT), Tracking/Paused toggle, and floating icon controls (`Hide icon` / `Show icon`, `Reset position`).
- Floating on-page icon (closed Shadow DOM) showing today's estimated tokens for `This page` or `All pages` on the current tool, draggable by pointer or arrow keys (`Shift` for larger steps), with position and visibility saved per tool.
- Dashboard: defaults to `Last 7 days` with switcher for `Today`, `7 days`, `30 days`, and `This month`; shows summary totals, stacked daily activity chart, personal budget card, `Usage by tool` table, CSV export, `Sites & limits` (provider balance snapshots, personal budgets, connected sites and selectors), and `Settings` (local self-check and `Clear history`).
- Personal token budgets across all tools or per tool (daily at local midnight, weekly on Monday, or monthly on the 1st). The toolbar badge turns amber at 80% used and red at 100% or more; sending is never blocked.
- Reads supported English balance labels (`%`, `tokens`, `messages`, `credits`) from visible usage panels (for sites other than ChatGPT, Claude, and Gemini, percentage labels are filtered out).
- Skips incognito tabs and embedded frames.

## Installation

1. Download and extract this repository, or clone it:
   ```sh
   git clone https://github.com/DhavalMCA/token-ledger-extension.git
   ```
2. No build step is required. The `extension/` folder is ready to load as-is (for Chrome 120 or later).
   - Optional: only if you want to rebuild the bundled tokenizer (`extension/lib/count.js`), run from the repository root:
     ```sh
     npm install --no-save gpt-tokenizer@4.1.2 esbuild@0.28.2
     npx esbuild tests/tokenizer-entry.mjs --bundle --format=iife --target=chrome120 --charset=utf8 --outfile=extension/lib/count.js --legal-comments=none
     ```
3. Open `chrome://extensions`.
4. Turn on **Developer mode**.
5. Click **Load unpacked** and select the `extension/` folder (the folder containing `manifest.json`).
6. Refresh any already-open AI chat tabs.

## How to use

- Send a new message in a supported chat. Token Ledger counts the prompt and updates the same entry as the reply streams. Old chat history already on the page is ignored.
- Click the toolbar icon to view today's visible token estimate, input/output split, entry count, and tool breakdown, or click **Tracking** / **Paused** to pause and resume automatic tracking.
- Use **Add usage** to log missed entries manually (either token numbers or pasted text counted locally).
- Use **Edit output** to replace a partial automatic reply count, **Recover reply** for a prompt with no detected output, or **Find replies** (ChatGPT only) to review and match missing replies on the open page.
- Click **Set a personal token budget** in the popup (or go to **Dashboard > Sites & limits**) to set daily, weekly, or monthly limits.
- Click **Enable site** in the popup on another trusted HTTPS or localhost chat site to enable tracking there. Adjust CSS selectors in **Dashboard > Sites & limits** if a site's layout changes.
- Use the green floating icon on chat pages to switch between **This page** and **All pages** for that tool. Hide, show, or reset it from the popup.
- Open **Dashboard** to inspect longer date ranges, export a CSV of all saved totals, run the local self-check, or clear saved history (budgets and site settings are kept).

## Privacy

**What it reads**
- Prompt text typed or submitted in supported chat editors, and visible reply text in the same tab (excluding controls, hidden text, thinking blocks, search results/sources/citations, and `"Saved memory"` / `"Saved info"` notes).
- On Claude (`claude.ai`), pixel dimensions (`width`, `height`) of image files attached via file picker (`change`), `paste`, or `drop`, or composer/turn `<img>` thumbnails, plus the visible model selector label to pick high-resolution vs standard image limits. Raw image data is not stored.
- Visible English usage/balance panels inside dialogs, tabpanels, dedicated usage elements, or URLs containing `usage` / `usage-limits`. Chat message text and editors are excluded from balance scanning.
- On ChatGPT (`chatgpt.com` / `chat.openai.com`), **Find replies** reads loaded prompt/reply pairs in the active tab only when you click it.

**Permissions and why they are needed**
- `storage`: stores numeric counts, budgets, snapshots, custom sites, CSS selectors, floating icon settings, and temporary receipts locally in `chrome.storage.local`, plus temporary ChatGPT refresh-matching fingerprints in `chrome.storage.session`.
- `activeTab`: checks the active tab URL and incognito state when you open the popup, communicates with the tracker on that tab, and enables custom site injection after you approve access.
- `scripting`: injects the tracker into an already-open supported tab from the popup and registers, updates, or unregisters content scripts for custom sites you enable.
- `alarms`: runs a daily `midnight` alarm to prune expired history, receipts, and snapshots and re-check custom site permissions.
- `optional_host_permissions` (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`): requested only when you click **Enable site** for a custom host, scoped to that site's origin pattern (`<protocol>//<hostname>/*`).
- Static content script matches in `manifest.json`: load the tracker automatically on the 15 built-in AI chat hosts listed under Features.

**Where data is stored**
- `chrome.storage.local` (key `ledger`): daily per-tool numeric totals (kept up to 365 days), short-lived turn receipts (random UUID, date, tool, numeric counts, timestamp, optional 16-byte SHA-256 route hash, and flags), budgets, numeric provider snapshots (expire after 24 hours), custom site configs/selectors, floating icon positions/visibility, pause state, and an epoch counter.
- `chrome.storage.session` (ChatGPT only): temporary `pending-chatgpt-<tabId>` entries holding SHA-256 fingerprints of the prompt and path to reconnect a pending reply across a page refresh for up to 10 minutes.
- `chrome.storage.sync` is not used.

**Does anything leave your browser?**
- No. The extension makes no external network requests, and `manifest.json` enforces `connect-src 'none'` on extension pages. Chat text, images, full URLs, and page titles are not sent anywhere and are not saved to storage.

## Accuracy and limits

- All token counts are **estimates** using the single `o200k_base` reference tokenizer (special-token strings are treated as literal text). It is approximate for models that use a different tokenizer, including Claude.
- Hidden context (system prompts, tool definitions, memory), earlier conversation history sent on each turn, reasoning/thinking tokens, search results, and non-image uploaded files (such as PDFs or documents) are **not** counted.
- Plan usage percentages shown in provider snapshots measure a provider's own allowance, not personal token budgets, and are never converted to tokens.
- Provider UI changes, iframes, closed shadow roots, voice input, edits, regenerations, redirects, or switching chats mid-reply can cause missed or inaccurate counts.
- Manual and pasted text fields are limited to 2,000,000 characters per field.
- Claude image counting supports up to 100 images per message and integer dimensions up to `100,000 × 100,000`.
- Page totals group entries by origin and path (plus hash routes starting with `#/`), so chats sharing the same path share a count. Accounts used in the same browser profile are combined.
- Incognito tabs, embedded frames, desktop/mobile apps, CLI tools, and API calls are not tracked.

## Known issues

- Removing an attached image on Claude before sending may still be counted if the removal control or thumbnail is not recognized by the content script.
- Image token counting is implemented for Claude only; ChatGPT image counting is not implemented and is untested.
- Microsoft Edge and Brave are untested.

## Contributing

1. Run the unit and worker tests (Node 22+ required; no npm install needed):
   ```sh
   node --test tests/core.test.cjs tests/worker.test.cjs
   ```
2. Optional offline browser fixture tests require Playwright:
   ```sh
   npm install --no-save playwright
   npx playwright install chromium
   node tests/browser.cjs
   node tests/unpacked.cjs
   ```
   See `tests/README.md` for details.
3. Keep changes local-only (no external requests or stored chat text) and open a pull request describing what changed and how you tested it.

## License

MIT.

*(Third-party notice: the bundled `gpt-tokenizer` library in `extension/lib/count.js` is licensed under MIT — see `extension/lib/LICENSE.txt`.)*

## Disclaimer

Token Ledger is an independent open-source project and is not affiliated with, sponsored by, or endorsed by Anthropic or OpenAI (or any other AI provider whose websites it supports).
