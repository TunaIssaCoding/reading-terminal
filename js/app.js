import { setupAnnotations } from './annotations.js';
import { setupFlow } from './flow.js';
import { setupDiscovery } from './discovery.js';
import { fit } from './editor.js';
import { ReadingStore, getSettings, saveSettings } from './store.js';
import { Library, noteCount, tagLabel } from './library.js';
import { NotesPane } from './notes.js';
import { Reader } from './reader.js';
import { VaultAccess } from './auth.js';
import { BotBox } from './bot.js';
import { createAutoFinish } from './progress.js';
import { COLLECTIONS, collectionOf, effectiveState, libraryFields, pickUnread, displaySourceLabel, articleKicker } from './model.js';
import { connectionDecision, undoConnection } from './connections.js';
import { ImageViewer } from './lightbox.js';

const $ = selector => document.querySelector(selector);
let clock = Date.now();
const now = () => new Date(clock = Math.max(Date.now(), clock + 1)).toISOString();
const emptyNotes = () => ({ long_notes: '', highlights: [], links: [], hidden_links: [], updated_at: '' });
const text = (tag, value, className) => {
  const el = document.createElement(tag); el.textContent = value;
  if (className) el.className = className;
  return el;
};
let store, libraryItems = [], state = {}, active = null, notes = emptyNotes(), bot = '';
let openVersion = 0, connectionVersion = 0, query = '', tag = '', starredOnly = false, searchVersion = 0;
let progressFilter = '', withNotes = false, shortOnly = false, sourceFilter = '';
let positionTimer = null, pendingPosition = null, lastPositionSave = 0;
let articleReady = false;
let bodies = new Map(), searchIndex = new Map(), notesCache = new Map(), summaries = new Map();
let syncedAt = null;
function updateSyncTime() {
  if (!syncedAt || $('#sync-status').dataset.status !== 'synced') return;
  const minutes = Math.max(0, Math.floor((Date.now() - syncedAt.getTime()) / 60000));
  const age = minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago`
    : minutes < 1440 ? `${Math.floor(minutes / 60)} hr ago` : `${Math.floor(minutes / 1440)} days ago`;
  $('#sync-status').textContent = `Synced ${age}`;
  $('#sync-status').title = syncedAt.toLocaleString();
}
setInterval(updateSyncTime, 15000);
const notices = new Set();
function placeToasts() { (document.querySelector('dialog[open]') || document.body).append($('#toast')); }
function notify(message, { undo, commit } = {}) {
  const root = $('#toast'), entry = text('div', '', 'toast-message');
  entry.append(text('span', message));
  let timer;
  const dismiss = () => {
    clearTimeout(timer); notices.delete(dismiss); entry.remove(); root.hidden = !root.childElementCount;
  };
  if (undo) {
    const button = text('button', 'Undo'); button.type = 'button';
    button.addEventListener('click', () => { dismiss(); persist(Promise.resolve().then(undo)); });
    entry.append(button);
  }
  notices.add(dismiss); root.append(entry); root.hidden = false; placeToasts();
  timer = setTimeout(() => { dismiss(); if (commit) persist(Promise.resolve().then(commit)); }, 6000);
  return dismiss;
}
function handleError(error) { notify(error.message || String(error)); }
const persist = promise => Promise.resolve(promise).catch(handleError);
const library = new Library({ root: $('#library'), onOpen: openArticle, onStar: toggleStar, onProgress: chooseProgress, onTag: filterTag });
const pane = new NotesPane({ root: $('#notes-content'), onChange: value => {
  if (!active) return;
  notes.long_notes = value; notes.long_notes_updated_at = now(); saveNotes();
}, onOpen: openArticle, getItem: slug => libraryItems.find(item => item.slug === slug),
onDelete: deleteHighlight, onRemoveLink: slug => changeConnection('unkeep', slug), onJump: id => {
  document.dispatchEvent(new Event('readerjump'));
  closeDrawers(); reader.edit(id);
}, notify });
const reader = new Reader({ root: $('#article-body'), warnings: $('#anchor-warnings'), onChange: highlights => {
  if (!active) return;
  notes.highlights = highlights; pane.updateMargins(highlights.filter(h => !h.deleted)); saveNotes();
}, onOpen: openArticle,
getAsset: path => store.getAsset(path, active ? `articles/${active.slug}.md` : ''), notify });
// Keep the interpretation next to Reflections even on heavily annotated essays.
$('#notes-content .notes-divider').before($('#interpretation'));
new ImageViewer({ dialog: $('#image-viewer') });
const botBox = new BotBox({ root: $('#bot-box'), onOpen: openArticle,
  getItem: slug => libraryItems.find(item => item.slug === slug),
  onKeep: link => changeConnection('keep', link),
  onUnkeep: slug => changeConnection('unkeep', slug),
  onHide: slug => changeConnection('hide', slug),
});

// Read from the active store only. A lock or account switch invalidates pending results.
async function allWriting() {
  const source = store;
  if (!source) return {};
  const slugs = new Set([...notesCache.keys(), ...await source.getNoteSlugs()]);
  const result = Object.create(null);
  const pending = slugs.values();
  await Promise.all(Array.from({length:4}, async () => {
    for (const slug of pending) {
      if (source !== store) return;
      result[slug] = notesCache.get(slug) ?? await source.getNotes(slug);
    }
  }));
  if (source !== store) return {};
  if (active) result[active.slug] = notes;
  return result;
}

async function openWriting(slug, id) {
  document.dispatchEvent(new CustomEvent('readerjump',{detail:{slug,id}}));
  await openArticle(slug);
  if (active?.slug !== slug) return;
  if (!id) {
    showDrawer('notes');
    $('#notes-pane').scrollTop = 0;
    pane.focus();
    return;
  }
  const mark = reader.root.querySelector('mark[data-highlight="' + CSS.escape(id) + '"]');
  if (!mark) return notify('This passage is no longer anchored in the article.');
  mark.scrollIntoView({block:'center'});
  mark.animate([{outline:'2px solid var(--amber)'},{outline:'2px solid transparent'}],{duration:1500});
}

function writeArticleNotes(slug, value) {
  value.updated_at = now();
  notesCache.set(slug, structuredClone(value));
  if (active?.slug === slug) {
    notes = value;
    reader.updateHighlights(notes.highlights);
    pane.setArticle(active, { ...notes, highlights: reader.getHighlights() });
    botBox.render(bot, notes); document.dispatchEvent(new Event('noteschange'));
  }
  renderLibrary();
  return store.saveNotes(slug, value);
}
function changeConnection(action, link) {
  if (!active) return;
  const slug = typeof link === 'string' ? link : link.slug;
  const item = libraryItems.find(item => item.slug === slug);
  if (action === 'keep' && !item) return;
  const article = active.slug, currentStore = store, before = structuredClone(notes);
  const after = connectionDecision(before, action, action === 'keep' ? { slug, title: item.title } : slug);
  persist(writeArticleNotes(article, after));
  const label = { keep: 'Link kept', unkeep: 'Link removed', hide: 'Suggestion hidden' }[action];
  notify(`${label} ·`, { undo: () => {
    if (store !== currentStore) return;
    const current = notesCache.get(article);
    if (!current) return;
    return writeArticleNotes(article, undoConnection(current, before, after, slug));
  } });
}
function items() {
  return libraryItems.map(item => ({ ...libraryFields(item), ...state[item.id],
    ...effectiveState(item, state[item.id]), notes: notesCache.get(item.slug) }));
}
// Library, Papers, Books & textbooks: the list, search, filters and Feeling lucky all work inside one collection.
const COLLECTION_KEY = 'reading-collection';
const EMPTY_COLLECTION = {
  library: () => store?.local ? 'Nothing here yet. Add a library file to begin.' : 'Nothing here yet. Your bot adds what you bookmark.',
  papers: () => `No papers yet. ${store?.local ? 'Library files can add them' : 'When your bot adds one, it appears here'}.`,
  books: () => `No books or textbooks yet. ${store?.local ? 'Library files can add them' : 'When your bot adds one, it appears here'}.`,
};
let collection = (() => {
  try { const saved = localStorage.getItem(COLLECTION_KEY); return Object.hasOwn(COLLECTIONS, saved || '') ? saved : 'library'; }
  catch { return 'library'; }
})();
function collectionItems(all = items()) { return all.filter(item => collectionOf(item) === collection); }
function fillSources() {
  const labels = [...new Set(collectionItems().map(item => displaySourceLabel(item.source_label, item)).filter(Boolean))].sort();
  $('#source-filter').replaceChildren(new Option('All sources', ''), ...labels.map(label => new Option(label, label)));
  if (!labels.includes(sourceFilter)) sourceFilter = '';
  $('#source-filter').value = sourceFilter;
}
function setCollection(next, render = true) {
  collection = next;
  try { localStorage.setItem(COLLECTION_KEY, next); } catch { /* Remembering the tab is a convenience. */ }
  for (const button of document.querySelectorAll('[data-collection]')) {
    button.setAttribute('aria-pressed', String(button.dataset.collection === next));
    button.title = `Show ${COLLECTIONS[button.dataset.collection]}`;
  }
  fillSources();
  if (render) renderLibrary();
}
function renderLibrary() {
  const projected = collectionItems();
  $('#lucky-button').disabled = !projected.some(item => item.progress === 'new');
  library.render(projected, { activeId: active?.id, query, tag, starredOnly, progress: progressFilter,
    withNotes, shortOnly, source: sourceFilter, bodies: new Map([...searchIndex, ...bodies]),
    ...(projected.length ? {} : { empty: EMPTY_COLLECTION[collection]() }) });
  $('#library-heading').textContent = collection === 'library' ? 'YOUR LIBRARY' : COLLECTIONS[collection].toUpperCase();
  $('#library-total').textContent = `${projected.length} ${projected.length === 1 ? 'item' : 'items'}`;
  $('#tag-filter').hidden = !tag; $('#tag-filter').textContent = `${tag} ×`;
  $('#star-filter').setAttribute('aria-pressed', String(starredOnly));
  $('#notes-filter').setAttribute('aria-pressed', String(withNotes));
  $('#short-filter').setAttribute('aria-pressed', String(shortOnly));
}
function currentItem(id = active?.id) { return items().find(item => String(item.id) === String(id)); }
function saveState() { persist(store.saveState(state)); renderLibrary(); updateReaderButtons(); }
function setProgress(id, progress) {
  const item = currentItem(id); if (!item) return;
  if (pendingPosition?.id === id) flushPosition();
  const timestamp = now();
  state[item.id] = { ...state[item.id], progress, progress_changed_at: timestamp,
    triaged_at: item.triaged_at || (progress !== 'new' ? timestamp : null) };
  saveState();
}
const autoFinish = new Map();
function tracker(id) {
  if (!autoFinish.has(id)) autoFinish.set(id, createAutoFinish());
  return autoFinish.get(id);
}
function progressWithUndo(id, progress, message, undoProgress) {
  const before = currentItem(id), currentStore = store;
  if (!before || before.progress === progress) return;
  setProgress(id, progress);
  const changedAt = state[id].progress_changed_at;
  notify(message, { undo: () => {
    if (store !== currentStore || state[id]?.progress_changed_at !== changedAt) return;
    setProgress(id, undoProgress ? undoProgress() : before.progress);
    state[id] = { ...state[id], triaged_at: before.triaged_at };
    saveState();
  } });
}
function chooseProgress(id, progress) {
  if (progress === 'let_go') progressWithUndo(id, progress, 'Let go ·');
  else setProgress(id, progress);
}
function toggleRead() {
  const item = currentItem(); if (!item) return;
  const progress = item.progress === 'finished' ? 'reading' : 'finished';
  progressWithUndo(item.id, progress, progress === 'finished' ? 'Marked finished ·' : 'Marked reading ·');
}
function toggleStar(id = active?.id) {
  const item = currentItem(id); if (!item) return;
  state[item.id] = { ...state[item.id], starred: !item.starred };
  saveState();
}
function updateReaderButtons() {
  const item = currentItem();
  $('#read-toggle').disabled = !item;
  $('#read-toggle').hidden = !item;
  $('#reader-star').disabled = !item;
  $('#reader-star').hidden = !item;
  $('#reader-more').hidden = !item;
  $('#progress-chip').hidden = !item;
  if (!item) return;
  const labels = { new: 'New', reading: `Reading · ${Math.round((item.position || 0) * 100)}%`, finished: 'Finished', let_go: 'Let go' };
  $('#progress-chip').textContent = labels[item.progress];
  $('#read-toggle').textContent = item.progress === 'finished' ? 'Mark reading · r' : 'Mark finished · r';
  $('#reader-star').textContent = '★ Keeper · s';
  $('#reader-star').setAttribute('aria-pressed', String(Boolean(item.starred)));
  $('#reader-star').setAttribute('aria-label', `${item.starred ? 'Remove' : 'Add'} Keeper — worth coming back to`);
}
let libraryTimer = 0, lastNoteEditAt = 0;
function saveNotes() {
  lastNoteEditAt = Date.now();
  const countBefore = noteCount({ notes: notesCache.get(active.slug) });
  notes.updated_at = now(); notesCache.set(active.slug, structuredClone(notes));
  persist(store.saveNotes(active.slug, notes));
  botBox.render(bot, notes); document.dispatchEvent(new Event('noteschange'));
  // Redrawing all ~1,500 library rows took most of each keystroke. A note edit only changes
  // what the library shows when the row's ✎ count changes, or the order under "With notes".
  clearTimeout(libraryTimer);
  if (noteCount({ notes }) !== countBefore) renderLibrary();
  else if (withNotes) libraryTimer = setTimeout(renderLibrary, 800);
}
function deleteHighlight(highlight) {
  if (!active) return;
  const slug = active.slug, currentStore = store;
  notes.highlights = notes.highlights.filter(item => item.id !== highlight.id);
  reader.close(); reader.updateHighlights(notes.highlights); pane.updateMargins(notes.highlights);
  saveNotes();
  notify('Highlight deleted.', { undo: async () => {
    if (store !== currentStore) return;
    const restored = structuredClone(notesCache.get(slug) || await currentStore.getNotes(slug));
    restored.highlights = restored.highlights.filter(item => item.id !== highlight.id);
    restored.highlights.push({ ...highlight, deleted: false, updated_at: now() });
    if (restored.deleted_highlights) delete restored.deleted_highlights[highlight.id];
    restored.updated_at = now(); notesCache.set(slug, restored);
    await currentStore.saveNotes(slug, restored);
    if (store !== currentStore) return;
    if (active?.slug === slug) {
      notes = restored; reader.updateHighlights(notes.highlights); pane.updateMargins(reader.getHighlights());
      botBox.render(bot, notes); document.dispatchEvent(new Event('noteschange'));
    }
    renderLibrary();
  } });
}
function filterTag(value) { tag = tag === value ? '' : value; renderLibrary(); showDrawer('library'); }
function externalLink(label, href) {
  try {
    const url = new URL(href);
    if (!['https:', 'http:'].includes(url.protocol)) return null;
    const link = text('a', label); link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer'; return link;
  } catch { return null; }
}
function renderHeader(item) {
  const root = $('#article-header'); root.replaceChildren();
  root.append(text('p', articleKicker(item), 'article-kicker'));
  root.append(text('h1', item.title, item.title_is_generated ? 'title-generated' : ''));
  const byline = text('div', '', 'article-byline');
  byline.append(text('span', [item.author, item.handle].filter(Boolean).join(' ')));
  if (item.created_at) {
    const date = new Date(item.created_at);
    if (!Number.isNaN(date.getTime())) { const dateEl = text('time', date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })); dateEl.dateTime = item.created_at; byline.append(dateEl); }
  }
  const source = $('#open-source'), pdf = $('#open-pdf');
  source.removeAttribute('href'); pdf.removeAttribute('href');
  source.hidden = true; pdf.hidden = true;
  const sourceLink = externalLink('', item.url);
  if (sourceLink) { source.href = sourceLink.href; source.hidden = false; }
  const pdfLink = externalLink('', item.pdf_url);
  if (pdfLink) { pdf.href = pdfLink.href; pdf.hidden = false; }
  else if (item.pdf_path) {
    pdf.hidden = false; pdf.textContent = 'Loading PDF…';
    const currentStore = store;
    store.getAsset(item.pdf_path).then(url => {
      if (active?.id === item.id && store === currentStore) { pdf.href = url; pdf.textContent = 'Open PDF'; }
    }).catch(() => {
      if (active?.id === item.id && store === currentStore) { pdf.textContent = 'PDF unavailable'; pdf.title = 'The PDF is missing or unavailable offline.'; }
    });
  }
  if (pdfLink) pdf.textContent = 'Open PDF';
  root.append(byline);
  const tags = text('div', '', 'article-tags');
  for (const value of item.tags || []) {
    const button = text('button', tagLabel(value), 'tag-chip'); button.addEventListener('click', () => filterTag(value)); tags.append(button);
  }
  root.append(tags);
  if (item.summary) {
    const summary = text('section', '', 'article-summary bot-content');
    summary.append(text('div', `Summary · from intake${item.summary_by ? ` · ${item.summary_by}` : ''}`, 'bot-label'), text('p', item.summary));
    root.append(summary);
  } else if (item.lede) root.append(text('p', item.lede, 'article-lede'));
}
function renderImages(item) {
  $('#article-header .article-images')?.remove();
  if ($('#article-body img') || !item.images?.length) return;
  const strip = text('div', '', 'article-images');
  strip.setAttribute('aria-label', 'Article images');
  for (const path of item.images) {
    if (typeof path !== 'string' || !path.trim()) continue;
    const figure = text('figure', '');
    const image = document.createElement('img');
    image.alt = `Image ${strip.childElementCount + 1} for ${item.title}`;
    image.loading = 'lazy'; image.decoding = 'async';
    figure.append(image); strip.append(figure);
    const external = externalLink('', path);
    if (external) image.src = external.href;
    else store.getAsset(path).then(url => { if (image.isConnected) image.src = url; })
      .catch(() => { if (image.isConnected) figure.replaceChildren(text('figcaption', 'Image unavailable offline or missing.')); });
  }
  $('#article-header').append(strip);
}
function articleSlug() {
  const match = location.hash.match(/^#(?:demo&|local&)?article=(.*)$/);
  return match ? decodeURIComponent(match[1]) : '';
}
async function openArticle(id, navigation = 'push', openingTime = null) {
  const item = currentItem(id) || items().find(item => item.slug === id);
  if (!item) { notify('That article is not in this library.'); return; }
  // Keep the open article visible in the list: show the collection it belongs to.
  if (collectionOf(item) !== collection) setCollection(collectionOf(item), false);
  if (navigation !== 'preview') {
    const timestamp = openingTime || now();
    state[item.id] = { ...state[item.id], last_opened_at: timestamp };
    if (item.progress === 'new') setProgress(item.id, 'reading');
    else saveState();
  }
  if (active?.id === item.id && articleReady) {
    if (navigation === 'push') history.pushState(null, '', `#${hashMode()}article=${encodeURIComponent(item.slug)}`);
    updateReaderButtons();
    closeDrawers();
    return;
  }
  flushPosition();
  const version = ++openVersion;
  active = item; articleReady = false; notes = emptyNotes(); bot = '';
  botBox.render('', notes); $('#reader-more').open = false;
  renderHeader(item); renderLibrary(); updateReaderButtons();
  reader.setArticle('', []); $('#article-body').append(text('p', 'Opening article…', 'loading-message'));
  pane.setArticle(null); closeDrawers(); $('#reader-pane').scrollTop = 0;
  $('#reader-position').textContent = `${String(libraryItems.indexOf(libraryItems.find(i => i.id === item.id)) + 1).padStart(2, '0')} / ${String(libraryItems.length).padStart(2, '0')}   ·   THE READING ROOM`;
  const hash = `#${hashMode()}article=${encodeURIComponent(item.slug)}`;
  if (navigation === 'replace') history.replaceState(null, '', hash);
  else if (navigation === 'push' && location.hash !== hash) history.pushState(null, '', hash);
  try {
    const [markdown, savedNotes, summary] = await Promise.all([store.getArticle(item.slug), store.getNotes(item.slug), store.getSummary(item.slug)]);
    if (version !== openVersion) return;
    const content = bodies.get(item.slug) ?? markdown;
    bodies.set(item.slug, content);
    notes = notesCache.get(item.slug) || savedNotes || emptyNotes();
    bot = summaries.get(item.slug) ?? summary;
    notes.long_notes ||= ''; notes.highlights ||= []; notes.links ||= []; notes.hidden_links ||= [];
    notesCache.set(item.slug, structuredClone(notes));
    reader.setArticle(content, notes.highlights);
    renderImages(item);
    pane.setArticle(item, { ...notes, highlights: reader.getHighlights() });
    botBox.render(bot, notes); document.dispatchEvent(new Event('noteschange'));
    const savedPosition = currentItem()?.position || 0;
    if (savedPosition && currentItem()?.progress === 'reading') {
      const paneEl = $('#reader-pane'), bodyEl = $('#article-body');
      const bodyStart = bodyEl.getBoundingClientRect().top - paneEl.getBoundingClientRect().top + paneEl.scrollTop;
      paneEl.scrollTop = Math.max(0, bodyStart + savedPosition * bodyEl.offsetHeight - paneEl.clientHeight);
    }
    document.dispatchEvent(new Event('articlechange'));
    requestAnimationFrame(() => { if (version === openVersion) articleReady = true; });
    renderLibrary(); $('#reading-progress').textContent = `${Math.round(savedPosition * 100)}%`;
  } catch (error) {
    if (version !== openVersion) return;
    $('#article-body').replaceChildren(text('p', error.message, 'loading-message'));
    const retry = text('button', 'Retry opening article'); retry.addEventListener('click', () => openArticle(item.id)); $('#article-body').append(retry);
    handleError(error);
  }
}

async function connect(settings = getSettings()) {
  document.dispatchEvent(new Event('disconnect'));
  const version = ++connectionVersion; ++openVersion; ++searchVersion;
  flushPosition();
  store?.dispose();
  store = new ReadingStore(settings); const currentStore = store;
  autoFinish.clear(); syncedAt = null;
  libraryItems = []; state = {}; active = null;
  bodies = new Map(); searchIndex = new Map(); notesCache = new Map(); summaries = new Map();
  $('#mode-badge').textContent = settings.token ? 'PRIVATE' : settings.local ? 'ON THIS DEVICE' : 'DEMO';
  document.body.classList.toggle('local-library', Boolean(store.local)); showLocalStart(false);
  store.addEventListener('change', event => {
    if (store !== currentStore) return;
    const { status, message } = event.detail;
    $('#sync-status').dataset.status = status;
    if (status === 'synced') { syncedAt = new Date(); updateSyncTime(); }
    else { $('#sync-status').textContent = message; $('#sync-status').title = message; }
  });
  store.addEventListener('state-updated', event => {
    if (store !== currentStore) return;
    state = event.detail.state; renderLibrary(); updateReaderButtons();
  });
  store.addEventListener('notes-updated', event => {
    if (store !== currentStore) return;
    const { slug, notes: merged } = event.detail; notesCache.set(slug, merged);
    if (slug === active?.slug && articleReady) {
      notes = merged; reader.updateHighlights(merged.highlights || []);
      notes.links ||= []; notes.hidden_links ||= [];
      pane.setArticle(active, { ...notes, highlights: reader.getHighlights() }); botBox.render(bot, notes); document.dispatchEvent(new Event('noteschange'));
    }
    renderLibrary();
  });
  store.addEventListener('summary-updated', event => {
    if (store !== currentStore) return;
    summaries.set(event.detail.slug, event.detail.markdown);
    if (event.detail.slug === active?.slug && articleReady) {
      bot = event.detail.markdown; botBox.render(bot, notes); document.dispatchEvent(new Event('noteschange'));
    }
  });
  store.addEventListener('article-updated', event => {
    if (store !== currentStore) return;
    bodies.set(event.detail.slug, event.detail.markdown);
    if (event.detail.slug === active?.slug && articleReady) {
      reader.setArticle(event.detail.markdown, notes.highlights);
      renderImages(active);
      pane.updateMargins(reader.getHighlights());
    }
    if (query) renderLibrary();
  });
  try {
    const initial = await store.init();
    if (version !== connectionVersion) return;
    libraryItems = initial.library; state = initial.state || {};
    fillSources();
    renderLibrary();
    const slug = articleSlug();
    // With no article in the link, reopen the one you were last reading.
    const lastReading = slug ? null : items().filter(item => item.progress === 'reading' && item.last_opened_at)
      .sort((a, b) => Date.parse(b.last_opened_at) - Date.parse(a.last_opened_at))[0];
    const first = libraryItems.find(item => item.slug === slug) || lastReading;
    if (first) await openArticle(first.id, slug ? 'replace' : 'preview');
    else {
      $('#article-header').replaceChildren(text('h1', libraryItems.length ? 'Choose something to read.' : store.local ? 'Your library is empty.' : 'A quiet place to read.'));
      showLocalStart(Boolean(store.local) && !libraryItems.length);
      reader.setArticle(''); pane.setArticle(null); botBox.render('', {}); document.dispatchEvent(new Event('articlechange')); updateReaderButtons();
      showDrawer('library');
    }
    const noteSlugs = await currentStore.getNoteSlugs();
    let index = 0;
    await Promise.all(Array.from({ length: Math.min(4, noteSlugs.length) }, async () => {
      while (index < noteSlugs.length && store === currentStore) {
        const slug = noteSlugs[index++];
        try {
          const data = await currentStore.getNotes(slug);
          if (store === currentStore && !notesCache.has(slug)) notesCache.set(slug, data);
        } catch { /* Sync status reports unavailable remote data. */ }
      }
    }));
    if (store === currentStore) renderLibrary();
  } catch (error) {
    if (version !== connectionVersion) return;
    $('#article-header').replaceChildren(text('h1', 'The library is not available yet.'));
    reader.setArticle('Check your connection settings, or clear the token to use the demo library. Your locally saved notes remain on this device.');
    pane.setArticle(null); updateReaderButtons(); handleError(error);
  }
}

async function disconnect() {
  document.dispatchEvent(new Event('disconnect'));
  ++connectionVersion; ++openVersion; ++searchVersion; clearTimeout(searchTimer);
  flushPosition();
  const previous = store; store = null;
  active = null; articleReady = false; libraryItems = []; state = {}; notes = emptyNotes(); bot = '';
  bodies.clear(); searchIndex.clear(); notesCache.clear(); summaries.clear();
  query = ''; tag = ''; starredOnly = false; progressFilter = ''; withNotes = false; shortOnly = false; sourceFilter = '';
  $('#search').value = ''; $('#search-status').textContent = ''; $('#progress-filter').value = ''; $('#source-filter').value = '';
  reader.close(); reader.setArticle('', []); pane.setArticle(null); botBox.render('', {}); document.dispatchEvent(new Event('articlechange')); $('#article-header').replaceChildren();
  renderLibrary(); updateReaderButtons(); closeDrawers();
  $('#reader-position').textContent = 'THE READING ROOM'; $('#sync-status').textContent = '';
  closeMore(); for (const dismiss of [...notices]) dismiss();
  if (previous) await previous.lock();
}

const access = new VaultAccess({ connect, disconnect, notify });

async function searchBodies(version) {
  const currentStore = store;
  if (!currentStore) return;
  const indexed = await currentStore.getSearchIndex();
  if (version !== searchVersion || store !== currentStore || !query.trim()) return;
  searchIndex = new Map(Object.entries(indexed));
  renderLibrary();
  const pending = libraryItems.filter(item => !bodies.has(item.slug) && !searchIndex.has(item.slug)); let index = 0, failed = 0;
  $('#search-status').textContent = pending.length ? 'Searching article bodies…' : '';
  await Promise.all(Array.from({ length: Math.min(4, pending.length) }, async () => {
    while (index < pending.length && version === searchVersion && query && store === currentStore) {
      const item = pending[index++];
      try { const body = await currentStore.getArticle(item.slug); if (store === currentStore) bodies.set(item.slug, body); }
      catch { failed++; }
      if (version === searchVersion) renderLibrary();
    }
  }));
  if (version === searchVersion) $('#search-status').textContent = failed ? `${failed} bodies unavailable; searching cached text and metadata.` : '';
}
let searchTimer;
$('#search').addEventListener('input', e => {
  query = e.target.value; renderLibrary(); const version = ++searchVersion;
  clearTimeout(searchTimer);
  if (query.trim()) searchTimer = setTimeout(() => {
    void searchBodies(version).catch(error => { if (version === searchVersion) handleError(error); });
  }, 300);
  else $('#search-status').textContent = '';
});
$('#star-filter').addEventListener('click', () => { starredOnly = !starredOnly; renderLibrary(); });
$('#notes-filter').addEventListener('click', () => { withNotes = !withNotes; renderLibrary(); });
$('#short-filter').addEventListener('click', () => { shortOnly = !shortOnly; renderLibrary(); });
$('#progress-filter').addEventListener('change', e => { progressFilter = e.target.value; renderLibrary(); });
$('#source-filter').addEventListener('change', e => { sourceFilter = e.target.value; renderLibrary(); });
$('#tag-filter').addEventListener('click', () => { tag = ''; renderLibrary(); });
$('#lucky-button').addEventListener('click', () => {
  const pick = pickUnread(collectionItems(), active?.id);
  if (pick) void openArticle(pick.id);
  else notify(`Nothing unread left in ${COLLECTIONS[collection]}.`);
});
$('#read-toggle').addEventListener('click', toggleRead);
$('#reader-star').addEventListener('click', () => toggleStar());
$('#let-go').addEventListener('click', () => { $('#reader-more').open = false; chooseProgress(active?.id, 'let_go'); });
function flushPosition() {
  clearTimeout(positionTimer); positionTimer = null;
  if (!pendingPosition || !store) return;
  const { id, position } = pendingPosition; pendingPosition = null;
  if (currentItem(id)?.progress !== 'reading') return;
  state[id] = { ...state[id], position };
  lastPositionSave = Date.now(); saveState();
}
$('#reader-pane').addEventListener('scroll', () => {
  if (!articleReady) return;
  const paneEl = $('#reader-pane'), bodyEl = $('#article-body');
  const bodyStart = bodyEl.getBoundingClientRect().top - paneEl.getBoundingClientRect().top + paneEl.scrollTop;
  const progress = Math.max(0, Math.min(1, (paneEl.scrollTop + paneEl.clientHeight - bodyStart) / Math.max(1, bodyEl.offsetHeight)));
  $('#reading-progress').textContent = `${Math.round(progress * 100)}%`;
  const item = currentItem();
  if (!item) return;
  if (item.progress === 'new' && paneEl.scrollTop > 0) {
    state[item.id] = { ...state[item.id], last_opened_at: now() };
    setProgress(item.id, 'reading');
    item.progress = 'reading';
  }
  const change = paneEl.scrollTop > 0 || progress < .9 ? tracker(item.id).observe(item.progress, progress) : null;
  if (item.progress === 'reading') {
    pendingPosition = { id: item.id, position: progress };
    $('#progress-chip').textContent = `Reading · ${Math.round(progress * 100)}%`;
    if (Date.now() - lastPositionSave >= 750) flushPosition();
    else if (!positionTimer) positionTimer = setTimeout(flushPosition, 750 - (Date.now() - lastPositionSave));
  }
  if (paneEl.scrollTop > 0 && change) {
    flushPosition();
    progressWithUndo(item.id, change.progress, change.message, change.undo);
  }
}, { passive: true });

const drawerMedia = matchMedia('(max-width: 860px)');
const mobile = () => drawerMedia.matches;
function closeMore(restoreFocus = false) {
  $('#more-menu').hidden = true; $('#view-menu').hidden = true;
  $('#more-toggle').setAttribute('aria-expanded', 'false');
  $('#view-toggle').setAttribute('aria-expanded', 'false');
  if (restoreFocus) $('#more-toggle').focus();
}
$('#more-toggle').addEventListener('click', () => {
  const opening = $('#more-menu').hidden;
  closeMore();
  if (opening) {
    closeDrawers(); reader.closeActions(); $('#more-menu').hidden = false;
    $('#more-toggle').setAttribute('aria-expanded', 'true'); $('#view-toggle').focus();
  }
});
$('#view-toggle').addEventListener('click', () => {
  $('#view-menu').hidden = !$('#view-menu').hidden;
  $('#view-toggle').setAttribute('aria-expanded', String(!$('#view-menu').hidden));
});
document.addEventListener('pointerdown', event => {
  const target = event.target.nodeType === Node.ELEMENT_NODE ? event.target : event.target.parentElement;
  if (!target?.closest('.topbar-more')) closeMore();
  document.querySelectorAll('.item-progress-menu[open], #reader-more[open]').forEach(menu => {
    if (!menu.contains(event.target)) menu.open = false;
  });
});
for (const button of document.querySelectorAll('[data-collection]')) {
  button.addEventListener('click', () => {
    setCollection(button.dataset.collection);
    $('#library-scroll').scrollTop = 0;
  });
}
setCollection(collection, false);

// The list overlays the current reading position, including on wide screens.
// Keep the top bar available to switch drawers without focusing a text field.
let returnToNotes = false;
function setDrawer(which) {
  const browsing = which === 'library', writing = which === 'notes';
  document.body.classList.toggle('library-open', browsing);
  document.body.classList.toggle('notes-open', writing);
  $('#drawer-backdrop').hidden = !which;
  $('#library-toggle').setAttribute('aria-expanded', String(browsing));
  $('#library-toggle').setAttribute('aria-label', browsing ? 'Close library' : 'Browse library');
  $('#notes-toggle').setAttribute('aria-expanded', String(writing));
  $('#sidebar').inert = !browsing;
  $('#notes-pane').inert = browsing || (mobile() && !writing);
  $('#notes-resizer').inert = browsing;
  $('#reader-pane').inert = Boolean(which);
}
function showDrawer(which) {
  closeMore();
  if (which === 'notes' && !mobile()) { closeDrawers(); return; }
  if (which === 'library' && document.body.classList.contains('library-open')) return;
  returnToNotes = which === 'library' && document.body.classList.contains('notes-open');
  setDrawer(which);
  $(which === 'library' ? '.drawer-collections [aria-pressed="true"]' : '#notes-close').focus({ preventScroll: true });
}
function closeDrawers() {
  const restoreFocus = document.activeElement?.closest('#sidebar, #notes-pane, #drawer-backdrop');
  returnToNotes = false;
  setDrawer(null);
  if (restoreFocus) $('#reader-pane').focus({ preventScroll: true });
}
function dismissDrawer() {
  if (returnToNotes) { showDrawer('notes'); return; }
  const trigger = document.body.classList.contains('library-open') ? '#library-toggle' : '#notes-toggle';
  closeDrawers();
  $(trigger).focus({ preventScroll: true });
}
for (const which of ['library', 'notes']) {
  $('#' + which + '-toggle').addEventListener('click', () => {
    if (document.body.classList.contains(which + '-open')) dismissDrawer();
    else showDrawer(which);
  });
}
$('#notes-close').addEventListener('click', dismissDrawer);
$('#drawer-backdrop').addEventListener('click', dismissDrawer);
drawerMedia.addEventListener('change', () => { closeDrawers(); closeMore(); });

// Ignore vertical list scrolling, multi-touch and swipes inside editable fields.
let swipeStart;
$('#sidebar').addEventListener('touchstart', event => {
  swipeStart = event.touches.length === 1 && !event.target.closest('input, select, textarea')
    ? event.touches[0] : null;
}, { passive: true });
$('#sidebar').addEventListener('touchend', event => {
  const start = swipeStart;
  swipeStart = null;
  if (!start || !document.body.classList.contains('library-open')) return;
  const end = event.changedTouches[0], dx = start.clientX - end.clientX;
  if (dx > 55 && dx > 1.5 * Math.abs(end.clientY - start.clientY)) dismissDrawer();
}, { passive: true });
$('#sidebar').addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented &&
      !event.target.closest('.item-progress-menu[open]')) {
    event.preventDefault();
    dismissDrawer();
  }
});
// Keep the same passage in sight as text wraps onto a different number of lines.
function setReadingSize(size, preserve = false) {
  const paneEl = $('#reader-pane');
  const top = paneEl.getBoundingClientRect().top;
  const anchor = preserve && paneEl.scrollTop > 0
    ? [...reader.root.querySelectorAll('.source-paragraph')].find(el => el.getBoundingClientRect().bottom > top)
    : null;
  const before = anchor?.getBoundingClientRect().top;
  const buttons = [...document.querySelectorAll('.reading-sizes button')];
  if (!buttons.some(button => button.dataset.size === size)) size = 'normal';
  document.documentElement.dataset.readingSize = size;
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.size === size));
  pane.autogrow();
  const editor = reader.root.querySelector('.note-editor');
  if (editor) fit(editor);
  if (anchor) paneEl.scrollTop += anchor.getBoundingClientRect().top - before;
}
setReadingSize(localStorage.getItem('reading-size'));
$('.reading-sizes').addEventListener('click', event => {
  const button = event.target.closest('button[data-size]');
  if (!button) return;
  setReadingSize(button.dataset.size, true);
  localStorage.setItem('reading-size', button.dataset.size);
});

let theme = localStorage.getItem('reading-theme') || 'dark';
function setTheme() {
  document.documentElement.dataset.theme = theme;
  $('#theme-toggle').textContent = `${theme === 'dark' ? 'Dark' : 'Light'} theme`;
  $('#theme-toggle').setAttribute('aria-label', `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`);
}
setTheme();
$('#theme-toggle').addEventListener('click', () => { theme = theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('reading-theme', theme); setTheme(); });
// The notes pane defaults to 40% of the desktop workspace.
// A width you choose by dragging is kept on this device.
const WIDTH_KEY = 'reading-notes-width-v2';
let width = Number(localStorage.getItem(WIDTH_KEY)) || 0;
function setWidth(value) { width = Math.max(22, Math.min(55, value)); document.documentElement.style.setProperty('--notes-width', `${width}vw`); $('#notes-resizer').setAttribute('aria-valuenow', String(Math.round(width))); }
function currentWidth() { return width || $('#notes-pane').getBoundingClientRect().width / innerWidth * 100 || 40; }
if (width) setWidth(width); else $('#notes-resizer').setAttribute('aria-valuenow', '40');
$('#notes-resizer').addEventListener('pointerdown', e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); document.body.classList.add('resizing'); });
$('#notes-resizer').addEventListener('pointermove', e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth((innerWidth - e.clientX) / innerWidth * 100); });
function endResize() { document.body.classList.remove('resizing'); if (width) localStorage.setItem(WIDTH_KEY, String(width)); }
$('#notes-resizer').addEventListener('pointerup', endResize); $('#notes-resizer').addEventListener('pointercancel', endResize);
$('#notes-resizer').addEventListener('keydown', e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setWidth(currentWidth() + (e.key === 'ArrowLeft' ? 1 : -1)); endResize(); } });

function showSettings() {
  closeMore(); $('#advanced-connection').open = false;
  const settings = getSettings();
  for (const key of ['owner', 'repo', 'branch', 'token']) $('#settings-form').elements[key].value = settings[key] || '';
  access.renderSecurity();
  const currentStore = store;
  $('#export-pre-v2').hidden = true;
  if (currentStore) persist(currentStore.getPreV2Backup().then(raw => {
    if (store === currentStore) $('#export-pre-v2').hidden = raw === null;
  }));
  $('#connection-result').textContent = ''; $('#settings-dialog').showModal(); placeToasts();
}
function formSettings() { return Object.fromEntries(['owner', 'repo', 'branch', 'token'].map(key => [key, $('#settings-form').elements[key].value.trim()])); }
$('#settings-open').addEventListener('click', showSettings);
function showHelp() { closeMore(); $('#help-dialog').showModal(); placeToasts(); }
$('#help-open').addEventListener('click', showHelp);
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
document.querySelectorAll('dialog').forEach(dialog => {
  dialog.addEventListener('close', placeToasts);
  dialog.addEventListener('click', event => {
    const rect = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) dialog.close();
  });
});
$('#test-connection').addEventListener('click', async e => {
  e.target.disabled = true; e.target.textContent = 'Testing…';
  const test = new ReadingStore(formSettings());
  try { const result = await test.testConnection(); notify(result.message); }
  catch (error) { handleError(error); }
  finally { test.dispose(); e.target.disabled = false; e.target.textContent = 'Test connection'; }
});
$('#settings-form').addEventListener('submit', async e => {
  e.preventDefault();
  const settings = formSettings();
  if (settings.token && !settings.owner) { $('#connection-result').textContent = 'Enter the GitHub owner for this private repository.'; return; }
  if (access.unlocked) await access.leaveVault();
  else await store?.flush().catch(handleError);
  saveSettings(settings); $('#settings-form').elements.token.value = ''; $('#settings-dialog').close(); await connect(settings);
});
$('#export-data').addEventListener('click', async e => {
  e.target.disabled = true;
  if (store?.local) {
    // A library on this device has no other copy: export everything, articles included.
    try {
      const data = await store.exportLibrary(); const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = `reading-library-${new Date().toISOString().slice(0, 10)}.json`;
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(`Whole library exported: ${data.library.length} articles with your highlights and notes. Drop this file into the app to restore it.`);
    } catch (error) { handleError(error); }
    finally { e.target.disabled = false; }
    return;
  }
  try {
    const data = await store.exportData(); const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url;
    link.download = `reading-backup-${data.complete ? '' : 'PARTIAL-'}${new Date().toISOString().slice(0, 10)}.json`;
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(data.complete
      ? 'Complete backup exported without the connection token.'
      : `Partial backup exported: cached notes are safe, but remote data was unavailable. Reconnect and export again. ${data.warnings.join(' ')}`);
  } catch (error) { handleError(error); }
  finally { e.target.disabled = false; }
});
$('#export-pre-v2').addEventListener('click', async () => {
  try {
    const raw = await store.getPreV2Backup();
    if (raw === null) { notify('No pre-v2 backup on this device.'); return; }
    const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'reading-pre-v2-state.json';
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { handleError(error); }
});
$('#import-data').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  if (store?.local) { await addLibraryFile(file); e.target.value = ''; return; }
  try { await store.importData(JSON.parse(await file.text())); notify('Backup merged and saved locally.'); }
  catch (error) { notify(`Import failed: ${error.message}`); }
  e.target.value = '';
});
// A library on this device fills from library files: choose one, or drop it anywhere on the page.
const hashMode = () => store?.local ? 'local&' : store?.demo ? 'demo&' : '';
function showLocalStart(visible) { $('#local-start').hidden = !visible; if (visible) $('#article-body').replaceChildren(); }
async function addLibraryFile(file) {
  const currentStore = store;
  if (!currentStore?.local) return;
  try {
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw new Error(`${file.name} isn't a JSON library file.`); }
    const result = await currentStore.importLibrary(data);
    if (store !== currentStore) return;
    libraryItems = result.library; fillSources(); renderLibrary();
    if (libraryItems.length) showLocalStart(false);
    if (!active && libraryItems.length) $('#article-header').replaceChildren(text('h1', 'Choose something to read.'));
    const parts = [result.added && `${result.added} new`, result.updated && `${result.updated} updated`].filter(Boolean);
    notify(parts.length ? `Library file added: ${parts.join(', ')}.` : 'Backup merged into this library.');
    if (result.added) showDrawer('library');
  } catch (error) { notify(`Couldn't add ${file.name}: ${error.message}`); }
}
document.querySelectorAll('[data-library-file]').forEach(input => input.addEventListener('change', async () => {
  for (const file of input.files) await addLibraryFile(file);
  input.value = '';
}));
window.addEventListener('dragover', event => {
  if (store?.local && [...(event.dataTransfer?.types || [])].includes('Files')) { event.preventDefault(); document.body.classList.add('file-drop'); }
});
window.addEventListener('dragleave', event => { if (!event.relatedTarget) document.body.classList.remove('file-drop'); });
window.addEventListener('drop', async event => {
  document.body.classList.remove('file-drop');
  if (!store?.local || !event.dataTransfer?.files?.length) return;
  event.preventDefault();
  for (const file of event.dataTransfer.files) if (/\.json$/i.test(file.name) || file.type === 'application/json') await addLibraryFile(file);
});
function closeArticle(navigation = 'push') {
  flushPosition();
  ++openVersion; active = null; articleReady = false; notes = emptyNotes(); bot = '';
  reader.close(); reader.setArticle('', []); pane.setArticle(null); botBox.render('', {}); document.dispatchEvent(new Event('articlechange')); $('#reader-more').open = false;
  $('#article-header').replaceChildren(text('h1', 'Choose something to read.'));
  $('#reader-position').textContent = 'THE READING ROOM'; $('#reading-progress').textContent = '';
  if (navigation === 'push') history.pushState(null, '', store?.local ? '#local' : store?.demo ? '#demo' : location.pathname + location.search);
  renderLibrary(); updateReaderButtons();
  showDrawer('library');
}
document.addEventListener('keydown', e => {
  if (access.blocked || access.busy || e.defaultPrevented || e.isComposing) return;
  const editing = e.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]');
  if (editing || e.ctrlKey || e.metaKey) return;
  if (e.altKey) return;
  if (e.key === 'Escape') {
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault();
    if (!$('#more-menu').hidden) { closeMore(true); return; }
    if ($('#reader-more').open) { $('#reader-more').open = false; return; }
    const progressMenus = document.querySelectorAll('.item-progress-menu[open]');
    if (progressMenus.length) { progressMenus.forEach(menu => { menu.open = false; }); return; }
    if (!$('#selection-actions').hidden) { reader.closeActions(); return; }
    if (document.body.matches('.library-open, .notes-open')) { dismissDrawer(); return; }
    if (reader.active) { reader.close(); return; }
    if (active) closeArticle();
    return;
  }
  if (document.querySelector('dialog[open]') || !$('#more-menu').hidden) return;
  const move = delta => {
    showDrawer('library');
    library.move(delta);
  };
  const actions = {
    j: () => move(1), k: () => move(-1), r: toggleRead, s: () => toggleStar(),
    h: () => reader.highlight(), n: () => { showDrawer('notes'); pane.focus(); },
    '/': () => { showDrawer('library'); $('#search').focus(); }, '?': showHelp
  };
  if (e.key === 'Enter' && (!e.target.closest('button,a,summary') || e.target.matches('.library-title'))) {
    e.preventDefault();
    library.openFocused();
  } else if (actions[e.key]) { e.preventDefault(); actions[e.key](); }
});
function restoreArticle() {
  if (access.blocked || !store) return;
  if (!/^#(?:demo&|local&)?article=/.test(location.hash)) {
    if (active && (!location.hash || /^#(?:demo|local)?$/.test(location.hash))) closeArticle('restore');
    return;
  }
  try {
    const slug = articleSlug();
    if (active?.slug !== slug) void openArticle(slug, 'restore');
  } catch { notify('Invalid article link.'); }
}
window.addEventListener('popstate', restoreArticle);
window.addEventListener('hashchange', restoreArticle);
window.addEventListener('blur', () => { flushPosition(); if (store) persist(store.flush()); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && store) { flushPosition(); persist(store.flush()); }
  else refreshOpenNotes();
});
// Pick up notes written on another device: on returning to the app, and every 30 s while it's open.
// Skipped for 5 s after you type here, so text never shifts under your cursor.
function refreshOpenNotes() {
  if (!store || !active || !articleReady || document.hidden || Date.now() - lastNoteEditAt < 5000) return;
  void store.refreshNotes(active.slug);
}
window.addEventListener('focus', () => {
  refreshOpenNotes();
  if (store && active && articleReady && !document.hidden) persist(store.getSummary(active.slug));
});
setInterval(refreshOpenNotes, 30000);
window.addEventListener('online', () => { if (store) persist(store.flush()); });
setupAnnotations({reader, pane, notify});
setupFlow({reader, pane, getActive:()=>active, open:openArticle});
setupDiscovery({getItems:items, getAllNotes:allWriting, open:openWriting, notify});
closeDrawers(); void access.start();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => { /* The app still works when service workers are disabled. */ });
