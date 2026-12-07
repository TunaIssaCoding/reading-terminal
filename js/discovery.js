// Build this index only while My writing is open. The notes remain the source
// of truth, including edits on another device and deleted highlights.
const dates = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const time = value => Date.parse(value) || 0;
const date = value => time(value) ? dates.format(new Date(value)) : '';
const normalize = value => value.normalize('NFKC').toLocaleLowerCase();

export function writingEntries(items, notes) {
  const rows = [];
  function add(item, kind, updated, text, highlight) {
    const quote = highlight?.quote || '';
    const search = normalize([text, quote, item.title, item.author].join(' '));
    rows.push({ slug: item.slug, title: item.title || item.slug, author: item.author,
      kind, updated, text, quote, id: highlight?.id, search });
  }
  for (const item of items) {
    const n = notes[item.slug];
    if (!n) continue;
    if (n.long_notes?.trim()) add(item, 'Reflections', n.long_notes_updated_at || n.updated_at, n.long_notes);
    for (const h of n.highlights || []) {
      if (h.deleted || n.deleted_highlights?.[h.id]) continue;
      const thoughts = (h.thoughts || []).filter(t => !t.deleted && t.text?.trim());
      const text = [h.note?.trim(), ...thoughts.map(t => [date(t.date), t.text].filter(Boolean).join(' · '))]
        .filter(Boolean).join('\n\n');
      const updated = thoughts.reduce((last, t) => time(t.date) > time(last) ? t.date : last,
        h.updated_at || h.created_at || n.updated_at);
      add(item, text ? 'With notes' : 'Highlight only', updated, text, h);
    }
  }
  return rows.sort((a, b) => time(b.updated) - time(a.updated));
}

export function filterWriting(rows, kind, query) {
  const words = normalize(query.trim()).split(/\s+/);
  return rows.filter(row => (kind === 'All' || kind === row.kind) && words.every(word => row.search.includes(word)));
}

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function button(label, action, cls) {
  const el = node('button', label, cls);
  el.type = 'button';
  el.addEventListener('click', action);
  return el;
}

export function setupDiscovery({ getItems, getAllNotes, open, notify }) {
  const launch = button('My writing', () => {
    dialog.showModal();
    dialog.scrollTop = 0;
    load();
  });
  launch.id = 'my-writing';
  launch.setAttribute('aria-haspopup', 'dialog');
  document.querySelector('.drawer-collections').after(launch);

  const dialog = node('dialog', '', 'discovery');
  dialog.setAttribute('aria-labelledby', 'discovery-title');
  const title = node('h2', 'My writing');
  title.id = 'discovery-title';
  const close = button('×', () => dialog.close());
  close.setAttribute('aria-label', 'Close My writing');
  const heading = node('div', '', 'dialog-header');
  heading.append(title, close);
  const search = node('input');
  search.type = 'search';
  search.autocomplete = 'off';
  search.placeholder = 'Search notes, passages, titles or authors';
  search.setAttribute('aria-label', 'Search my writing');
  const filters = node('div', '', 'discovery-nav');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', 'Type of writing');
  const summary = node('p', '', 'discovery-summary');
  summary.setAttribute('role', 'status');
  const list = node('div', '', 'discovery-list');
  dialog.append(heading, search, filters, summary, list);
  document.body.append(dialog);

  let kind = 'All', rows = [], request = 0, ready = false;
  function select(value) {
    kind = value;
    for (const el of filters.children) el.setAttribute('aria-pressed', String(el.textContent === kind));
  }
  for (const label of ['All', 'Reflections', 'With notes', 'Highlight only']) {
    filters.append(button(label, () => { select(label); render(); }));
  }
  select(kind);

  function card(row) {
    const el = node('article');
    const meta = [row.kind, date(row.updated), row.author].filter(Boolean).join(' · ');
    el.append(node('div', meta, 'discovery-meta'));
    if (row.quote) el.append(node('blockquote', row.quote));
    if (row.text) el.append(node('p', row.text));
    const source = button(row.title, async () => {
      dialog.close();
      try { await open(row.slug, row.id); }
      catch { notify('Could not open this source.'); }
    }, 'discovery-source');
    source.title = row.id ? 'Return to this passage' : 'Open Reflections';
    el.append(source);
    return el;
  }
  function render() {
    if (!ready) return;
    const result = filterWriting(rows, kind, search.value);
    const empty = rows.length ? 'Nothing matches. Try another word or filter.' :
      'Your reflections, notes and highlights will appear here.';
    summary.textContent = result.length ? result.length + (result.length === 1 ? ' entry' : ' entries · Most recent first') : empty;
    list.replaceChildren();
    let shown = 0;
    function next() {
      list.querySelector('.discovery-more')?.remove();
      for (const row of result.slice(shown, shown + 40)) list.append(card(row));
      shown += 40;
      if (shown < result.length) list.append(button('Show more', next, 'discovery-more'));
    }
    next();
  }
  async function load() {
    if (!dialog.open) return;
    const token = ++request;
    if (!ready) summary.textContent = 'Opening your writing…';
    try {
      const notes = await getAllNotes();
      if (!dialog.open || token !== request) return;
      rows = writingEntries(getItems(), notes);
      ready = true;
      render();
    } catch {
      if (!dialog.open || token !== request) return;
      rows = [];
      ready = false;
      list.replaceChildren(button('Try again', load));
      summary.textContent = 'Could not load your notes.';
    }
  }
  function clear() {
    request++;
    ready = false;
    rows = [];
    summary.textContent = '';
    list.replaceChildren();
  }
  function disconnect() {
    if (dialog.open) dialog.close();
    clear();
    search.value = '';
    select('All');
  }
  search.addEventListener('input', render);
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  dialog.addEventListener('close', () => { if (!dialog.open) clear(); });
  document.addEventListener('noteschange', load);
  document.addEventListener('articlechange', load);
  document.addEventListener('disconnect', disconnect);
  new MutationObserver(() => {
    if (document.body.classList.contains('auth-blocked')) disconnect();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
}
