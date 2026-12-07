import { fit, trackEditor, revealEditor } from './editor.js';

function element(tag, cls, text) {
  const el = document.createElement(tag);
  el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

function button(cls, text, action) {
  const el = element('button', cls, text);
  el.type = 'button';
  el.addEventListener('click', action);
  return el;
}

const modes = [['expanded', 'Expanded'], ['collapsed', 'Collapsed'], ['clean', 'Clean']];
const format = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
function stamp(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return element('span', 'thought-date', 'Original thought');
  const label = element('time', 'thought-date', format.format(date));
  label.dateTime = date.toISOString();
  return label;
}

export function setupAnnotations(ctx) {
  const { reader, pane } = ctx;
  const silent = () => ctx.enabled(1);
  const history = id => ctx.enabled(4) ? ctx.data.history?.[id] || [] : [];
  const hasHistory = id => history(id).length > 0;
  const drafts = new Map();
  const opened = new Map();
  const picker = element('div', 'annotation-picker');
  picker.id = 'annotation-picker';
  picker.append(element('div', 'view-label', 'Annotations'));
  const group = element('div', 'annotation-modes');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Annotations');
  const hint = element('p', 'annotation-hint');
  for (const [value, label] of modes) {
    const option = button('', label, () => {
      reader.close();
      ctx.data.annotationMode = value;
      ctx.persist();
      sync();
    });
    option.dataset.annotationMode = value;
    group.append(option);
  }
  picker.append(group, hint);
  document.querySelector('#view-menu .reading-sizes').after(picker);

  function updateMode() {
    picker.hidden = !ctx.enabled(3);
    const mode = picker.hidden ? 'expanded' : ctx.data.annotationMode || 'collapsed';
    reader.root.dataset.annotations = mode;
    reader.root.classList.toggle('silent-highlights', silent());
    for (const option of group.children) option.setAttribute('aria-pressed', String(option.dataset.annotationMode === mode));
    hint.textContent = {
      expanded: 'Read your notes alongside the text.',
      collapsed: 'An amber dot marks a note. Tap the passage to open it.',
      clean: 'Read the original text. Your highlights and notes remain in Notes.'
    }[mode];
  }

  function composer(id, container, opener) {
    const form = element('form', 'thought-form');
    const input = element('textarea', 'thought-input');
    input.rows = 2;
    input.placeholder = 'What do you think now?';
    input.setAttribute('aria-label', 'New thought');
    input.value = drafts.get(id) || '';
    input.dataset.id = id;
    trackEditor(input);
    const save = element('button', 'thought-save', 'Save thought');
    save.type = 'submit';
    save.disabled = !input.value.trim();
    input.addEventListener('input', () => {
      drafts.set(id, input.value);
      save.disabled = !input.value.trim();
      fit(input);
    });
    const dismiss = () => {
      opened.delete(id);
      drafts.delete(id);
      form.remove();
      opener.hidden = false;
      opener.focus({ preventScroll: true });
    };
    const cancel = button('thought-cancel', 'Cancel', dismiss);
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
      const host = container.closest('.note-block, .margin-note');
      ctx.data.history ||= {};
      (ctx.data.history[id] ||= []).push({ date: new Date().toISOString(), text });
      opened.delete(id);
      drafts.delete(id);
      ctx.persist();
      decorateReader();
      decorateMargins();
      const next = host.querySelector('.thought-add');
      next?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: 'nearest' });
    });
    form.append(input, save, cancel);
    container.append(form);
    opener.hidden = true;
    fit(input);
    return input;
  }

  function decorate(container, item, inline) {
    container.querySelectorAll(':scope > .thought-date, :scope > .thought-thread, :scope > .silent-tools').forEach(el => el.remove());
    const editing = inline && reader.active === item.id;
    if (editing && (silent() || ctx.enabled(3))) {
      const tools = element('span', 'silent-tools');
      if (silent()) tools.append(button('', 'Copy passage', async () => {
        try { await navigator.clipboard.writeText(item.quote); ctx.notify('Passage copied.'); }
        catch { ctx.notify('Use your browser’s Copy command.'); }
      }));
      tools.append(button('', 'Done', () => reader.close()));
      container.append(tools);
    }
    if (!ctx.enabled(4)) return;
    const entries = history(item.id);
    const original = container.querySelector('.note-text, .note-editor, .margin-note-text');
    const hasOriginal = !!item.note?.trim();
    if (original && entries.length && hasOriginal) original.before(stamp(item.created_at || item.updated_at));
    if (!entries.length && !hasOriginal && !editing) return;
    const thread = element('span', 'thought-thread');
    for (const entry of entries) {
      const row = element('span', 'thought-entry');
      if (entries.length + Number(hasOriginal) > 1) row.append(stamp(entry.date));
      row.append(element('span', 'thought-body', entry.text));
      thread.append(row);
    }
    const add = button('thought-add', '+ Add thought', () => {
      opened.set(item.id, inline);
      const input = composer(item.id, thread, add);
      input.focus({ preventScroll: true });
      revealEditor(input);
    });
    thread.append(add);
    if (inline) container.append(thread);
    else container.querySelector('.margin-send-button').before(thread);
    if (opened.get(item.id) === inline) composer(item.id, thread, add);
  }

  function decorateReader() {
    const items = new Map(reader.highlights.map(h => [h.id, h]));
    for (const block of reader.root.querySelectorAll('.note-block')) {
      const item = items.get(block.dataset.id);
      if (!item) continue;
      block.classList.toggle('annotation-open', reader.active === item.id);
      decorate(block, item, true);
    }
    const last = new Map();
    for (const mark of reader.root.querySelectorAll('mark[data-highlight]')) {
      mark.classList.remove('has-thought');
      last.set(mark.dataset.highlight, mark);
    }
    for (const [id, mark] of last) {
      if (items.get(id)?.note?.trim() || hasHistory(id)) mark.classList.add('has-thought');
    }
  }

  function decorateMargins() {
    const items = new Map(reader.highlights.map(h => [h.id, h]));
    for (const entry of pane.margins.querySelectorAll('.margin-note')) {
      const item = items.get(entry.dataset.highlightId);
      if (item) decorate(entry, item, false);
    }
  }

  reader.annotations = { silent, hasHistory, decorateReader };
  new MutationObserver(decorateMargins).observe(pane.margins, { childList: true });
  let signature;
  function sync() {
    updateMode();
    const current = JSON.stringify([silent(), ctx.enabled(3), ctx.enabled(4), ctx.data.history]);
    if (signature !== current) {
      signature = current;
      if (reader.anchors) reader.renderNotes(reader.caret());
      decorateMargins();
    }
  }
  document.addEventListener('previewchange', sync);
  ctx.onArticle(() => { sync(); decorateMargins(); });
  sync();
}
