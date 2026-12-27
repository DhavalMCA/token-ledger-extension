/* Read explicit amounts in visible usage settings or dedicated balance labels only. */
(() => {
  if (globalThis.LimitReader) return;
  const heading =
    /\b(current session|session limit|(?:5|five)[ -]?hour(?:ly)?(?: (?:usage|limit))?|weekly(?: limits?)?|daily(?: limits?)?|monthly(?: limits?)?)\b/i;
  const forward =
    /\b(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(%|tokens?|messages?|credits?)\s*(?:of (?:your |the )?(?:\w+ ){0,3})?(left|remaining|used|consumed|available)\b/i;
  const reversed =
    /\b(remaining|available|left|used|consumed)\s*[:–-]?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(%|tokens?\b|messages?\b|credits?\b)/i;
  const named =
    /\b(tokens?|messages?|credits?)\s+(left|remaining|available)\s*:?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(?![\d.,%kmb])/i;
  function parse(text) {
    const lines = text
      .replace(/[ \t]+/g, ' ')
      .split(/[\n\r]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    let name = 'Plan',
      age = 0;
    const out = [];
    for (let n = 0; n < lines.length; n++) {
      const line = lines[n],
        header = line.match(heading)?.[1]?.toLowerCase();
      if (header) {
        name = header.startsWith('week')
          ? 'Weekly'
          : header.startsWith('daily')
            ? 'Daily'
            : header.startsWith('month')
              ? 'Monthly'
              : 'Session';
        age = 0;
      }
      if (++age > 8) name = 'Plan';
      if (
        line.length > 240 ||
        /\b(storage|discount|off|context window|refund|image generation|voice)\b/i.test(line)
      )
        continue;
      let s = line;
      // Some panels put the number, unit and direction in separate elements.
      for (let j = 1; j <= 2; j++) {
        const next = lines[n + j];
        if (!next || next.length > 65 || heading.test(next)) break;
        if (
          /(?:\d|%|tokens?|messages?|credits?|left|remaining|used|available|consumed)\s*:?$/i.test(s) &&
          /^(?:%|tokens?\b|messages?\b|credits?\b|left\b|remaining\b|used\b|available\b|consumed\b|\d)/i.test(
            next,
          )
        )
          s += ' ' + next;
        else break;
      }
      const a = s.match(forward),
        b = s.match(reversed),
        c = s.match(named);
      const m = [a, b, c].filter((x) => x && x.index < line.length).sort((x, y) => x.index - y.index)[0];
      if (!m) continue;
      const [number, u, kind] =
        m === a ? [a[1], a[2], a[3]] : m === b ? [b[2], b[3], b[1]] : [c[3], c[1], c[2]];
      const unit = u === '%' ? '%' : u.toLowerCase().replace(/s?$/, 's');
      const value = Number(number.replaceAll(',', ''));
      const used = /used|consumed/i.test(kind);
      if (!Number.isFinite(value) || (unit === '%' && value > 100) || (used && unit !== '%')) continue;
      const left = used ? Math.round((100 - value) * 100) / 100 : value;
      if (!out.some((x) => x.name === name && x.unit === unit)) out.push({ name, unit, left });
    }
    return out;
  }
  function read(id) {
    const path = (location.pathname + location.hash).toLowerCase();
    const onUsage = /(?:^|[\/#?=&-])(?:usage|usage-limits)(?:[/?&#-]|$)/.test(path);
    const dedicated =
      '[data-testid="usage-panel"],[data-testid="usage-limits"],[data-testid="token-balance"],[data-testid="tokens-remaining"],[aria-label="Usage limits"]';
    const candidates = [
      ...document.querySelectorAll('[role="dialog"],dialog[open],[role="tabpanel"],' + dedicated),
    ];
    if (onUsage) candidates.push(document.querySelector('main') || document.body);
    const exclude =
      '[data-message-author-role],user-query,model-response,[data-testid="user-message"],[data-testid="assistant-message"],[data-role="assistant"],[data-role="user"],.markdown,.prose,.assistant-message,.bot-message,[contenteditable="true"]';
    for (const el of candidates) {
      if (
        !el?.getClientRects().length ||
        el.closest(exclude) ||
        el.querySelector(exclude) ||
        getComputedStyle(el).visibility === 'hidden'
      )
        continue;
      const txt = el.innerText || '';
      if (
        txt.length > 18000 ||
        (!el.matches(dedicated) &&
          !onUsage &&
          !/(?:^|\n)\s*(?:plan |your |account )?usage(?: limits?| overview| dashboard)?\s*(?:\n|$)/i.test(
            txt,
          ))
      )
        continue;
      let found = parse(txt);
      if (!['chatgpt', 'claude', 'gemini'].includes(id)) found = found.filter((x) => x.unit !== '%');
      if (found.length) return found;
    }
    return [];
  }
  globalThis.LimitReader = { parse, read };
})();
