'use strict';
let tab, site, statusInfo;
function missingReplies(id) {
  return Object.entries(state.receipts)
    .filter(
      ([, r]) => r.tool === id && r.output === 0 && !r.manual && !r.repaired && state.days[r.date]?.[id],
    )
    .sort(([, a], [, b]) => b.at - a.at);
}
function recentOutputs(id) {
  return Object.entries(state.receipts)
    .filter(([, r]) => r.tool === id && r.output > 0 && !r.manual && state.days[r.date]?.[id])
    .sort(([, a], [, b]) => b.at - a.at);
}
async function checkTab() {
  const { d, body, submit, foot } = dialog('Check this tab', async () => {}, 'Done');
  foot.firstElementChild.remove();
  const intro = make('p', 'hint', 'Checking the active chat…');
  body.append(intro);
  d.showModal();
  const row = (title, value) => {
    const item = make('div', 'line diagnostic');
    item.append(make('span', '', title), make('b', '', String(value)));
    body.append(item);
  };
  try {
    const data = await chrome.tabs.sendMessage(tab.id, { type: 'diagnose' }, { frameId: 0 });
    if (!data?.version) throw Error('stale script');
    const latest = await api('get');
    const rec = latest.receipts[data.uid];
    intro.textContent = 'No message text, account details or URLs are shown here.';
    row('Version', data.version);
    row('Tracking', data.ready ? 'On' : 'Off');
    row('Latest send', rec?.repaired ? 'Updated by you' : data.phase);
    row('Detected message labels', data.questions + ' prompts · ' + data.answered + ' replies');
    if (site.id === 'chatgpt' && data.watching !== undefined) {
      row('Reply tracker', data.watching ? (data.matched ? 'Prompt matched' : 'Watching this tab') : 'Idle');
      if (data.custom) row('Reply selector', 'Custom');
    }
    row('Reply source', data.method);
    if (data.visibleChars) row('Latest visible reply', L.fmt(data.visibleChars) + ' characters');
    if (data.uid || data.watching) row('Captured characters', L.fmt(data.chars));
    row('Saved output', rec ? L.fmt(rec.output) + ' tokens' : 'No active entry');
    const total = L.totals(latest, 'day', site.id);
    row(L.label(site.id) + ' today', L.fmt(total.input) + ' in · ' + L.fmt(total.output) + ' out');
    const advice = data.lastError
      ? 'Refresh this tab to reconnect the tracker.'
      : !data.ready
        ? 'Resume tracking before the next send.'
        : rec?.output
          ? 'If the count is incomplete, highlight the answer on the page and use Edit output.'
          : rec
            ? 'If the reply has finished, select it on the page and choose Recover reply.'
            : 'Send a new prompt on this tab to check a live entry. You can still update recent entries from the popup.';
    body.append(make('p', 'hint', advice));
  } catch {
    intro.textContent =
      'The latest tracker isn’t connected. Reload Token Ledger at chrome://extensions and refresh the chat tab.';
  }
}
async function reviewReplies() {
  const id = 'chatgpt',
    rows = [];
  const { d, body, submit, foot } = dialog(
    'Find replies',
    async () => {
      const chosen = rows.filter((x) => x.select.value);
      if (!chosen.length) throw Error('Choose a reply to save.');
      if (new Set(chosen.map((x) => x.select.value)).size !== chosen.length)
        throw Error('Choose a different reply for each entry.');
      await change('repairMany', {
        id,
        items: chosen.map((x) => ({ uid: x.uid, output: x.options[x.select.value].reply })),
      });
      notify(chosen.length === 1 ? '1 reply saved.' : chosen.length + ' replies saved.');
    },
    'Save replies',
  );
  submit.disabled = true;
  const intro = make('p', 'hint', 'Looking for completed replies in this ChatGPT tab…');
  const list = make('div', 'reviewList');
  const summary = make('p', 'hint');
  const manual = btn('Recover reply', 'link', () => {
    d.close();
    return repairDialog(id);
  });
  body.append(intro, list, summary);
  d.showModal();
  function explain(msg) {
    intro.textContent = msg;
    list.hidden = true;
    summary.hidden = true;
    submit.hidden = true;
    foot.firstChild.textContent = 'Close';
    foot.prepend(manual);
  }
  try {
    const result = await chrome.tabs.sendMessage(tab.id, { type: 'findReplies' }, { frameId: 0 });
    if (!d.open) return;
    if (!result || !Array.isArray(result.pairs))
      return explain('Refresh this chat after updating Token Ledger, then try again.');
    const pending = missingReplies(id)
      .filter(([, r]) => !r.page || r.page === result.page)
      .slice(0, 12);
    if (!pending.length)
      return explain(
        'The missing prompts are on other pages. Open the original chat or choose Recover reply to paste an answer.',
      );
    if (!result.pairs.length)
      return explain(
        'No completed prompt and reply pairs were visible. Scroll to the answers and try again, or choose Recover reply to paste an answer.',
      );
    const options = {};
    for (const pair of result.pairs) {
      if (!d.open) return;
      const input = await api('count', { value: pair.prompt });
      const output = await api('count', { value: pair.reply });
      if (output > 0) options[String(Object.keys(options).length + 1)] = { ...pair, input, output };
    }
    if (!d.open) return;
    if (!Object.keys(options).length)
      return explain('No answers were available. Choose Recover reply to paste one.');
    intro.textContent =
      'Check each prompt and answer. Suggestions use the input count and can be wrong. Leave any uncertain entry on Skip.';
    const compact = (s) => s.replace(/\s+/g, ' ').trim();
    const update = () => {
      const keys = rows.map((r) => r.select.value).filter(Boolean);
      const duplicate = keys.length !== new Set(keys).size;
      const output = keys.reduce((sum, k) => sum + options[k].output, 0);
      summary.textContent = duplicate
        ? 'Choose each answer only once.'
        : keys.length
          ? 'Add ' + L.fmt(output) + ' output tokens. Input and entry counts stay the same.'
          : 'Choose a completed reply for at least one prompt.';
      submit.disabled = duplicate || !keys.length;
    };
    for (const [uid, r] of pending) {
      const row = make('div', 'reviewRow');
      const stamp = new Date(r.at).toLocaleTimeString();
      const name = stamp + (Number.isFinite(r.input) ? ' · ' + L.fmt(r.input) + ' input tokens' : '');
      const choices = { '': 'Skip this entry' };
      const matches = [];
      for (const [key, p] of Object.entries(options)) {
        const t = compact(p.prompt);
        choices['p' + key] = p.input + ' in · ' + t.slice(0, 56) + (t.length > 56 ? '…' : '');
        if (p.input === r.input) matches.push(key);
      }
      const sel = field(row, name, 'select', choices);
      for (const option of sel.options) if (option.value) option.value = option.value.slice(1);
      const details = make('details', 'replyDetail'),
        caption = make('summary'),
        full = make('p', 'replyFull');
      details.append(caption, full);
      const sameInput = Object.values(state.receipts).filter(
        (e) => e.tool === id && !e.manual && e.input === r.input && e.page === result.page,
      );
      if (matches.length === 1 && sameInput.length === 1 && r.page === result.page) sel.value = matches[0];
      sel.onchange = () => {
        const p = options[sel.value];
        details.hidden = !p;
        details.open = false;
        const short = p ? compact(p.reply) : '';
        caption.textContent = p
          ? L.fmt(p.output) + ' out · ' + short.slice(0, 64) + (short.length > 64 ? '…' : '')
          : '';
        full.textContent = p ? p.prompt + '\n\n' + p.reply : '';
        update();
      };
      row.append(details);
      rows.push({ uid, select: sel, options });
      list.append(row);
      sel.onchange();
    }
    update();
  } catch {
    explain(
      'Could not read replies in this tab. Refresh the chat after updating, or use Recover reply to paste the text.',
    );
  }
}
async function repairDialog(id, replace = false) {
  const pending = replace ? recentOutputs(id) : missingReplies(id);
  const byKey = Object.fromEntries(pending);
  if (!pending.length) return notify('The reply has already been counted.');
  const { d, body, submit } = dialog(
    replace ? 'Edit output' : 'Recover a reply',
    async () => {
      await change(replace ? 'correct' : 'repair', {
        id,
        uid: pick.value,
        output: reply.value,
        previous: byKey[pick.value].output,
      });
      statusInfo = { ...statusInfo, lastSave: Date.now(), replySeen: true };
      render();
      notify(replace ? 'Output updated.' : 'Reply added to the original entry.');
    },
    replace ? 'Replace output' : 'Save reply',
  );
  const choices = Object.fromEntries(
    pending.map(([uid, r]) => [
      uid,
      new Date(r.at).toLocaleTimeString() +
        (Number.isFinite(r.input) ? ' · ' + L.fmt(r.input) + ' in' : '') +
        ' · ' +
        L.fmt(r.output) +
        ' out · ' +
        r.date,
    ]),
  );
  const pick = field(body, 'Recorded entry', 'select', choices);
  if (statusInfo?.uid && byKey[statusInfo.uid]) pick.value = statusInfo.uid;
  const hint = make(
    'p',
    'hint',
    'Check that the reply matches this prompt. You can paste the correct reply below.',
  );
  body.append(hint);
  const reply = field(body, 'Reply text', 'textarea');
  reply.classList.add('repairText');
  reply.placeholder = 'Paste the missing answer here';
  reply.spellcheck = false;
  const total = make('p', 'hint', 'Your prompt and entry count will stay the same.');
  body.append(total);
  let seq = 0,
    suggestedFor = '';
  reply.addEventListener('input', () => {
    suggestedFor = '';
  });
  reply.oninput = async () => {
    const value = reply.value.trim(),
      n = ++seq;
    submit.disabled = true;
    if (!value) {
      total.textContent = 'Paste only the reply.';
      return;
    }
    try {
      const tokens = await api('count', { value });
      if (seq !== n) return;
      total.textContent =
        (replace
          ? 'Replace ' + L.fmt(byKey[pick.value].output) + ' with ' + L.fmt(tokens) + ' output tokens.'
          : 'Add ' + L.fmt(tokens) + ' output tokens to this entry.') + ' Your input count stays the same.';
      submit.disabled = tokens < 1;
    } catch (e) {
      if (seq === n) total.textContent = e.message;
    }
  };
  pick.onchange = () => {
    if (suggestedFor && pick.value !== suggestedFor) {
      reply.value = '';
      suggestedFor = '';
      hint.textContent = 'Paste the answer for the newly selected prompt.';
    }
    reply.oninput();
  };
  submit.disabled = true;
  if (replace)
    hint.textContent =
      'Choose the matching time and count. Paste the complete answer to replace this output.';
  d.showModal();
  try {
    const result = await chrome.tabs.sendMessage(tab.id, { type: 'previewReply' }, { frameId: 0 });
    // Do not offer the last answer for each earlier missing prompt.
    const latest = !recentOutputs(id).some(([, r]) => r.at >= byKey[pick.value].at);
    const canPreview = statusInfo?.uid === pick.value || (pending.length === 1 && latest);
    if (result?.text && (result.selected || (!replace && canPreview)) && !seq && d.open) {
      if (!result.selected) suggestedFor = pick.value;
      reply.value = result.text;
      hint.textContent =
        (result.selected ? 'Selected text. ' : 'Latest detected reply. ') +
        'Check that this answer belongs to the prompt above. Edit or paste the correct reply if needed.';
      await reply.oninput();
    } else if (!seq && d.open && pending.length > 1 && !replace) {
      hint.textContent =
        'Match the time and input count, then paste just that answer. Save one reply at a time.';
    }
  } catch {
    hint.textContent = 'Paste the missing reply below to update this entry.';
  }
}
function render() {
  const stats = L.totals(state),
    limit = L.meter(state);
  $('used').textContent = L.fmt(stats.total);
  $('used').classList.toggle('smaller', stats.total > 9999999);
  $('input').textContent = L.fmt(stats.input);
  $('output').textContent = L.fmt(stats.output);
  $('entryCount').textContent = L.fmt(stats.turns) + (stats.turns === 1 ? ' entry' : ' entries');
  $('inShare').textContent = L.percent(stats.input, stats.total);
  $('outShare').textContent = L.percent(stats.output, stats.total);
  const pct = limit ? L.percent(limit.used, limit.amount) : L.percent(stats.input, stats.total);
  $('pct').textContent = limit?.ratio >= 10 ? '>999%' : pct;
  $('pct').classList.toggle('fine', pct.length > 5);
  $('ringNote').textContent = limit ? 'budget used' : 'input share';
  $('ring').title = limit
    ? L.periods[limit.period] +
      ' budget · ' +
      pct +
      ' used · ' +
      L.percent(limit.left, limit.amount) +
      ' left'
    : 'Input as a share of today’s tracked tokens';
  const ratio = limit ? Math.min(1, limit.ratio) : stats.total ? stats.input / stats.total : 0;
  $('ring').style.setProperty('--progress', ratio * 360 + 'deg');
  $('ring').style.setProperty('--base', limit || !stats.total ? '#38645b' : '#70c5b6');
  $('ring').classList.toggle('over', !!limit && limit.ratio >= 1);
  $('left').textContent = limit
    ? L.periods[limit.period] +
      ' budget · ' +
      L.percent(limit.left, limit.amount) +
      ' left (' +
      L.fmt(limit.left) +
      ' of ' +
      L.fmt(limit.amount) +
      ')'
    : 'Set a personal token budget';
  $('current').hidden = !site;
  if (site) {
    const known = site.builtin || !!state.custom[site.id];
    active = known ? site.id : 'other';
    $('where').textContent = L.label(site.id);
    $('enable').hidden = known;
    $('status').textContent = !known
      ? 'Enable only on a trusted AI chat site.'
      : state.paused
        ? 'Automatic tracking is paused.'
        : statusInfo?.lastError ||
          (statusInfo?.ready
            ? statusInfo.lastSave
              ? statusInfo.replySeen
                ? 'Prompt and reply saved.'
                : 'Prompt saved. No reply detected yet.'
              : 'Listening for new messages.'
            : 'Refresh this tab to start tracking.');
    $('plan').replaceChildren();
    if (known) {
      const missing = missingReplies(site.id);
      const controls = make('div', 'tabActions');
      const check = btn('Check this tab', 'link', checkTab);
      check.id = 'check-tab';
      controls.append(check);
      if (recentOutputs(site.id).length) {
        const edit = btn('Edit output', 'link', () => repairDialog(site.id, true));
        edit.id = 'edit-output';
        controls.append(edit);
      }
      if (
        !missing.length &&
        statusInfo?.uid &&
        state.receipts[statusInfo.uid]?.output > 0 &&
        !state.paused &&
        statusInfo.ready &&
        !statusInfo.lastError
      )
        $('status').textContent = 'Prompt and reply saved.';
      if (missing.length) {
        if (!state.paused && statusInfo?.ready && !statusInfo.lastError)
          $('status').textContent =
            statusInfo.uid && state.receipts[statusInfo.uid]?.output === 0
              ? statusInfo.watching
                ? 'Prompt saved. Waiting for a reply.'
                : 'Prompt saved. Reply still missing.'
              : statusInfo.uid && state.receipts[statusInfo.uid]?.output > 0
                ? 'Latest reply saved. Check older prompts below.'
                : 'Check the missing replies for this tool.';
        const recover = btn('Recover reply', 'small', () => repairDialog(site.id));
        recover.id = 'recover';
        const box = make('div', 'line recoverBox');
        box.append(
          make(
            'span',
            '',
            missing.length === 1
              ? '1 prompt has no reply yet.'
              : missing.length + ' prompts have no reply yet.',
          ),
          recover,
        );
        $('plan').append(box);
        if (site.id === 'chatgpt') {
          const find = btn('Find replies', 'link', reviewReplies);
          find.id = 'find-replies';
          controls.prepend(find);
        }
      }
      const snap = snapshot(site.id),
        m = L.meter(state, site.id);
      if (m)
        $('plan').append(
          make(
            'p',
            'toolLimit',
            L.periods[m.period] +
              ' tool budget · ' +
              L.percent(m.used, m.amount) +
              ' used · ' +
              L.percent(m.left, m.amount) +
              ' left (' +
              L.fmt(m.left) +
              ')',
          ),
        );
      if (snap) $('plan').append(snap);
      else if (help[site.id])
        $('plan').append(make('p', 'hint', 'For plan limits, open ' + help[site.id] + '.'));
      $('plan').append(controls);
      const icon = state.widgets?.[site.id] || {};
      const options = make('div', 'widgetOptions');
      const visibility = btn(icon.hidden ? 'Show icon' : 'Hide icon', 'link', () =>
        change('widget', { id: site.id, action: icon.hidden ? 'show' : 'hide' }),
      );
      visibility.id = 'widget-toggle';
      const reset = btn('Reset position', 'link', () => change('widget', { id: site.id, action: 'reset' }));
      reset.id = 'widget-reset';
      options.append(make('span', '', 'Floating icon'), visibility, reset);
      $('plan').append(options);
    }
  }
  const list = $('breakdown');
  list.replaceChildren();
  const top = entries('day');
  if (!top.length) list.append(make('p', 'empty', 'Send a new message in an AI chat to see usage here.'));
  for (const item of top.slice(0, 4)) {
    const row = btn('', 'toolrow', () => budgetDialog(item.id));
    row.title =
      L.percent(item.total, stats.total) + ' of today’s tokens · Edit ' + L.label(item.id) + ' budget';
    row.append(
      toolName(item.id),
      bar(item.total / stats.total, L.sites[item.id]?.[2]),
      make('span', 'toolPercent', L.percent(item.total, stats.total)),
      make('b', '', L.fmt(item.total)),
    );
    list.append(row);
  }
  if (top.length > 4) list.append(make('p', 'hint', 'See all ' + top.length + ' tools in the dashboard.'));
}
async function connect() {
  if (!site || (!site.builtin && !state.custom[site.id])) return;
  const ping = () => chrome.tabs.sendMessage(tab.id, { type: 'ping' }, { frameId: 0 });
  try {
    statusInfo = await ping();
  } catch {
    try {
      const now = await chrome.tabs.get(tab.id);
      if (L.identify(now.url)?.id !== site.id) return;
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['core.js', 'limits.js', 'widget.js', 'track.js'],
      });
      await new Promise((r) => setTimeout(r, 250));
      statusInfo = await ping();
    } catch {
      statusInfo = null;
    }
  }
  render();
}
$('limit').onclick = () => budgetDialog();
$('open').onclick = run(async () => {
  await chrome.runtime.openOptionsPage();
  window.close();
});
$('enable').onclick = async () => {
  try {
    if (!site || site.builtin) return;
    const allowed = await chrome.permissions.request({ origins: [site.pattern] });
    if (!allowed) return notify('Site access was declined. Tracking is off for this site.');
    await change('addSite', { url: new URL(tab.url).origin });
    await connect();
  } catch (e) {
    notify(e.message);
  }
};
run(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  site = !tab?.incognito && L.identify(tab?.url);
  await startUI();
  await connect();
})();
