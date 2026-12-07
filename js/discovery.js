// Derive the shelves from existing notes and reading state. Only the explicit
// Revisit choices need storage. The same highlight can appear in several views.
const views = [
  ['continue-reading', 'Continue reading', 8],
  ['recently-annotated', 'Recently annotated', 8],
  ['revisit', 'Revisit', 6],
  ['forgotten-keepers', 'Forgotten keepers', 8],
  ['my-writing', 'My writing', 5],
];
const dateFormat = new Intl.DateTimeFormat(undefined, { day:'numeric', month:'short', year:'numeric' });
const time = value => Date.parse(value) || 0;
const date = value => time(value) ? dateFormat.format(new Date(value)) : '';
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
function entries(items, notes, history) {
  const rows = [];
  for (const item of items) {
    const n = notes[item.slug];
    if (!n) continue;
    if (n.long_notes?.trim()) rows.push({ item, kind:'Reflections', text:n.long_notes,
      date:n.long_notes_updated_at || n.updated_at });
    for (const h of n.highlights || []) {
      if (h.deleted || n.deleted_highlights?.[h.id]) continue;
      const later = history?.[h.id] || [];
      const text = [h.note?.trim(), ...later.map(t => date(t.date) + ' · ' + t.text)].filter(Boolean).join('\n\n');
      const edited = h.updated_at || h.created_at || n.updated_at;
      rows.push({ item, id:h.id, kind:text ? 'Annotated' : 'Highlights', text, quote:h.quote,
        date:later.reduce((latest,t) => time(t.date) > time(latest) ? t.date : latest, edited) });
    }
  }
  return rows.sort((a,b) => time(b.date) - time(a.date));
}

export function setupDiscovery(ctx) {
  const nav = node('nav', '', 'discovery-nav');
  nav.setAttribute('aria-label', 'Reading views');
  document.querySelector('.drawer-collections').after(nav);
  const dialog = node('dialog', '', 'discovery');
  dialog.setAttribute('aria-labelledby', 'discovery-title');
  const title = node('h2');
  title.id = 'discovery-title';
  const close = button('×', () => dialog.close());
  close.setAttribute('aria-label', 'Close reading view');
  const heading = node('div', '', 'dialog-header');
  heading.append(title, close);
  const tabs = node('nav', '', 'discovery-nav');
  tabs.setAttribute('aria-label', 'Switch reading view');
  const tools = node('div', '', 'discovery-tools');
  const search = node('input');
  search.type = 'search';
  search.placeholder = 'Search words, passages, titles or authors';
  search.setAttribute('aria-label', 'Search my writing');
  const filters = node('div', '', 'discovery-nav');
  const summary = node('p', '', 'discovery-summary');
  summary.setAttribute('role', 'status');
  const list = node('div', '', 'discovery-list');
  tools.append(search, filters);
  dialog.append(heading, tabs, tools, summary, list);
  document.body.append(dialog);
  let view, kind = 'All', rows = [], request = 0, previousFlags;
  const queued = (slug,id) => ctx.data.revisit.some(r => r.slug === slug && r.id === id);

  function paintToggle(el, slug, id) {
    const saved = queued(slug,id);
    const label = saved ? 'Remove from Revisit' : 'Add to Revisit';
    el.setAttribute('aria-pressed', String(saved));
    el.setAttribute('aria-label', label);
    el.title = label;
    const text = (saved ? '◉' : '○') + (el.classList.contains('compact') ? '' : ' Revisit');
    if (el.textContent !== text) el.textContent = text;
  }
  function toggle(slug,id,compact = false) {
    const el = button('', () => {
      const queue = ctx.data.revisit;
      const index = queue.findIndex(r => r.slug === slug && r.id === id);
      if (index < 0) queue.push({slug,id});
      else queue.splice(index,1);
      ctx.persist();
    }, 'revisit-toggle' + (compact ? ' compact' : ''));
    paintToggle(el,slug,id);
    return el;
  }
  function decorate() {
    const slug = ctx.getActive()?.slug;
    for (const host of document.querySelectorAll('.margin-note[data-highlight-id], .note-block .note-controls')) {
      const compact = host.classList.contains('note-controls');
      const id = compact ? host.closest('.note-block').dataset.id : host.dataset.highlightId;
      const existing = host.querySelector('.revisit-toggle');
      if (!ctx.enabled(6) || !slug || !id) existing?.remove();
      else if (existing) paintToggle(existing,slug,id);
      else host.append(toggle(slug,id,compact));
    }
  }
  // Both panes rebuild individual note nodes on edits and article changes.
  const observer = new MutationObserver(decorate);
  function sync() {
    const visible = views.filter(([, ,flag]) => ctx.enabled(flag));
    const flags = visible.map(([key]) => key).join(',');
    if (flags !== previousFlags) {
      previousFlags = flags;
      nav.hidden = !visible.length;
      nav.replaceChildren();
      tabs.replaceChildren();
      tabs.hidden = visible.length < 2;
      for (const [key,label] of visible) {
        const launch = button(label, () => show(key));
        launch.id = key;
        launch.setAttribute('aria-haspopup','dialog');
        nav.append(launch);
        const tab = button(label, () => show(key));
        tab.dataset.view = key;
        tabs.append(tab);
      }
      observer.disconnect();
      if (ctx.enabled(6)) {
        for (const root of [ctx.reader.root, ctx.pane.margins]) observer.observe(root,{childList:true,subtree:true});
      }
      if (dialog.open && !visible.some(([key]) => key === view)) dialog.close();
    }
    decorate();
    if (dialog.open) load();
  }
  async function go(item,id) {
    dialog.close();
    try {
      await ctx.open(item.slug,id);
      if (!id && (view === 'my-writing' || view === 'recently-annotated')) {
        const notes = document.querySelector('#notes-toggle');
        if (notes.offsetWidth && notes.getAttribute('aria-expanded') !== 'true') notes.click();
        ctx.pane.textarea.scrollIntoView({block:'nearest'});
      }
    } catch { ctx.notify('Could not open this source.'); }
  }
  function card(row) {
    const {item,id,kind,text,quote} = row;
    const card = node('article');
    const meta = [kind, date(row.date), item.author].filter(Boolean).join(' · ');
    card.append(node('div', meta, 'discovery-meta'));
    if (quote) card.append(node('blockquote',quote));
    if (text) card.append(node('p',text));
    const actions = node('div','','discovery-actions');
    const source = button(item.title || item.slug, () => go(item,id), 'discovery-source');
    source.title = id ? 'Return to this passage' : 'Open article';
    actions.append(source);
    if (id && ctx.enabled(6)) actions.append(toggle(item.slug,id));
    card.append(actions);
    return card;
  }
  function render() {
    let result = rows, empty;
    if (view === 'my-writing') {
      const words = search.value.trim().toLocaleLowerCase().split(/\s+/);
      result = rows.filter(r => {
        if (kind !== 'All' && kind !== r.kind) return false;
        const haystack = [r.text,r.quote,r.item.title,r.item.author].join(' ').toLocaleLowerCase();
        return words.every(word => haystack.includes(word));
      });
      empty = rows.length ? 'Nothing matches. Try another word or filter.' : 'Your reflections, notes and highlights will appear here.';
    } else if (view === 'revisit') {
      result = rows.filter(r => r.id && queued(r.item.slug,r.id));
      empty = 'Choose the hollow circle beside a passage to keep it here. Clear the circle when you’re done.';
    } else if (view === 'recently-annotated') {
      result = rows.filter(r => r.text);
      empty = 'Write a reflection or a note on a passage to find it here.';
    } else if (view === 'continue-reading') {
      empty = 'Articles you start reading will appear here.';
    } else empty = 'Mark an article as a Keeper to find it here.';
    const detail = view === 'forgotten-keepers' ? ' · Longest since opening first' :
      view === 'revisit' ? ' · Clear the circle to resolve' : ' · Most recent first';
    summary.textContent = result.length ? result.length + (result.length === 1 ? ' entry' : ' entries') + detail : empty;
    list.replaceChildren();
    let shown = 0;
    function next() {
      list.querySelector('.discovery-more')?.remove();
      for (const row of result.slice(shown,shown+40)) list.append(card(row));
      shown += 40;
      if (shown < result.length) list.append(button('Show more', next, 'discovery-more'));
    }
    next();
  }
  async function load() {
    const token = ++request;
    const items = ctx.getItems();
    if (view === 'continue-reading' || view === 'forgotten-keepers') {
      const reading = view === 'continue-reading';
      rows = items.filter(item => reading ? item.progress === 'reading' : item.starred)
        .map(item => ({item, date:item.last_opened_at || item.added_at,
          kind:reading ? Math.round(100*(item.position || 0)) + '% read' : item.last_opened_at ? 'Last opened' : 'Saved'}))
        .sort((a,b) => (time(a.date)-time(b.date)) * (reading ? -1 : 1));
    } else {
      try {
        const notes = await ctx.getAllNotes();
        if (token !== request || !dialog.open) return;
        const active = ctx.getActive();
        rows = entries(items, active ? {...notes,[active.slug]:ctx.getNotes()} : notes, ctx.enabled(4) && ctx.data.history);
      } catch {
        if (token !== request) return;
        rows = [];
        list.replaceChildren(button('Try again',load));
        summary.textContent = 'Could not load your notes.';
        return;
      }
    }
    render();
  }
  function show(key) {
    view = key;
    title.textContent = views.find(([id]) => id === key)[1];
    for (const tab of tabs.children) tab.setAttribute('aria-pressed',String(tab.dataset.view === key));
    tools.hidden = key !== 'my-writing';
    rows = [];
    list.replaceChildren();
    summary.textContent = 'Opening…';
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    load();
  }
  for (const [key,label] of [['All','All'],['Reflections','Reflections'],['Annotated','With notes'],['Highlights','Highlight only']]) {
    const filter = button(label, () => {
      kind = key;
      for (const el of filters.children) el.setAttribute('aria-pressed',String(el === filter));
      render();
    });
    filter.setAttribute('aria-pressed',String(key === kind));
    filters.append(filter);
  }
  search.addEventListener('input',render);
  dialog.addEventListener('click',event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  dialog.addEventListener('close',() => {
    request++;
    rows = [];
    list.replaceChildren();
  });
  document.addEventListener('previewchange',sync);
  ctx.onArticle(sync);
  sync();
}
