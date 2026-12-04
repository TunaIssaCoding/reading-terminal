const EPOCH = '1970-01-01T00:00:00.000Z';
const PROGRESS = new Set(['new', 'reading', 'finished', 'let_go']);
const LEGACY_FIELDS = new Set(['status', 'status_changed_at', 'status_updated_at', 'status_changed_at_updated_at', 'commented_from', 'commented_from_updated_at']);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const safeKey = key => !['__proto__', 'constructor', 'prototype'].includes(key);

/** The top-bar collections. A record's `collection` field wins; otherwise its source_type decides. */
export const COLLECTIONS = Object.freeze({ library: 'Library', papers: 'Papers', books: 'Books & textbooks' });
export function collectionOf(record = {}) {
  const named = String(record.collection || '').toLowerCase();
  if (Object.hasOwn(COLLECTIONS, named)) return named;
  const type = String(record.source_type || '').toLowerCase();
  if (type === 'paper') return 'papers';
  if (type === 'book' || type === 'textbook') return 'books';
  return 'library';
}

/** Bot metadata stays read-only; missing summaries are supplied by the reader's lede. */
export function libraryFields(record) {
  const fields = { ...record };
  fields.added_at = record.added_at || record.created_at || '';
  fields.read_minutes = Number.isFinite(record.read_minutes) ? record.read_minutes : Math.ceil((Number.isFinite(record.words) ? record.words : 0) / 230);
  fields.source_label = record.source_label || record.source_type || '';
  return fields;
}

const NAME_TOKEN = /^[A-Za-z][A-Za-z.'’\-]*$/;
const SURNAME_PARTICLE = /^(van|von|der|den|de|da|del|della|di|ter|ten|le|la|du|des|st|st\.)$/i;

function looksLikePersonName(part) {
  const words = String(part || '').trim().split(/\s+/);
  if (words.length < 2 || words.length > 6) return false;
  return words.every(word => NAME_TOKEN.test(word));
}

/** Split a source_label into author names when the whole string looks like a list of people. */
function parseAuthorList(label) {
  const value = String(label || '').trim();
  if (!value) return null;
  const parts = value.split(/\s*,\s*and\s+|\s*,\s*&\s+|\s*,\s+|\s+and\s+|\s+&\s+/i)
    .map(part => part.trim()).filter(Boolean);
  if (!parts.length || !parts.every(looksLikePersonName)) return null;
  return parts;
}

function surnameOf(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  let start = words.length - 1;
  while (start > 0 && SURNAME_PARTICLE.test(words[start - 1])) start -= 1;
  return words.slice(start).join(' ');
}

/** Papers are identified by source_type or collection, independently of collectionOf(). */
export function isPaper(record = {}) {
  return String(record.source_type || '').toLowerCase() === 'paper'
    || String(record.collection || '').toLowerCase() === 'papers';
}

/** Display-only: shorten a long author-list source_label to 'Surname et al.' */
export function displaySourceLabel(label, record) {
  const value = String(label || '');
  if (record && !isPaper(record)) return value;
  const authors = parseAuthorList(value);
  if (authors && authors.length > 2) return `${surnameOf(authors[0])} et al.`;
  return value;
}

/** Article kicker text. Papers keep author names in normal case; other sources stay uppercase. */
export function articleKicker(item = {}) {
  const source = displaySourceLabel(item.source_label || item.source_type || 'ESSAY', item);
  const line = `${source} / ${item.read_minutes} MIN READ`;
  return isPaper(item) ? line : line.toUpperCase();
}

/** Read sparse state without materializing untouched library records. */
export function effectiveState(record = {}, entry = {}, time = EPOCH) {
  const legacy = { ...record, ...entry };
  if (Object.hasOwn(entry, 'status')) legacy.commented_from = entry.commented_from;
  const progress = PROGRESS.has(legacy.progress) ? legacy.progress
    : legacy.status === 'read' ? 'finished' : legacy.status === 'commented'
      ? legacy.commented_from === 'unread' ? 'reading' : 'finished' : 'new';
  return {
    progress,
    position: Number.isFinite(legacy.position) ? legacy.position : 0,
    starred: typeof legacy.starred === 'boolean' ? legacy.starred : false,
    triaged_at: PROGRESS.has(legacy.progress) ? legacy.triaged_at || null : progress === 'new' ? null : time,
    progress_changed_at: legacy.progress_changed_at || legacy.status_changed_at || legacy.updated_at || time,
    last_opened_at: legacy.last_opened_at || null,
  };
}

/** Convert legacy user state once, without mutating user or bot data. */
export function migrateState(input, library = [], time = EPOCH) {
  if (input != null && !object(input)) throw new Error('Invalid user state: expected an object keyed by article id.');
  const source = input || {};
  const state = structuredClone(source);
  const entries = Object.entries(source);
  for (const [id, entry] of entries) {
    if (!safeKey(id) || !id || !object(entry)) throw new Error('Invalid article state entry.');
  }
  // New arrivals need no state write. Only non-default library legacy values
  // need materializing during the initial cutover, never on all-v2 loads.
  const allV2 = entries.length > 0 && entries.every(([, entry]) => PROGRESS.has(entry.progress));
  const records = new Map(library.map(record => [String(record.id || record.slug), record]));
  if (!allV2) for (const [id, record] of records) {
    const nonDefault = (record.status != null && record.status !== 'unread') || record.starred === true;
    if (safeKey(id) && !Object.hasOwn(state, id) && !PROGRESS.has(record.progress) && nonDefault) state[id] = {};
  }
  let changed = false;
  for (const [id, entry] of Object.entries(state)) {
    if (PROGRESS.has(entry.progress)) {
      for (const field of LEGACY_FIELDS) {
        if (Object.hasOwn(entry, field)) { delete entry[field]; changed = true; }
        if (object(entry._timestamps) && Object.hasOwn(entry._timestamps, field)) {
          delete entry._timestamps[field];
          changed = true;
        }
      }
      continue;
    }
    const record = records.get(id) || {};
    const current = effectiveState(record, entry, time);
    const timestamps = object(entry._timestamps) ? { ...entry._timestamps } : {};
    for (const field of LEGACY_FIELDS) { delete entry[field]; delete timestamps[field]; }
    const changedAt = current.progress_changed_at;
    Object.assign(entry, current, { _timestamps: timestamps });
    for (const field of ['progress', 'position', 'starred', 'triaged_at', 'progress_changed_at', 'last_opened_at']) {
      timestamps[field] ||= field === 'progress' || field === 'progress_changed_at' ? changedAt : time;
    }
    changed = true;
  }
  return { state, changed };
}

/** Post-boundary arrivals are untriaged; the older pile also requires new progress. */
export function splitArrivals(items, state = {}, arrivals_since) {
  const arrivals = [];
  const pile = [];
  const threshold = Date.parse(arrivals_since);
  for (const item of items) {
    const current = effectiveState(item, state[item.id || item.slug]);
    const added = Date.parse(libraryFields(item).added_at);
    if (current.triaged_at || !Number.isFinite(added) || !Number.isFinite(threshold)) continue;
    if (added >= threshold) arrivals.push(item);
    else if (current.progress === 'new') pile.push(item);
  }
  return { arrivals, pile };
}

/** Feeling lucky: a random article you haven't started (progress New), never the one already open. */
export function pickUnread(items, excludeId = null, random = Math.random) {
  const pool = items.filter(item => item.progress === 'new' && String(item.id) !== String(excludeId));
  return pool.length ? pool[Math.floor(random() * pool.length)] : null;
}
