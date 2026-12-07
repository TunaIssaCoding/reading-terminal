import { fit, trackEditor, revealEditor } from './editor.js';

const modes = {
  expanded: ['Expanded', 'Read your notes alongside the text.'],
  collapsed: ['Collapsed', 'An amber dot marks a note. Tap the passage to open or close it.'],
  clean: ['Clean', 'Read without annotations. Your highlights and thoughts remain in Notes.']
};
const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function element(tag, cls, text) {
  const el = document.createElement(tag);
  el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function button(cls, text, action) {
  const el = element('button', cls, text);
  el.type = 'button';
  el.addEventListener('click', action);
  return el;
}

function stamp(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return element('span', 'thought-date', 'Original thought');
  const label = element('time', 'thought-date', dateFormat.format(date));
  label.dateTime = date.toISOString();
  return label;
}

function setupPicker(reader) {
  const picker = element('div', 'annotation-picker');
  picker.id = 'annotation-picker';
  picker.append(element('div', 'view-label', 'Annotations'));
  const group = element('div', 'annotation-modes');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Annotations');
  const hint = element('p', 'annotation-hint');
  const key = 'reading-annotation-mode';
  function apply(mode) {
    reader.root.dataset.annotations = mode;
    for (const option of group.children) option.setAttribute('aria-pressed', String(option.dataset.annotationMode === mode));
    hint.textContent = modes[mode][1];
  }
  for (const [mode, [label]] of Object.entries(modes)) {
    const option = button('', label, () => {
      // Keep the first visible passage in place when notes above it expand or collapse.
      const pane = reader.root.closest('main');
      const top = pane.getBoundingClientRect().top;
      const anchor = reader.lines.find(line => line.source.getBoundingClientRect().bottom > top)?.source;
      const before = anchor?.getBoundingClientRect().top;
      reader.folded?.clear();
      apply(mode);
      reader.close();
      if (anchor) pane.scrollTop += anchor.getBoundingClientRect().top - before;
      try { localStorage.setItem(key, mode); } catch { /* Keep the session choice. */ }
    });
    option.dataset.annotationMode = mode;
    group.append(option);
  }
  picker.append(group, hint);
  document.querySelector('#view-menu .reading-sizes').after(picker);
  let saved;
  try { saved = localStorage.getItem(key); } catch { /* Storage may be disabled. */ }
  apply(Object.hasOwn(modes, saved) ? saved : 'collapsed');
}

export function setupAnnotations({ reader, pane, notify }) {
  setupPicker(reader);
  // Drafts survive reflow and switching between passages, but never outlive the article.
  const drafts = new Map();

  function markNotes() {
    const last = new Map();
    for (const mark of reader.root.querySelectorAll('mark[data-highlight]')) {
      mark.classList.remove('has-thought');
      last.set(mark.dataset.highlight, mark);
    }
    for (const item of reader.highlights) {
      if (item.note?.trim() || item.thoughts?.length) last.get(item.id)?.classList.add('has-thought');
    }
  }

  function compose(id, inline, thread, opener) {
    const form = element('form', 'thought-form');
    const input = element('textarea', 'thought-input');
    input.rows = 2;
    input.placeholder = 'What do you think now?';
    input.setAttribute('aria-label', 'New thought');
    input.value = drafts.get(id)?.text || '';
    input.dataset.id = id;
    trackEditor(input);
    const save = element('button', 'thought-save', 'Save thought');
    save.type = 'submit';
    const update = () => {
      drafts.set(id, { inline, text: input.value });
      save.disabled = !input.value.trim();
      fit(input);
    };
    input.addEventListener('input', update);
    function dismiss() {
      drafts.delete(id);
      form.remove();
      opener.hidden = false;
      opener.focus({ preventScroll: true });
    }
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      const item = reader.highlights.find(h => h.id === id && !h.deleted);
      if (!item) { notify('This highlight is no longer available.'); return; }
      const date = new Date().toISOString();
      (item.thoughts ||= []).push({ id: crypto.randomUUID(), date, text });
      item.updated_at = date;
      drafts.delete(id);
      reader.changed();
      reader.renderNotes();
      const host = inline ? reader.root.querySelector(`.note-block[data-id="${CSS.escape(id)}"]`)
        : pane.margins.querySelector(`[data-highlight-id="${CSS.escape(id)}"]`);
      const next = host?.querySelector('.thought-add');
      next?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: 'nearest' });
    });
    form.append(input, save, button('thought-cancel', 'Cancel', dismiss));
    thread.append(form);
    opener.hidden = true;
    update();
    return input;
  }

  function appendThread(container, item, inline) {
    const entries = item.thoughts || [];
    const original = container.querySelector('.note-text, .note-editor, .margin-note-text');
    const hasOriginal = !!item.note?.trim();
    if (!entries.length && !hasOriginal && !(inline && reader.active === item.id)) return;
    const thread = element('span', 'thought-thread');
    if (entries.length && hasOriginal && original) original.before(stamp(item.created_at || item.updated_at));
    for (const entry of entries) {
      const row = element('span', 'thought-entry');
      if (entries.length + Number(hasOriginal) > 1) row.append(stamp(entry.date));
      row.append(element('span', 'thought-body', entry.text));
      thread.append(row);
    }
    const add = button('thought-add', '+ Add thought', () => {
      const input = compose(item.id, inline, thread, add);
      input.focus({ preventScroll: true });
      revealEditor(input);
    });
    thread.append(add);
    container.append(thread);
    if (drafts.get(item.id)?.inline === inline) compose(item.id, inline, thread, add);
  }

  function notePresenceChanged(editor, item) {
    markNotes();
    if (!item.thoughts?.length) return;
    // Update date labels without replacing the focused editor or disturbing its caret.
    const block = editor.closest('.note-block');
    block.querySelector(':scope > .thought-date')?.remove();
    if (item.note.trim()) editor.before(stamp(item.created_at || item.updated_at));
    if (item.thoughts.length === 1) {
      const row = block.querySelector('.thought-entry');
      row.querySelector('.thought-date')?.remove();
      if (item.note.trim()) row.prepend(stamp(item.thoughts[0].date));
    }
  }

  reader.annotations = { markNotes, appendThread, notePresenceChanged, clearDrafts: () => drafts.clear() };
  pane.annotations = { appendThread };
}
