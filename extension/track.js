/* Observe new sends in the isolated world. The separate widget owns its own shadow tree. */
(() => {
  if (globalThis.__tokenLedger || chrome.extension?.inIncognitoContext) return;
  const L = globalThis.Ledger,
    site = L.identify(location.href);
  if (!site) return;
  globalThis.__tokenLedger = true;
  const id = site.id,
    profile = L.sites[id];
  const editors =
    'textarea,[contenteditable="true"],[contenteditable="plaintext-only"],[role="textbox"][contenteditable]';
  const answerFallback =
    '[data-message-author-role="assistant"],[data-message-role="assistant"],[data-testid="assistant-message"],[data-role="assistant"],[data-author="assistant"],.assistant-message,.message.assistant,.bot-message';
  const questionFallback =
    '[data-message-author-role="user"],[data-message-role="user"],[data-testid="user-message"],[data-role="user"],[data-author="user"],.user-message,.message.user';
  const chatQuestions =
    '[data-message-author-role=user],[data-turn=user],[data-turn-role=user],[data-author-role=user],[data-testid=user-message-content],[data-testid=user-message],[data-role=user],.user-message-bubble-color';
  const responseBody = '[data-chatgpt-assistant-response] [data-response-body], [data-final-response] [data-response-body]';
  const chatReplies = responseBody + ',' +
    '[data-message-author-role=assistant],[data-message-author-role=model],[data-turn=assistant],[data-turn-role=assistant],[data-author-role=assistant],[data-role=assistant],[data-message-role=assistant],[data-testid=assistant-message],[data-testid=assistant-message-content]';
  const contentBoundary =
    'nav,[role=navigation],textarea,[contenteditable=true],[role=dialog],[data-testid=composer],form:has(textarea,[contenteditable=true])';
  let cfg = { allowed: false },
    turn,
    scanTimer,
    panelTimer,
    lastPanel = '',
    lastError = '',
    lastSave = 0,
    replySeen = false;
  const enabled = () => cfg.allowed && !cfg.paused && !!chrome.runtime.id;
  const visible = (el) =>
    (!!el?.getClientRects().length ||
      (el &&
        getComputedStyle(el).display === 'contents' &&
        [...el.children].some((c) => c.getClientRects().length))) &&
    !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    getComputedStyle(el).visibility !== 'hidden';
  const text = (el) => (typeof el?.value === 'string' ? el.value : (el?.innerText ?? '')).trim();
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  function query(sel, base = document) {
    try {
      return [...base.querySelectorAll(sel)].filter(visible);
    } catch {
      lastError = 'Check your CSS selectors in the dashboard.';
      return [];
    }
  }
  function findEditor(target, form) {
    const sel = cfg.selectors?.editor || editors;
    let el = target?.closest?.(sel);
    if (!el && document.activeElement?.matches(sel)) el = document.activeElement;
    if (!el) {
      const list = query(sel, form || document);
      el =
        list.filter((e) => text(e)).at(-1) ||
        (id === 'claude'
          ? list
              .filter(
                (e) =>
                  claudeImages(findComposer(e)).length || imageBatch.queued > 0 || imageBatch.items.length > 0,
              )
              .at(-1)
          : undefined);
    }
    if (
      !el ||
      !visible(el) ||
      el.disabled ||
      el.readOnly ||
      el.closest(
        'nav,aside,[role="search"],[role="searchbox"],[role="dialog"] input,input[type="password"],input[type="email"]',
      )
    )
      return;
    if (el.tagName === 'INPUT' && (!cfg.selectors?.editor || !['text', 'search'].includes(el.type))) return;
    if (
      !cfg.selectors?.editor &&
      /password|passcode|one.time.code|e-?mail|search chats|rename|feedback|comment|phone|api.key|secret|settings/i.test(
        [
          el.name,
          el.id,
          el.placeholder,
          el.autocomplete,
          el.getAttribute('aria-label'),
          location.pathname,
        ].join(' '),
      )
    )
      return;
    if (el.closest('form')?.querySelector('input[type="password"]')) return;
    if (
      !cfg.selectors?.editor &&
      el.closest('[role="dialog"],dialog,header') &&
      !el.matches('#prompt-textarea,[data-testid*="chat"],[data-testid*="prompt"]')
    )
      return;
    return el;
  }
  // Some conversation views expose the author only as an accessibility heading.
  // Stay inside one turn even if the actual text is many wrappers deep.
  const authors = new WeakMap();
  const headingSelector = 'h1,h2,h3,h4,h5,h6,[role=heading]';
  const authorLabel = /^(You|Me|ChatGPT|Assistant) said\s*:?$/i;
  function headingMessages(root) {
    const entries = new Map();
    for (const heading of root.querySelectorAll(headingSelector)) {
      // The rendered heading omits a second, hidden copy of the author name.
      const label = norm(heading.innerText);
      if (!authorLabel.test(label)) continue;
      if (
        !visible(heading) ||
        heading.closest(contentBoundary + ',aside,[role=complementary],.markdown,.prose,pre,blockquote,button') ||
        !heading.closest('main,[role=main],[role=log],[aria-label="Conversation" i]')
      ) continue;
      let item = heading.parentElement;
      while (item && !item.matches('main,[role=main],[role=log],[aria-label="Conversation" i],body')) {
        if (item.querySelector(editors) || [...item.querySelectorAll(headingSelector)].some(
          (h) => h !== heading && (authorLabel.test(norm(h.innerText)) || norm(h.innerText) === 'Latest response'),
        )) break;
        if (visible(item) && norm(item.innerText) !== label) {
          authors.set(item, heading);
          entries.set(item, /^(You|Me) /i.test(label) ? 'user' : 'assistant');
          break;
        }
        item = item.parentElement;
      }
    }
    return entries;
  }
  function headingText(item, isAnswer = true) {
    const author = authors.get(item);
    const excluded = buildExcluded(item, isAnswer);
    let result = '', lastBlock;
    visitText(item, (leaf) => {
      if (author.contains(leaf) || !liveText(leaf, excluded, item) || !after(leaf, author)) return;
      const block = leaf.parentElement.closest('p,div,li,pre,h1,h2,h3,h4,h5,h6,td,blockquote,section,article');
      if (lastBlock && block !== lastBlock) result += '\n\n';
      result += leaf.data;
      lastBlock = block;
    });
    return result.trim();
  }
  function messages(isAnswer) {
    const selector = isAnswer
      ? cfg.selectors?.answer || [profile?.[3], answerFallback].filter(Boolean).join(',')
      : [profile?.[4], questionFallback].filter(Boolean).join(',');
    const nodes = query(selector).filter((n) => {
      if (n.closest('aside,nav,textarea,[contenteditable=true],[role="dialog"],[role="navigation"]'))
        return false;
      if (isAnswer && n.closest(nonReply)) return false;
      if (id === 'chatgpt' && isAnswer && !cfg.selectors?.answer) {
        if (
          n.closest(
            profile[4] +
              ',' +
              questionFallback +
              ',form,[data-testid="composer"],[data-testid="user-message-content"]',
          )
        )
          return false;
        // Ignore generic Markdown wrappers around an entire conversation.
        if (
          n.matches('.prose,.markdown,.markdown-body') &&
          n.querySelector(profile[4] + ',' + questionFallback)
        )
          return false;
      }
      return true;
    });
    if (id === 'chatgpt' && !cfg.selectors?.answer && isAnswer) {
      const bodies = query(responseBody).filter((n) => !n.closest(contentBoundary + ',aside,[role=complementary]'));
      if (bodies.length) return bodies;
    }
    if (!nodes.length && id === 'chatgpt' && !cfg.selectors?.answer) {
      for (const [item, role] of headingMessages(document))
        if (role === (isAnswer ? 'assistant' : 'user')) nodes.push(item);
    }
    // When a response and its Markdown child both match, keep the outer message.
    const all = new Set(nodes);
    return nodes.filter((n) => {
      for (let p = n.parentElement; p; p = p.parentElement) if (all.has(p)) return false;
      return true;
    });
  }
  function questionText(node) {
    if (!node) return '';
    if (authors.has(node)) return norm(headingText(node, false));
    const body = node.querySelector(
      '[data-message-author-role="user"],[data-testid="user-message-content"],.whitespace-pre-wrap',
    );
    return norm(extractText(body || node, false)).replace(/^You said:\s*/i, '');
  }
  function after(node, anchor) {
    if (!node || !anchor) return false;
    // Compare at a common tree level when only one side is in an open shadow root.
    if (node.getRootNode() !== anchor.getRootNode()) {
      const roots = new Map();
      for (let n = node; n; n = n.getRootNode().host) roots.set(n.getRootNode(), n);
      for (let a = anchor; a; a = a.getRootNode().host) {
        const peer = roots.get(a.getRootNode());
        if (peer) return after(peer, a);
      }
      return false;
    }
    return (
      !!node &&
      !!anchor &&
      !anchor.contains(node) &&
      !node.contains(anchor) &&
      !!(anchor.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)
    );
  }
  function answerText(node) {
    if (!node) return '';
    if (id === 'chatgpt' && !cfg.selectors?.answer && !node.matches(responseBody)) {
      const body = query(responseBody, node).at(-1);
      if (body) node = body;
    }
    if (authors.has(node)) return headingText(node, true);
    if (id === 'chatgpt' && !cfg.selectors?.answer) {
      // Some turns contain an empty progress slot and a separate final answer.
      const bodies = query(
        '[data-message-author-role="assistant"],[data-testid="assistant-message-content"]',
        node,
      );
      const body = bodies.findLast((el) => extractText(el, true));
      if (body) node = body;
    }
    const inner = node.querySelector(
      'message-content,.model-response-text,[data-message-content],.font-claude-response',
    );
    const el = inner && visible(inner) && extractText(inner, true) ? inner : node;
    const excluded = buildExcluded(el, true);
    const parts = [...el.querySelectorAll('.markdown,.markdown-body')].filter(
      (x) => visible(x) && !isExcluded(x, excluded, el) && !x.parentElement.closest('.markdown,.markdown-body'),
    );
    if (parts.length) return parts.map((p) => extractText(p, true, excluded)).filter(Boolean).join('\n\n').trim();
    return extractText(el, true, excluded);
  }
  // Some ChatGPT clients provide no message roles at all. In that case watch
  // only text added after a send, in the same thread as the echoed prompt.
  const skip =
    'nav,aside,header,footer,button,textarea,input,select,option,style,script,noscript,svg,template,[contenteditable]:not([contenteditable="false"]),[aria-hidden=true],[hidden],[inert],[role=toolbar],[role=button],[role=menu],[role=menuitem],[role=navigation],[role=tooltip],[role=status],[role=alert],[role=progressbar],[role=tablist],[role=tab],.sr-only,.visually-hidden,[data-testid="composer"],[data-testid*="disclaimer"]';
  const nonReply =
    'model-thoughts,ms-thought-chunk,thought-block,thinking-block,search-results,grounding-results,sources-carousel,source-card,search-chip,citation-chip,ms-grounding-chunk,ms-search-entry-point,' +
    '[data-testid*="thought" i],[data-testid*="thinking" i],[data-testid*="reasoning" i],[data-test-id*="thought" i],[data-test-id*="thinking" i],[data-test-id*="reasoning" i],' +
    '[data-message-author-role="thought" i],[data-role="thought" i],[data-type="thinking" i],[data-type="thought" i],' +
    '[aria-label*="thinking" i],[aria-label*="thought process" i],[aria-label*="thoughts" i],[aria-label*="reasoning" i],' +
    '.ds-think-content,.font-claude-thought,.thoughts-container,.thoughts-wrapper,.thought-container,.thinking-container,.thinking-content,.thinking-block,.reasoning-container,.reasoning-content,' +
    '[class*="thinking" i],[class*="thought" i],[class*="reasoning" i],' +
    '[data-testid*="search-result" i],[data-testid*="web-search" i],[data-testid*="search_result" i],[data-testid*="sources" i],[data-testid*="citation" i],[data-testid*="grounding" i],[data-testid*="tool-use" i],[data-testid*="tool_use" i],[data-testid*="tool-call" i],' +
    '[data-test-id*="search-result" i],[data-test-id*="sources" i],[data-test-id*="citation" i],[data-test-id*="grounding" i],' +
    '[aria-label*="search result" i],[aria-label*="web search" i],[aria-label*="sources" i],[aria-label*="citations" i],' +
    '.ds-search-card,.sources-container,.grounding-container,.search-results,[class*="search-result" i],[class*="searchResult" i],[class*="search_result" i],[class*="web-search" i],[class*="webSearch" i],[class*="source-card" i],[class*="sourceCard" i],[class*="sources-list" i],[class*="sourcesList" i],[class*="sources-container" i],[class*="grounding" i],[class*="citation" i],' +
    '[data-testid*="memory" i],[data-test-id*="memory" i],[aria-label*="saved memory" i],[aria-label*="memory updated" i],[class*="saved-memory" i],[class*="savedMemory" i],[class*="memory-update" i],[class*="memoryUpdate" i],[class*="memory-note" i],[class*="memoryNote" i]';
  const skipAndMeta = skip + ',' + nonReply;
  const transient =
    /^(?:ChatGPT(?: said)?\s*:?|ChatGPT can make mistakes\.?(?: Check important info\.?)?|Thinking(?: for \d+s)?|Working|Generating(?: response)?|Searching(?: the web)?|Reading|Loading|Please wait|Stop generating|You said:|Copy(?: code)?|Retry|Thought for \d+s|[\d: ]+ ?(?:AM|PM)|[.·…\s]+)(?:\.{1,3}|…)?$/i;
  const metaToggle =
    /^(?:(?:show|hide|view)\s+)?(?:thinking(?:\s+process)?|thoughts?|reasoning|chain\s+of\s+thought|web\s+search|sources?|citations?|references?|search\s+results?|saved\s+memory(?:\s+updated)?|updated\s+saved\s+memory|memory\s+updated|saved\s+to\s+memory)\b|^thought\s+for\b|^search(?:ed|ing)\b|^fetched\b|^browsed\b|^found\s+\d+\s+(?:results?|sources?|pages?|sites?)\b|^read(?:ing)?\s+\d+\s+(?:results?|sources?|pages?|sites?|links?)\b|^\d+\s+(?:web\s+)?(?:results?|sources?|sites?)\b/i;
  const memoryNote =
    /^(?:updated\s+saved\s+memory|saved\s+memory(?:\s+updated)?|memory\s+updated|saved\s+to\s+memory|updating\s+saved\s+memory|(?:updated\s+)?saved\s+info(?:\s+updated)?)(?:\s*(?:[·•|-]\s*)?(?:manage|learn more|view|edit))?\.?$/i;
  const observeOptions = { childList: true, subtree: true, characterData: true };
  function plainLabel(node) {
    let out = '';
    visitText(node, (leaf) => {
      const p = leaf.parentElement;
      if (p && !p.closest('.sr-only,.visually-hidden,[hidden],[aria-hidden="true"],svg')) out += leaf.data;
    });
    return norm(out);
  }
  function hasFollowingSibling(node, stop) {
    for (let cur = node; cur && cur !== stop; cur = cur.parentElement) {
      for (let sib = cur.nextElementSibling; sib; sib = sib.nextElementSibling)
        if (norm(sib.textContent) || sib.querySelector('img,p,pre,ul,ol')) return true;
    }
    return false;
  }
  function buildExcluded(root, isAnswer) {
    const excluded = new Set();
    if (!root || root.nodeType !== Node.ELEMENT_NODE) return excluded;
    for (const det of root.querySelectorAll('details')) {
      if (det === root) continue;
      const sum = det.querySelector(':scope > summary');
      if (sum && metaToggle.test(plainLabel(sum))) excluded.add(det);
    }
    const doc = root.getRootNode();
    for (const trigger of root.querySelectorAll('button,[role="button"],[aria-expanded],summary')) {
      if (trigger === root || trigger.closest('pre,code')) continue;
      const rawLabel = plainLabel(trigger);
      const aria = norm(trigger.getAttribute('aria-label') || '');
      if (!metaToggle.test(rawLabel) && !metaToggle.test(aria)) continue;
      const ctrl = trigger.getAttribute('aria-controls');
      if (ctrl && typeof doc.getElementById === 'function') {
        for (const cid of ctrl.trim().split(/\s+/)) {
          const target = doc.getElementById(cid);
          if (target && target !== root && root.contains(target)) excluded.add(target);
        }
      }
      let hdr = trigger;
      while (hdr.parentElement && hdr.parentElement !== root && plainLabel(hdr.parentElement) === rawLabel)
        hdr = hdr.parentElement;
      const parent = hdr.parentElement;
      const expanded =
        trigger.getAttribute('aria-expanded') === 'true' ||
        trigger.getAttribute('data-state') === 'open' ||
        hdr.getAttribute('data-state') === 'open' ||
        parent?.getAttribute('data-state') === 'open';
      const collapsed =
        trigger.getAttribute('aria-expanded') === 'false' ||
        trigger.getAttribute('data-state') === 'closed' ||
        hdr.getAttribute('data-state') === 'closed';
      if (expanded && hdr.nextElementSibling && hdr.nextElementSibling !== root)
        excluded.add(hdr.nextElementSibling);
      if (parent && parent !== root && !collapsed) {
        const kids = [...parent.children].filter((c) => norm(c.textContent) || c.querySelector('img,a,p,ul,ol,div'));
        if (
          kids.length <= 2 &&
          kids[0] === hdr &&
          (expanded ||
            parent.matches('[data-state],[class*="border" i],[class*="collapse" i],[class*="accordion" i]') ||
            hasFollowingSibling(parent, root))
        )
          excluded.add(parent);
      }
    }
    if (isAnswer) {
      for (const el of root.querySelectorAll('div,span,p,small,aside')) {
        if (el === root || el.closest('pre,code,blockquote')) continue;
        const t = norm(el.innerText || el.textContent || '');
        if (!t) continue;
        if (memoryNote.test(t)) excluded.add(el);
        else if (!el.matches('p') && !el.closest('.markdown,.markdown-body,p,li,h1,h2,h3,h4,h5,h6') && transient.test(t))
          excluded.add(el);
      }
    }
    return excluded;
  }
  function isExcluded(el, excluded, root) {
    for (let n = el; n && n !== root; n = n.parentElement) {
      if (excluded?.has(n) || n.matches(skipAndMeta)) return true;
    }
    return false;
  }
  const collapsedBox = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'contents') return false;
    if (!el.getClientRects().length) return true;
    return (cs.overflow === 'hidden' || cs.overflowY === 'hidden') && el.getBoundingClientRect().height === 0;
  };
  function extractText(root, isAnswer = true, preExcluded = null) {
    if (!root) return '';
    if (typeof root.value === 'string') return root.value.trim();
    const excluded = preExcluded || buildExcluded(root, isAnswer);
    let out = '',
      sep = '';
    const pushSep = (s) => {
      if (out && s.length > sep.length) sep = s;
    };
    const emit = (str) => {
      if (!str) return;
      if (sep) {
        out = out.replace(/ +$/, '');
        out += sep;
        sep = '';
      }
      out += str;
    };
    const blocks = 'p,div,li,pre,h1,h2,h3,h4,h5,h6,tr,blockquote,section,article,dt,dd,figcaption,hr';
    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        const p = node.parentElement;
        if (!p || !node.isConnected) return;
        const ws = getComputedStyle(p).whiteSpace;
        if (/^pre/.test(ws)) {
          let v = node.data;
          if (ws === 'pre-line') v = v.replace(/[ \t]+/g, ' ');
          if (v) emit(v);
        } else {
          let v = node.data.replace(/\s+/g, ' ');
          if (v === ' ') {
            if (!out || sep || /[ \n]$/.test(out)) return;
            emit(' ');
          } else {
            if (sep || !out || /[ \n]$/.test(out)) v = v.replace(/^ /, '');
            emit(v);
          }
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node !== root) {
        if (node.tagName === 'BR') {
          if (out) sep = sep === '\n\n' ? '\n\n' : '\n';
          return;
        }
        if (excluded.has(node) || node.matches(skipAndMeta)) return;
        if (node.closest('[hidden],[inert],[aria-hidden="true"]') || getComputedStyle(node).visibility === 'hidden')
          return;
        if (collapsedBox(node)) return;
      }
      if (node !== root && node.matches('td,th') && node.previousElementSibling) pushSep(' ');
      const isBlock = node !== root && node.matches(blocks);
      if (isBlock) pushSep('\n\n');
      for (const child of node.childNodes) walk(child);
      if (isBlock) pushSep('\n\n');
    }
    walk(root);
    return out.trim();
  }
  function findComposer(el) {
    if (!el) return null;
    let best = el.closest('form,fieldset,[data-testid="composer"],[data-testid*="chat-input" i]') || el.parentElement;
    for (
      let cur = best?.parentElement || el.parentElement, i = 0;
      cur && i < 6 && !cur.matches('main,[role="main"],body');
      i++, cur = cur.parentElement
    ) {
      if (
        cur.querySelector(
          'nav,aside,[role="navigation"],header,[data-testid="user-message"],[data-testid="assistant-message"],.font-claude-response',
        )
      )
        break;
      best = cur;
    }
    return best;
  }
  const newBatch = () => ({
    items: [],
    queued: 0,
    work: Promise.resolve(),
    lastJob: null,
    done: true,
    domImgSynced: false,
  });
  let imageBatch = newBatch(),
    lastDropSig = '',
    lastDropAt = 0,
    lastClaudeRoute = '';
  const seenFiles = new WeakSet();
  const eventFiles = (dt) => {
    if (dt?.files?.length) return dt.files;
    return dt?.items ? [...dt.items].filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean) : [];
  };
  function syncPendingDom(batch) {
    if (id !== 'claude') return;
    setTimeout(() => {
      if (batch !== imageBatch || !enabled()) return;
      const ed = query(cfg.selectors?.editor || editors).at(-1);
      const count = claudeImages(findComposer(ed)).length;
      if (count > 0) batch.domImgSynced = true;
    }, 350);
  }
  function addImages(files, source) {
    if (id !== 'claude' || !enabled() || !files?.length) return;
    if (lastClaudeRoute && lastClaudeRoute !== routePath()) imageBatch = newBatch();
    lastClaudeRoute = routePath();
    const batch = imageBatch,
      list = [],
      now = Date.now();
    for (const file of Array.from(files)) {
      if (!file?.type?.startsWith('image/') || seenFiles.has(file)) continue;
      const sig = file.name + '|' + file.size + '|' + file.lastModified;
      if (source === 'drop') {
        lastDropSig = sig;
        lastDropAt = now;
      } else if (source === 'change' && sig === lastDropSig && now - lastDropAt < 250) {
        continue;
      }
      seenFiles.add(file);
      list.push(file);
    }
    if (!list.length) return;
    batch.queued += list.length;
    batch.done = false;
    const job = batch.work
      .then(async () => {
        for (const file of list) {
          try {
            const bmp = await createImageBitmap(file);
            try {
              if (bmp.width > 0 && bmp.height > 0) batch.items.push({ width: bmp.width, height: bmp.height });
            } finally {
              bmp.close?.();
            }
          } catch {}
        }
      })
      .then(() => {
        if (batch.lastJob === job) {
          batch.done = true;
          batch.queued = batch.items.length;
          syncPendingDom(batch);
        }
      });
    batch.lastJob = job;
    batch.work = job;
  }
  function attachmentRemoveClick(event) {
    if (id !== 'claude' || !event.isTrusted) return;
    const batch = imageBatch;
    if (!batch.queued && !batch.items.length) return;
    const btn = event.target?.closest?.('button,[role="button"]');
    if (
      !btn ||
      btn.querySelector('img') ||
      btn.closest(
        '[data-testid="user-message"],[data-testid="assistant-message"],.font-claude-response,nav,aside,[role="dialog"],[contenteditable]',
      )
    )
      return;
    const label = norm(
      [btn.getAttribute('aria-label'), btn.getAttribute('title'), btn.getAttribute('data-testid'), btn.textContent]
        .filter(Boolean)
        .join(' '),
    );
    if (/\b(?:send|submit|model|opus|sonnet|haiku|upload|attach|plus|add)\b/i.test(label)) return;
    const card = btn.closest(
      '[data-testid*="thumbnail" i],[data-testid*="attachment" i],[data-testid*="file" i],[data-testid*="upload" i],[data-testid*="preview" i]',
    );
    let box = card;
    if (!box) {
      for (let p = btn.parentElement, i = 0; p && i < 3 && !p.matches('form,fieldset,main,body'); i++, p = p.parentElement) {
        if (p.querySelector('img') && !p.querySelector('[contenteditable]')) {
          box = p;
          break;
        }
      }
    }
    const isRemove = /\b(?:remove|delete|discard|clear|dismiss|close)\b|^[×✕✖x]$/i.test(label);
    if (!box && !isRemove) return;
    if (box && !box.querySelector('img') && batch.domImgSynced) return;
    let idx = -1;
    if (box?.parentElement) {
      const siblings = [...box.parentElement.children].filter((c) =>
        box.querySelector('img') ? !!c.querySelector('img') : c.matches('[data-testid*="thumbnail" i],[data-testid*="attachment" i],[data-testid*="file" i],[data-testid*="upload" i]'),
      );
      idx = siblings.indexOf(box);
    }
    batch.queued = Math.max(0, batch.queued - 1);
    batch.done = false;
    const job = batch.work
      .then(() => {
        if (idx >= 0 && idx < batch.items.length) batch.items.splice(idx, 1);
        else batch.items.pop();
      })
      .then(() => {
        if (batch.lastJob === job) {
          batch.done = true;
          batch.queued = batch.items.length;
        }
      });
    batch.lastJob = job;
    batch.work = job;
  }
  function claudeImages(container) {
    if (!container) return [];
    const seenCards = new Set(),
      out = [];
    for (const img of container.querySelectorAll('img')) {
      if (!visible(img) || img.closest('[role="dialog"],nav,aside,header')) continue;
      const src = img.currentSrc || img.src || '';
      const card = img.closest(
        '[data-testid*="thumbnail" i],[data-testid*="attachment" i],[data-testid*="upload" i],[data-testid*="file" i],[data-testid*="image" i],[data-testid*="preview" i]',
      );
      const isUploadSrc =
        /^(?:blob:|data:image\/(?!svg\+xml))/i.test(src) ||
        /^https?:\/\/[^/]*claude\.ai\/api\//i.test(src) ||
        src.startsWith('/api/');
      if (!card && !isUploadSrc) continue;
      if (/\.svg(?:$|\?)/i.test(src) || /^data:image\/svg\+xml/i.test(src)) continue;
      if (/\b(?:avatar|profile|logo|favicon|emoji)\b/i.test((img.alt || '') + ' ' + (img.className || ''))) continue;
      if (card) {
        if (seenCards.has(card)) continue;
        seenCards.add(card);
      }
      if (img.naturalWidth > 0 && img.naturalHeight > 0)
        out.push({ width: img.naturalWidth, height: img.naturalHeight });
    }
    return out;
  }
  function claudeHighResModel(label) {
    if (!label) return false;
    if (/\bmythos\b/i.test(label)) return true;
    const m = label.match(/\b(\d+)[.-](\d+)\b/);
    if (m) {
      const major = Number(m[1]),
        minor = Number(m[2]);
      return major > 4 || (major === 4 && minor >= 7);
    }
    const single = label.match(/\b(?:claude|opus|sonnet|haiku)\s+(\d+)\b/i);
    return !!single && Number(single[1]) >= 5;
  }
  function isClaudeHighRes(composer) {
    const sel = '[data-testid*="model-selector" i],[data-testid*="model-picker" i],button[aria-label*="model" i]';
    const nodes = [
      ...query(sel, composer || document),
      ...query(sel, document),
      ...(composer ? query('button,[role="button"]', composer) : []),
    ];
    for (const node of nodes) {
      const label = norm((node.innerText || '') + ' ' + (node.getAttribute('aria-label') || ''));
      if (!/\b(?:claude|opus|sonnet|haiku|mythos)\b/i.test(label)) continue;
      return claudeHighResModel(label);
    }
    return false;
  }
  const liveText = (n, excluded = null, root = null) => {
    const p = n?.parentElement;
    return (
      p &&
      !p.closest(skipAndMeta) &&
      (!excluded || !isExcluded(p, excluded, root)) &&
      n.isConnected &&
      (visible(p) || (getComputedStyle(p).display === 'contents' && visible(p.parentElement)))
    );
  };
  function visitText(node, callback) {
    if (node.nodeType === Node.TEXT_NODE) {
      callback(node);
      return;
    }
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let leaf;
    while ((leaf = walk.nextNode())) callback(leaf);
  }
  function observeRoots(t, root, created = false) {
    for (const element of [root, ...root.querySelectorAll('*')]) {
      const shadow = element.shadowRoot;
      if (!shadow || t.roots.has(shadow)) continue;
      t.roots.add(shadow);
      observer.observe(shadow, observeOptions);
      if (created) visitText(shadow, (n) => rememberText(t, n));
      observeRoots(t, shadow, created);
    }
  }
  function watch(t) {
    observer.observe(document.documentElement, observeOptions);
    if (id !== 'chatgpt' || cfg.selectors?.answer) return;
    t.fresh = new WeakSet();
    t.candidates = new Set();
    t.roots = new Set();
    t.needle = norm(t.input);
    observeRoots(t, document.body);
  }
  function rememberText(t, n) {
    if (!n.data?.trim()) return;
    t.fresh.add(n);
    if (!t.echo?.isConnected && t.candidates.size < 3000) t.candidates.add(n);
  }
  function observeChanges(t, records) {
    if (!t?.fresh) return;
    for (const item of records) {
      if (item.type === 'characterData') {
        rememberText(t, item.target);
        continue;
      }
      for (const node of item.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) observeRoots(t, node, true);
        visitText(node, (n) => rememberText(t, n));
      }
    }
  }
  function findEcho(t) {
    if (!t?.fresh) return null;
    if (t.echo?.isConnected) return t.echo;
    let echo;
    for (const leaf of t.candidates) {
      if (!leaf.isConnected || !leaf.parentElement) continue;
      const first = norm(leaf.data);
      if (!first || (!t.needle.includes(first) && !first.includes(t.needle))) continue;
      if (!liveText(leaf)) continue;
      let n = leaf.parentElement;
      for (let i = 0; n && i < 7 && n !== document.body; i++, n = n.parentElement) {
        if (n.matches(skip) || n.closest('[data-message-author-role=assistant],[data-turn=assistant]')) break;
        const content = norm(n.innerText || n.textContent || '').replace(/^(?:You(?: said)?|Me)\s*:\s*/i, '');
        if (content === t.needle) {
          echo = n;
          break;
        }
        if (content.length > t.needle.length + 80) break;
      }
      if (echo) break;
    }
    t.candidates.clear();
    if (echo) t.echo = echo;
    return echo;
  }
  function followingText(t, anchor) {
    if (!t.fresh || !anchor?.isConnected) return null;
    // Climb only as far as the enclosing conversation. A toolbar, composer,
    // banner, hidden node or a previous answer cannot supply fallback text.
    for (let node = anchor, depth = 0; node && depth < 10; node = node.parentElement, depth++) {
      const parent = node.parentNode;
      if (!parent || node === document.body || node.matches('main,[role=main],[role=log]')) break;
      let result = '',
        prevBlock = null,
        last = null,
        examined = 0;
      for (let next = node.nextSibling; next && examined < 30; next = next.nextSibling) {
        if (next.nodeType === Node.ELEMENT_NODE) {
          if (
            next.matches(
              '[data-turn=user],[data-message-author-role=user],[data-testid=user-message],textarea,[contenteditable=true]',
            )
          )
            break;
          if (
            next.matches(skip) ||
            (next.matches('form') && next.querySelector('textarea,[contenteditable=true]'))
          )
            continue;
        }
        examined++;
        let local = '',
          block = prevBlock;
        const excluded = next.nodeType === Node.ELEMENT_NODE ? buildExcluded(next, true) : null;
        const scope = next.nodeType === Node.ELEMENT_NODE ? next : null;
        visitText(next, (n) => {
          if (!t.fresh.has(n) || !liveText(n, excluded, scope)) return;
          const value = n.data;
          if (transient.test(norm(value)) || memoryNote.test(norm(value)) || !value.trim()) return;
          const b = n.parentElement.closest('p,div,li,pre,h1,h2,h3,h4,td,blockquote,section,article');
          if (block && b !== block) local += '\n\n';
          local += value;
          block = b;
        });
        if (!local.trim() || transient.test(norm(local))) continue;
        if (result && !local.startsWith('\n')) result += '\n\n';
        result += local;
        prevBlock = block;
        last = next.nodeType === Node.ELEMENT_NODE ? next : next.parentElement;
      }
      if (result.trim()) return { node: last, body: result.trim() };
      if (parent.nodeType === Node.DOCUMENT_FRAGMENT_NODE) break;
    }
    return null;
  }
  // When a chat has additional panels, the last Markdown element may be a card
  // or an empty placeholder. Prefer a response paired to the exact sent prompt.
  function chatPair(t, echo) {
    if (id !== 'chatgpt' || cfg.selectors?.answer) return null;
    const roots = [document];
    for (const root of t.roots || []) {
      if (!root.host.isConnected) {
        t.roots.delete(root);
        continue;
      }
      if (!root.host.closest(contentBoundary) && visible(root.host)) roots.push(root);
    }
    const threadBox = (el) => el.closest('aside,[role=complementary]');
    let q;
    for (const root of roots) {
      const last = query(chatQuestions, root).findLast((n) => !n.closest(contentBoundary));
      if (!last || questionText(last) !== t.needle) continue;
      if (!t.resumed && last !== t.boundary) {
        let fresh = false;
        visitText(last, (leaf) => {
          if (t.fresh?.has(leaf)) fresh = true;
        });
        if (!fresh) continue;
      }
      q = last;
      break;
    }
    const anchor = q || echo;
    if (!anchor?.isConnected) return null;
    if (q) t.boundary = q;
    // Do not follow a different user turn inserted later in the same thread.
    const latest = query(chatQuestions, anchor.getRootNode()).findLast(
      (n) => !n.closest(contentBoundary) && threadBox(n) === threadBox(anchor),
    );
    if (latest && after(latest, anchor) && questionText(latest) !== t.needle) return null;
    const box = threadBox(anchor);
    const eligible = (node) => {
      if (node.closest(contentBoundary) || node.closest(chatQuestions)) return false;
      // Cross a sidebar boundary only when the prompt itself is there.
      const panel = threadBox(node) || (node.getRootNode().host && threadBox(node.getRootNode().host));
      if ((panel || null) !== box || !after(node, anchor)) return false;
      const wrapper = node.closest('[data-testid^="conversation-turn-"],article,section[data-turn-id]');
      if (wrapper && wrapper.querySelector(chatQuestions) && !node.matches(chatReplies)) return false;
      if (node.matches(chatReplies)) return true;
      const heading = node.querySelector('h5.sr-only,h6.sr-only,[data-testid=turn-author],.sr-only');
      return (
        /^(?:ChatGPT|Assistant)(?: said)?\s*:?$/i.test(norm(heading?.textContent || '')) ||
        !!node.querySelector(
          '[data-testid="copy-turn-action-button"],[data-testid="good-response-turn-action-button"],[data-testid="bad-response-turn-action-button"]',
        )
      );
    };
    for (const root of roots) {
      const nodes = query(
        chatReplies + ',[data-testid^="conversation-turn-"],article[data-turn-id],section[data-turn-id]',
        root,
      );
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (!eligible(n)) continue;
        const value = answerText(n);
        if (!value || transient.test(norm(value))) continue;
        if (!t.resumed) {
          let fresh = false;
          visitText(n, (leaf) => {
            if (t.fresh?.has(leaf)) fresh = true;
          });
          if (!fresh && n !== t.current) continue;
        }
        return { node: n, body: value, anchor };
      }
    }
    return null;
  }
  // User-initiated recovery only. Keep prompts and answers in memory, on this
  // tab and in the review dialog. Never save a count inferred from a prompt.
  function visiblePairs() {
    if (id !== 'chatgpt' || !cfg.allowed || !stillHere()) return [];
    const pairs = [];
    const roles =
      chatQuestions +
      ',' +
      chatReplies +
      ',article[data-turn-id],section[data-turn-id],[data-testid^="conversation-turn-"]';
    const roots = [document];
    let remaining = 1800000;
    for (const root of roots) {
      if (roots.length < 32) {
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot && visible(el) && !el.closest(contentBoundary)) roots.push(el.shadowRoot);
          if (roots.length >= 32) break;
        }
      }
      const nodes = query(roles, root).filter((el) => !el.closest(contentBoundary));
      const kinds = new Map();
      for (const el of nodes) {
        let who = el.matches(chatQuestions) ? 'user' : el.matches(chatReplies) ? 'assistant' : null;
        if (!who) {
          // Trust explicit children first. Never treat a large thread wrapper as one message.
          if (el.querySelector(chatQuestions + ',' + chatReplies)) continue;
          const label = norm(
            el.querySelector('h5.sr-only,h6.sr-only,[data-testid=turn-author],.sr-only')?.textContent || '',
          );
          if (/^(?:You|Me)(?: said)?\s*:?$/i.test(label)) who = 'user';
          else if (
            /^(?:ChatGPT|Assistant)(?: said)?\s*:?$/i.test(label) ||
            el.querySelector(
              '[data-testid=good-response-turn-action-button],[data-testid=bad-response-turn-action-button]',
            )
          )
            who = 'assistant';
        }
        if (who) kinds.set(el, who);
      }
      if (![...kinds.values()].includes('user')) {
        const headings = headingMessages(root);
        if (headings.size) {
          kinds.clear();
          for (const [item, role] of headings) kinds.set(item, role);
        }
      }
      const entries = [...kinds.keys()]
        .filter((el) => {
          for (let parent = el.parentElement; parent; parent = parent.parentElement)
            if (kinds.has(parent)) return false;
          return true;
        })
        .slice(-110);
      const found = [];
      let current;
      for (const el of entries) {
        const box = el.closest('aside,[role=complementary],main,[role=main]');
        if (kinds.get(el) === 'user') {
          const prompt = questionText(el);
          current = { prompt, reply: '', box };
          found.push(current);
        } else if (current?.prompt && current.box === box) {
          const value = answerText(el);
          if (value && !transient.test(norm(value))) current.reply = value;
        }
      }
      if (
        found.length &&
        root.querySelector('[data-testid="stop-button"],button[aria-label="Stop generating"]')
      )
        found.pop();
      for (const { prompt, reply } of found.reverse()) {
        if (!prompt || !reply || prompt.length + reply.length > remaining) continue;
        pairs.push({ prompt, reply });
        remaining -= prompt.length + reply.length;
        if (pairs.length >= 24) return pairs;
      }
    }
    return pairs;
  }
  let lastMethod = 'None',
    lastUid = '',
    lastPhase = 'Listening',
    lastChars = 0;
  function metrics(diagnose = false) {
    const answers = messages(true),
      questions = messages(false);
    const last = answers.at(-1);
    const preview = diagnose && id === 'chatgpt' && cfg.allowed && after(last, questions.at(-1))
      ? answerText(last) : '';
    return {
      version: '1.1.3',
      visibleChars: preview.length,
      watching: !!turn,
      matched: !!(turn?.boundary?.isConnected || turn?.echo?.isConnected || turn?.matched),
      custom: !!cfg.selectors?.answer,
      ready: enabled(),
      lastError,
      lastSave,
      replySeen,
      answered: answers.length,
      questions: questions.length,
      phase: lastPhase,
      method: lastMethod,
      chars: lastChars,
      uid: lastUid,
    };
  }
  const routePath = () =>
    location.pathname.replace(/\/+$/, '') +
    (location.hash.startsWith('#/') ? location.hash.split('?')[0] : '');
  function stillHere() {
    return L.identify(location.href)?.id === id;
  }
  async function ask(data) {
    try {
      if (!chrome.runtime.id) return null;
      if (data.type === 'turn') {
        // A failed page lookup must never prevent normal site tracking.
        try {
          data.page = await L.pageId(location.href);
        } catch {}
      }
      const reply = await chrome.runtime.sendMessage(data);
      if (reply?.ok) return reply.value;
      lastError = reply?.error || 'Refresh this tab to reconnect.';
    } catch {
      lastError = 'Refresh this tab to reconnect.';
    }
    return null;
  }
  function stop(reason) {
    if (
      id === 'claude' &&
      turn &&
      !turn.confirmed &&
      !turn.sent &&
      turn.imageBatch &&
      !imageBatch.queued &&
      !imageBatch.items.length &&
      (turn.imageBatch.queued || turn.imageBatch.items.length)
    )
      imageBatch = turn.imageBatch;
    if (reason && turn && !turn.output) lastPhase = reason;
    clearTimeout(scanTimer);
    scanTimer = 0;
    turn = null;
    observer.disconnect();
  }
  function schedule(delay = 340) {
    if (!turn || scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = 0;
      scan();
    }, delay);
  }
  function scan(flush = false) {
    const t = turn;
    if (!t || !enabled() || !stillHere()) {
      stop();
      return;
    }
    observeChanges(t, observer.takeRecords());
    const echo = findEcho(t);
    const paired = chatPair(t, echo);
    const now = Date.now(),
      elapsed = now - t.start;
    if (routePath() !== t.path) {
      // A different conversation can become active before the previous DOM
      // disappears. Keep the previous receipt on the original page.
      if (
        /\/(?:c|chat|chats|app|conversation|threads?|search)\/(?!new(?:\/|$))[^/]+/.test(t.path) ||
        t.path.includes('#/')
      ) {
        stop('Switched chats');
        return;
      }
      // New chats often acquire a conversation URL right after the first send.
      const lastQuestion = messages(false).at(-1);
      const samePrompt = paired || echo || (lastQuestion && questionText(lastQuestion) === norm(t.input));
      // Wait for the matching prompt when an empty chat is assigned its first URL.
      // Never transfer a saved prompt to a different transcript on URL alone.
      if (id === 'chatgpt' && !samePrompt && !t.routeChanged && elapsed <= 45000 && !flush) {
        schedule(350);
        return;
      }
      if (
        t.routeChanged ||
        (t.output && !samePrompt) ||
        (t.before && !samePrompt) ||
        elapsed > 45000 ||
        (id === 'chatgpt' && !samePrompt)
      ) {
        stop('Switched chats');
        return;
      }
      t.routeChanged = true;
      t.path = routePath();
      t.sent = false; // Move the receipt when the first message creates the chat URL.
    }
    const answers = messages(true);
    let end = answers.at(-1),
      response = answerText(end),
      method = 'Message labels';
    const lastUser = id === 'chatgpt' ? messages(false).at(-1) : null;
    const anchored =
      lastUser && (lastUser !== t.prevQuestion || t.resumed) && questionText(lastUser) === norm(t.input);
    if (anchored || paired || echo) t.matched = true;
    if (t.resumed && !paired && (!anchored || !after(end, lastUser) || transient.test(norm(response)))) {
      if (elapsed > 600000 || (lastUser && !anchored && !t.boundary?.isConnected)) stop('No matching reply');
      else schedule(750);
      return;
    }
    let changed =
      !!response &&
      (answers.length > t.before ||
        (end !== t.previous && response !== t.previousText) ||
        (end === t.current && !!t.current));
    if (changed && !t.current && answers.length <= t.before && response === t.previousText) changed = false;
    if (id === 'chatgpt' && anchored) {
      // React may reuse the answer slot, even for two identical replies.
      changed = !!response && after(end, lastUser);
    }
    if (paired) {
      changed = true;
      end = paired.node;
      response = paired.body;
      method = 'Matched ChatGPT reply';
    } else if (id === 'chatgpt' && !cfg.selectors?.answer && !t.resumed) {
      const boundary = anchored ? lastUser : echo || t.boundary;
      const weak =
        end && !authors.has(end) && !end.matches(responseBody) &&
        !end.matches(
          '[data-message-author-role="assistant"],[data-turn="assistant"],[data-role="assistant"],[data-testid="assistant-message"]',
        );
      if (
        !response ||
        transient.test(norm(response)) ||
        (weak && norm(response) === norm(t.input)) ||
        (boundary && !after(end, boundary))
      )
        changed = false;
      const alternative = boundary && (!changed || weak) ? followingText(t, boundary) : null;
      if (alternative && (!changed || alternative.body.length > response.length)) {
        response = alternative.body;
        end = alternative.node;
        changed = true;
        method = 'New text after prompt';
      }
    }
    if (!t.confirmed) {
      const q = messages(false),
        last = q.at(-1);
      const echoed =
        last &&
        (q.length > t.questions || last !== t.prevQuestion) &&
        (!t.input || norm(questionText(last)).includes(norm(t.input).slice(0, 160)));
      const cleared = t.input
        ? t.el.isConnected
          ? !extractText(t.el, false)
          : !!query(cfg.selectors?.editor || editors).find((e) => !extractText(e, false))
        : t.composer?.isConnected
          ? !claudeImages(t.composer).length
          : true;
      if (
        paired ||
        echo ||
        anchored ||
        echoed ||
        (cleared && (elapsed >= 100 || flush)) ||
        (changed && !t.el.isConnected)
      ) {
        t.confirmed = true;
      } else if (elapsed > 10000 || flush) {
        stop();
        return;
      } else {
        schedule(200);
        return;
      }
    }
    if (id === 'claude' && !t.sent) {
      if (t.imageBatch && !t.imageBatch.done && !flush) {
        if (!t.waitingBatch) {
          t.waitingBatch = true;
          t.imageBatch.work.then(() => {
            if (turn === t) {
              clearTimeout(scanTimer);
              scanTimer = 0;
              schedule(0);
            }
          });
        }
        schedule(50);
        return;
      }
      const batch = t.imageBatch;
      const domNow = t.domImages || [];
      let list = batch?.items?.slice() || [];
      if (list.length) {
        if (batch.domImgSynced && domNow.length < list.length) list = domNow.length ? list.slice(-domNow.length) : [];
        else if (domNow.length > list.length) list = [...list, ...domNow.slice(list.length)];
      } else if (domNow.length) {
        list = domNow;
      } else {
        const lastQ = messages(false).at(-1);
        if (lastQ && lastQ !== t.prevQuestion) {
          const turnBox =
            lastQ.parentElement &&
            !lastQ.parentElement.querySelector('[data-testid="assistant-message"],.font-claude-response') &&
            lastQ.parentElement.querySelectorAll('[data-testid="user-message"]').length === 1
              ? lastQ.parentElement
              : lastQ;
          const foundImgs = claudeImages(turnBox);
          if (foundImgs.length) list = foundImgs;
        }
      }
      t.images = list;
      if (!t.input && !t.images.length) {
        stop();
        return;
      }
      if (t.images.length && t.highRes === undefined) t.highRes = isClaudeHighRes(t.composer);
    }
    if (
      changed &&
      !paired &&
      !anchored &&
      !echo &&
      t.current &&
      t.current !== end &&
      answers.length > t.lastLength &&
      now - t.last > 7000
    ) {
      stop();
      return;
    }
    if (
      id === 'chatgpt' &&
      t.matched &&
      lastUser &&
      lastUser !== t.prevQuestion &&
      !anchored &&
      !paired &&
      t.boundary?.isConnected &&
      after(lastUser, t.boundary)
    ) {
      stop('Another prompt appeared');
      return;
    }
    if (changed) {
      t.current = end;
      t.method = method;
      t.lastLength = answers.length;
    }
    const value = changed ? response : t.output;
    if (!t.sent || value !== t.output) {
      t.output = value;
      t.sent = true;
      t.last = now;
      lastMethod = t.method || 'None';
      lastPhase = value ? 'Saving reply' : 'Waiting for reply';
      lastChars = value.length;
      lastUid = t.uid;
      const payload = {
        type: 'turn',
        revision: (t.revision = (t.revision || 0) + 1),
        uid: t.uid,
        input: t.accepted ? '' : t.input,
        output: t.output,
        epoch: t.epoch,
      };
      if (!t.accepted && t.images?.length) {
        payload.images = t.images;
        payload.highRes = !!t.highRes;
      }
      t.saving = ask(payload).then((result) => {
        if (payload.revision !== t.revision || result?.stale || lastUid !== t.uid) return;
        if (result?.saved) {
          if (result.repaired) {
            if (turn === t) stop();
            replySeen = true;
            return;
          }
          if (lastUid === t.uid) lastPhase = payload.output ? 'Reply saved' : 'Waiting for reply';
          t.accepted = true;
          lastSave = Date.now();
          lastError = '';
          replySeen = !!payload.output;
        } else if (turn === t && t.retries++ < 2 && !lastError.includes('million')) {
          t.sent = false;
          schedule(800);
        }
      });
    }
    if (elapsed > 30 * 60000 || now - t.last > (t.output ? (id === 'chatgpt' ? 120000 : 30000) : 600000)) {
      stop('Reply wait expired');
      return;
    }
    schedule(1700);
  }
  const observer = new MutationObserver((records) => {
    if (!turn) return;
    observeChanges(turn, records);
    if (scanTimer && Date.now() - turn.checked >= 450) {
      clearTimeout(scanTimer);
      scanTimer = 0;
    }
    if (!scanTimer) {
      turn.checked = Date.now();
      schedule(300);
    }
  });
  let resumeCounter = 0;
  async function resume(pending) {
    const token = ++resumeCounter;
    if (!pending || turn || !enabled()) return;
    let lastChecked = '';
    const originalPath = location.pathname;
    async function findPrompt() {
      if (
        token !== resumeCounter ||
        turn ||
        !enabled() ||
        originalPath !== location.pathname ||
        Date.now() - pending.at > 600000
      )
        return;
      const q = query(chatQuestions).findLast((n) => !n.closest(contentBoundary)) || messages(false).at(-1),
        input = questionText(q);
      if (input && input !== lastChecked) {
        lastChecked = input;
        const raw = new TextEncoder().encode(pending.uid + '|' + input);
        const match = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw))).join('.');
        if (token !== resumeCounter || turn || !enabled()) return;
        if (match === pending.match && q.isConnected) {
          turn = {
            uid: pending.uid,
            revision: pending.revision || 0,
            input,
            epoch: cfg.epoch,
            output: '',
            sent: true,
            accepted: true,
            confirmed: true,
            resumed: true,
            retries: 0,
            path: routePath(),
            start: pending.at,
            checked: Date.now(),
            last: Date.now(),
            before: 0,
            questions: 0,
          };
          lastUid = pending.uid;
          lastPhase = 'Waiting for reply';
          lastSave = pending.at;
          replySeen = false;
          watch(turn);
          scan();
          return;
        }
      }
      if (Date.now() - pending.at < 600000) setTimeout(() => findPrompt().catch(() => {}), 750);
    }
    await findPrompt();
  }
  function arm(el) {
    if (!enabled() || !el || !stillHere()) return;
    const input = extractText(el, false);
    const composer = id === 'claude' ? findComposer(el) : null;
    const domImages = id === 'claude' ? claudeImages(composer) : [];
    const batch = id === 'claude' ? imageBatch : null;
    const hasPending = !!(batch && (batch.queued > 0 || batch.items.length > 0));
    if (!input && !domImages.length && !hasPending) return;
    resumeCounter++;
    if (turn && Date.now() - turn.start < 600 && turn.input === input) return;
    if (turn) {
      scan(true);
      stop();
    }
    if (id === 'claude') imageBatch = newBatch();
    const highRes = id === 'claude' && (domImages.length || hasPending) ? isClaudeHighRes(composer) : false;
    const a = messages(true),
      q = messages(false);
    const now = Date.now();
    turn = {
      uid: crypto.randomUUID(),
      input,
      images: [],
      domImages,
      imageBatch: batch,
      highRes,
      composer,
      el,
      epoch: cfg.epoch,
      output: '',
      sent: false,
      retries: 0,
      path: routePath(),
      start: now,
      checked: now,
      last: now,
      before: a.length,
      previous: a.at(-1),
      previousText: answerText(a.at(-1)),
      questions: q.length,
      prevQuestion: q.at(-1),
    };
    lastMethod = 'None';
    lastChars = 0;
    lastUid = turn.uid;
    lastPhase = 'Checking send';
    watch(turn);
    scanTimer = 0;
    schedule(140);
  }
  function sendButton(event) {
    if (!event.isTrusted || !enabled()) return;
    const custom = cfg.selectors?.send;
    const button = event.target?.closest?.(
      custom || 'button,[role="button"],input[type="submit"],[data-testid="send-button"]',
    );
    if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return;
    const name =
      ['aria-label', 'data-testid', 'title', 'id', 'name', 'mattooltip']
        .map((k) => button.getAttribute(k))
        .join(' ') +
      ' ' +
      (button.innerText || '').slice(0, 45);
    if (
      !custom &&
      !(
        /\b(send|submit|ask|run|publish|arrow.up|sendmessage)\b|发送|送信|보내기|भेजें|envoyer|enviar|senden|invia|отправить/i.test(
          name,
        ) ||
        (button.type === 'submit' && button.form)
      )
    )
      return;
    arm(findEditor(null, button.form || button.closest('fieldset,[data-testid="composer"],[data-testid*="chat-input" i]')));
  }
  document.addEventListener(
    'keydown',
    (e) => {
      if (
        !e.isTrusted ||
        !enabled() ||
        e.key !== 'Enter' ||
        e.shiftKey ||
        e.isComposing ||
        e.repeat ||
        e.altKey
      )
        return;
      if (!e.target?.matches?.(cfg.selectors?.editor || editors) && !e.target?.isContentEditable) return;
      arm(findEditor(e.target));
    },
    true,
  );
  document.addEventListener(
    'input',
    (e) => {
      if (
        turn &&
        !turn.confirmed &&
        e.isTrusted &&
        e.target === turn.el &&
        /^(delete|insertText|insertFromPaste)/.test(e.inputType || '')
      )
        stop();
    },
    true,
  );
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button === 0) sendButton(e);
    },
    true,
  );
  document.addEventListener('change', (e) => addImages(e.target?.files, 'change'), true);
  document.addEventListener('paste', (e) => addImages(eventFiles(e.clipboardData), 'paste'), true);
  document.addEventListener('drop', (e) => addImages(eventFiles(e.dataTransfer), 'drop'), true);
  document.addEventListener('click', attachmentRemoveClick, true);
  document.addEventListener('click', sendButton, true);
  document.addEventListener(
    'submit',
    (e) => {
      if (enabled() && e.isTrusted) arm(findEditor(null, e.target));
    },
    true,
  );
  window.addEventListener('pagehide', () => {
    if (turn) scan(true);
    stop();
    clearTimeout(panelTimer);
  });
  window.addEventListener('popstate', () => {
    // A history event can also mean a changed query or the first chat address.
    // Let scan check the route and prompt before discarding the pending send.
    if (turn && id === 'chatgpt') {
      clearTimeout(scanTimer);
      scanTimer = 0;
      schedule(80);
    } else stop('Switched chats');
    if (id === 'claude' && lastClaudeRoute && lastClaudeRoute !== routePath()) imageBatch = newBatch();
    lastClaudeRoute = routePath();
    checkPanel();
  });
  document.addEventListener(
    'click',
    (e) => {
      if (!turn || !e.isTrusted || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const link = e.target?.closest?.('a[href]');
      if (
        link &&
        link.target !== '_blank' &&
        link.pathname !== location.pathname &&
        (id !== 'chatgpt' || (link.origin === location.origin && /\/(?:c|g|project)\//.test(link.pathname)))
      )
        stop('Switched chats');
    },
    true,
  );
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && turn) scan(true);
    if (!document.hidden && !enabled()) reconnect();
    checkPanel();
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) reconnect();
  });
  function checkPanel() {
    clearTimeout(panelTimer);
    if (!enabled() || document.hidden || !stillHere()) return;
    const values = globalThis.LimitReader.read(id);
    const stamp = JSON.stringify(values);
    if (values.length && stamp !== lastPanel) ask({ type: 'limits', values, epoch: cfg.epoch });
    lastPanel = stamp;
    panelTimer = setTimeout(checkPanel, 2200);
  }
  function configure(next) {
    if (!next) return;
    if (next.epoch !== cfg.epoch || !next.allowed) {
      stop();
      imageBatch = newBatch();
      lastUid = '';
      lastSave = 0;
      replySeen = false;
      lastPhase = 'Listening';
      lastMethod = 'None';
      lastChars = 0;
    }
    cfg = next;
    resume(next.pending).catch(() => {});
    checkPanel();
  }
  // A worker can be unavailable during initial injection. Retry without assuming
  // tracking is allowed and never reuse a response from an older session.
  let connection = 0, retryTimer;
  async function reconnect(attempt = 0) {
    clearTimeout(retryTimer);
    const request = ++connection;
    const next = await ask({ type: 'config' });
    if (request !== connection || !chrome.runtime.id) return;
    if (next) {
      lastError = '';
      configure(next);
    } else {
      lastError = 'Could not connect to the tracker.';
      if (attempt < 4) retryTimer = setTimeout(() => reconnect(attempt + 1), 400 * 2 ** attempt);
    }
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.ledger) return;
    const a = changes.ledger.newValue,
      b = changes.ledger.oldValue;
    if (a?.epoch !== b?.epoch || !!a?.custom?.[id] !== !!b?.custom?.[id] || a?.paused !== cfg.paused)
      reconnect();
  });
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (msg?.type === 'diagnose' || msg?.type === 'ping') {
      if (msg.type === 'ping') checkPanel();
      (async () => {
        if (!enabled()) await reconnect();
        // A pending send can survive a same-tab refresh. Reconnect on demand
        // only if the session fingerprint, current page and prompt match.
        if (!turn && id === 'chatgpt' && enabled() && !replySeen) {
          const next = await ask({ type: 'config' });
          if (next?.epoch === cfg.epoch && next.pending && !turn) await resume(next.pending);
        }
        if (turn?.confirmed) scan();
        if (turn?.saving) await turn.saving;
        reply(metrics(msg.type === 'diagnose'));
      })().catch(() => reply(metrics()));
      return true;
    }
    if (msg?.type === 'findReplies' && id === 'chatgpt') {
      const url = location.href;
      L.pageId(url)
        .then((page) => reply({ page, pairs: location.href === url ? visiblePairs() : [] }))
        .catch(() => reply(null));
      return true;
    }
    if (msg?.type === 'previewReply') {
      const selection = window.getSelection()?.toString().trim();
      const last = messages(true).at(-1),
        q = messages(false).at(-1);
      const candidate = turn?.output || (last && q && after(last, q) ? answerText(last) : '');
      reply({ text: selection || candidate || '', selected: !!selection });
      return;
    }
  });
  reconnect();
})();
