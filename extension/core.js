/* Pure date, meter and site helpers shared by the worker, pages and tests. */
(() => {
  if (globalThis.Ledger) return;
  const sites = {
    chatgpt: [
      'ChatGPT',
      'chatgpt.com chat.openai.com',
      '#107b65',
      '[data-message-author-role="assistant"],[data-turn="assistant"],[data-turn-role="assistant"],[data-message-author-role="model"],[data-testid="assistant-turn"],[data-testid="assistant-response"],[data-testid="conversation-turn-assistant"],[data-testid="assistant-message-content"],[data-testid="message-content"][data-author="assistant"],[data-testid^="conversation-turn-"] .markdown,main .markdown,main .markdown-body,main .prose,[role="main"] .markdown,[role="log"] .markdown',
      '[data-message-author-role="user"],[data-turn="user"],[data-turn-role="user"],[data-testid="user-turn"]',
    ],
    claude: [
      'Claude',
      'claude.ai',
      '#c65b32',
      '[data-testid="assistant-message"],[data-is-streaming] .font-claude-response,.font-claude-response',
      '[data-testid="user-message"]',
    ],
    gemini: [
      'Gemini',
      'gemini.google.com',
      '#366dd7',
      'model-response message-content,model-response .model-response-text,model-response',
      'user-query',
    ],
    perplexity: [
      'Perplexity',
      'perplexity.ai www.perplexity.ai',
      '#087f8e',
      '[data-testid="answer"],[data-testid="answer-content"],main .prose,#root .prose',
      '[data-testid="query"],[data-testid="user-query"]',
    ],
    copilot: [
      'Copilot',
      'copilot.microsoft.com',
      '#6746ba',
      '[data-content="ai-message"],[data-testid="ai-message"],[data-testid="assistant-message"]',
      '[data-content="user-message"],[data-testid="user-message"]',
    ],
    grok: [
      'Grok',
      'grok.com www.grok.com',
      '#414859',
      '.message-bubble .response-content-markdown,.response-content-markdown,[data-testid="assistant-message"]',
      '.message-bubble .whitespace-pre-wrap,[data-testid="user-message"]',
    ],
    deepseek: [
      'DeepSeek',
      'chat.deepseek.com',
      '#3455bf',
      '.ds-message .ds-markdown,.ds-markdown,[data-role="assistant"]',
      '[data-role="user"],.ds-message .fbb737a4',
    ],
    mistral: [
      'Le Chat',
      'chat.mistral.ai',
      '#c7530c',
      '[data-message-author-role="assistant"],[data-message-role="assistant"],[data-testid="assistant-message"],.prose',
      '[data-message-author-role="user"],[data-message-role="user"]',
    ],
    poe: [
      'Poe',
      'poe.com www.poe.com',
      '#663db6',
      '[class*="botMessageBubble"],[class*="leftSideMessageBubble"],[class*="Message_leftSide"] [class*="Markdown_markdownContainer"]',
      '[class*="rightSideMessageBubble"]',
    ],
    qwen: [
      'Qwen',
      'chat.qwen.ai qwen.ai',
      '#6548df',
      '.qwen-markdown,.chat-assistant-message,.response-message-content,[id^="response-message-"]',
      '.chat-user-message,[id^="user-message-"]',
    ],
    studio: [
      'Google AI Studio',
      'aistudio.google.com',
      '#275ab7',
      'ms-chat-turn.model,ms-chat-turn[data-turn-role="model"],ms-chat-turn .model-prompt-container,ms-chat-turn .model-response-container',
      'ms-chat-turn.user,ms-chat-turn[data-turn-role="user"]',
    ],
    kimi: [
      'Kimi',
      'kimi.com www.kimi.com kimi.moonshot.cn',
      '#2e59c4',
      '.segment-assistant,.chat-content-item-assistant,.markdown-container',
      '.segment-user,.chat-content-item-user',
    ],
    meta: [
      'Meta AI',
      'www.meta.ai meta.ai',
      '#1760c1',
      '[data-testid="assistant-message"],[data-testid="bot-message"],[data-message-role="assistant"]',
      '[data-testid="user-message"]',
    ],
    you: [
      'You.com',
      'you.com www.you.com',
      '#a34876',
      '[data-testid="youchat-answer"],[data-testid="answer"],[data-testid="ai-response"],main .prose',
      '[data-testid="user-query"]',
    ],
    openrouter: [
      'OpenRouter',
      'openrouter.ai',
      '#595d83',
      '[data-role="assistant"],[data-testid="assistant-message"],main .prose',
      '[data-role="user"]',
    ],
  };
  const byHost = new Map();
  for (const [id, [, hosts]] of Object.entries(sites)) for (const h of hosts.split(' ')) byHost.set(h, id);
  function identify(raw) {
    try {
      const u = new URL(raw);
      const local = ['127.0.0.1', 'localhost'].includes(u.hostname);
      if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null;
      if (['chromewebstore.google.com', 'chrome.google.com'].includes(u.hostname)) return null;
      const known = byHost.get(u.hostname);
      if (known === 'openrouter' && !/^\/chat(?:\/|$)/.test(u.pathname)) return null;
      if (known) return { id: known, host: u.hostname, builtin: true };
      const pattern = u.protocol + '//' + u.hostname + '/*';
      return { id: 'site:' + pattern, pattern, host: u.hostname, builtin: false };
    } catch {
      return null;
    }
  }
  const label = (id) =>
    sites[id]?.[0] ||
    (id === 'all'
      ? 'All tools'
      : id === 'other'
        ? 'Other tool'
        : id.replace(/^site:https?:\/\//, '').replace(/\/\*$/, ''));
  const pad = (d) => String(d).padStart(2, '0');
  function day(raw = Date.now(), offset = 0) {
    const d = new Date(raw);
    d.setDate(d.getDate() + offset);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function start(period, now = Date.now()) {
    if (period === 'month') return day(now).slice(0, 8) + '01';
    const offset =
      period === 'week' ? (new Date(now).getDay() + 6) % 7 : period === '30d' ? 29 : period === '7d' ? 6 : 0;
    return day(now, -offset);
  }
  const zero = () => ({ input: 0, output: 0, turns: 0, total: 0 });
  const initial = () => ({
    days: {},
    receipts: {},
    limits: {},
    snapshots: {},
    custom: {},
    profiles: {},
    widgets: {},
    paused: false,
    epoch: 0,
  });
  function totals(state, period = 'day', id = 'all', now = Date.now()) {
    const first = start(period, now),
      last = day(now),
      sums = zero();
    for (const [date, tools] of Object.entries(state.days)) {
      if (date < first || date > last) continue;
      for (const [key, n] of Object.entries(tools)) {
        if (id !== 'all' && key !== id) continue;
        sums.input += n.input;
        sums.output += n.output;
        sums.turns += n.turns;
      }
    }
    sums.total = sums.input + sums.output;
    return sums;
  }
  function meter(state, id = 'all', now = Date.now()) {
    const limit = state.limits[id];
    if (!limit) return null;
    const used = totals(state, limit.period, id, now).total;
    return { ...limit, used, left: Math.max(limit.amount - used, 0), ratio: used / limit.amount };
  }
  function trim(state, now) {
    const cutoff = day(now, -364);
    for (const key of Object.keys(state.days)) if (key < cutoff) delete state.days[key];
    for (const [key, r] of Object.entries(state.receipts))
      if (now - r.at > (typeof r.output === 'number' && !r.manual ? 24 : 2) * 3600000)
        delete state.receipts[key];
    for (const [key, r] of Object.entries(state.snapshots))
      if (now - r.at > 86400000) delete state.snapshots[key];
  }
  // One receipt per send. A new output value replaces the preceding partial reply.
  function apply(state, tool, uid, input, output, now = Date.now()) {
    const prev = state.receipts[uid];
    if (prev && prev.tool !== tool) throw Error('Mismatched tool.');
    const date = prev?.date || day(now);
    const row = ((state.days[date] ??= {})[tool] ??= { input: 0, output: 0, turns: 0 });
    if (!prev) {
      row.turns++;
      row.input += input;
    }
    row.output += output - (prev?.output || 0);
    // A streaming update or manual correction belongs to the original page.
    state.receipts[uid] = { date, tool, input: prev?.input ?? input, output, at: now };
    if (prev?.page) state.receipts[uid].page = prev.page;
    trim(state, now);
  }
  // Use a local identifier for the route. Never log the full URL, title, query or fragment.
  let routeCache;
  function pageId(raw) {
    const url = new URL(raw);
    const fragment = url.hash.startsWith('#/') ? url.hash.split('?')[0] : '';
    const path = url.origin + url.pathname.replace(/\/+$/, '') + fragment;
    if (routeCache?.path !== path) {
      const bytes = new TextEncoder().encode(path);
      const key = crypto.subtle
        .digest('SHA-256', bytes)
        .then((digest) =>
          Array.from(new Uint8Array(digest, 0, 16), (v) => v.toString(16).padStart(2, '0')).join(''),
        );
      routeCache = { path, key };
    }
    return routeCache.key;
  }
  function pageUsage(data, id, page, now = Date.now()) {
    const today = day(now),
      local = zero();
    let waiting = 0;
    if (page)
      for (const r of Object.values(data.receipts)) {
        if (r.tool !== id || r.page !== page || r.date !== today || r.manual) continue;
        local.input += r.input || 0;
        local.output += r.output;
        local.turns++;
        if (!r.output) waiting++;
      }
    local.total = local.input + local.output;
    const snapshot = data.snapshots[id];
    return {
      local,
      waiting,
      site: totals(data, 'day', id, now),
      meter: meter(data, id, now),
      snap: snapshot && now - snapshot.at < 86400000 ? snapshot : null,
      settings: data.widgets?.[id] || {},
      paused: data.paused,
    };
  }
  const periods = { day: 'Daily', week: 'Weekly', month: 'Monthly' };
  function percent(value, total) {
    if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0 || value < 0) return '—';
    const share = (value * 100) / total;
    if (share > 0 && share < 0.1) return '<0.1%';
    if (share > 99.9 && share < 100) return '>99.9%';
    if (share > 100 && share < 100.1) return '>100%';
    return Number(share.toFixed(1)).toLocaleString('en-US') + '%';
  }
  const fmt = (n) => n.toLocaleString('en-US');
  const compact = (n) =>
    n < 1000
      ? String(n)
      : new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 2 }).format(n);
  function claudeImageTokens(width, height, highRes = false) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return 0;
    const maxEdge = highRes ? 2576 : 1568,
      maxTokens = highRes ? 4784 : 1568;
    const count = (w, h) => Math.ceil(w / 28) * Math.ceil(h / 28);
    const fits = (w, h) =>
      Math.ceil(w / 28) * 28 <= maxEdge && Math.ceil(h / 28) * 28 <= maxEdge && count(w, h) <= maxTokens;
    if (fits(width, height)) return count(width, height);
    const long = Math.max(width, height),
      short = Math.min(width, height);
    let lo = 1,
      hi = Math.min(Math.floor(long), maxEdge),
      bestW = 1,
      bestH = 1;
    while (lo <= hi) {
      const midW = Math.floor((lo + hi) / 2),
        midH = Math.max(1, Math.round((midW * short) / long));
      if (fits(midW, midH)) {
        bestW = midW;
        bestH = midH;
        lo = midW + 1;
      } else {
        hi = midW - 1;
      }
    }
    return count(bestW, bestH);
  }
  function csv(state) {
    const result = ['Date,Tool,Input tokens,Output tokens,Total tokens,Entries'];
    for (const date of Object.keys(state.days).sort())
      for (const [id, n] of Object.entries(state.days[date])) {
        const name = label(id)
          .replace(/^[=+@-]/, "'$&")
          .replaceAll('"', '""');
        result.push([date, '"' + name + '"', n.input, n.output, n.input + n.output, n.turns].join(','));
      }
    return result.join('\r\n') + '\r\n';
  }
  globalThis.Ledger = {
    sites,
    byHost,
    identify,
    label,
    day,
    start,
    zero,
    initial,
    pageId,
    pageUsage,
    totals,
    meter,
    trim,
    apply,
    periods,
    percent,
    fmt,
    compact,
    claudeImageTokens,
    csv,
  };
})();
