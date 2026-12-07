import { fit, trackEditor } from './editor.js';
let nextPaneId = 0;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function position(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : Infinity;
}

function highlightStart(highlight) {
  return position(highlight.start ?? highlight.start_offset ?? highlight.anchor?.start ?? highlight.anchor?.offset);
}

export class NotesPane {
  constructor({ root, getItem, onChange, onOpen, onRemoveLink, onJump, onDelete, notify }) {
    this.root = root;
    this.getItem = getItem;
    this.onRemoveLink = onRemoveLink;
    this.onDelete = onDelete;
    this.onChange = onChange;
    this.onOpen = onOpen;
    this.onJump = onJump;
    this.notify = notify;
    this.articleId = null;
    const id = `long-notes-${++nextPaneId}`;
    const editorSection = element('section', 'long-notes-section');
    const heading = element('h2', 'notes-section-heading');
    const label = element('label', '', 'Reflections');
    label.htmlFor = id;
    heading.append(label);
    this.textarea = element('textarea', 'long-notes-editor');
    trackEditor(this.textarea);
    this.textarea.id = id;
    this.textarea.rows = 12;
    this.textarea.placeholder = 'Your thoughts, questions, and connections…';
    this.textarea.disabled = true;
    this.textarea.spellcheck = true;
    const hint = element('p', 'notes-editor-hint', 'Markdown supported.');
    hint.id = `${id}-hint`;
    this.textarea.setAttribute('aria-describedby', hint.id);
    editorSection.append(heading, this.textarea, hint);
    const divider = element('hr', 'notes-divider');
    const marginSection = element('section', 'margin-notes-section');
    const marginHeading = element('h2', 'notes-section-heading', 'Highlights');
    marginHeading.id = `${id}-margins`;
    marginSection.setAttribute('aria-labelledby', marginHeading.id);
    marginSection.append(marginHeading, element('p', 'notes-section-hint', 'In reading order. Select a quote to return to it.'));
    this.margins = element('div', 'margin-notes-list');
    marginSection.append(this.margins);
    const linksSection = element('section', 'kept-links-section');
    const linksHeading = element('h2', 'notes-section-heading', 'Kept links');
    linksHeading.id = `${id}-links`;
    linksSection.setAttribute('aria-labelledby', linksHeading.id);
    this.links = element('div', 'kept-links-list');
    linksSection.append(linksHeading, this.links);
    root.replaceChildren(editorSection, divider, marginSection, linksSection);

    this.textarea.addEventListener('input', event => {
      this.autogrow();
      if (event.isComposing) return;
      this.onChange?.(this.textarea.value);
    });
    let previousWidth = 0;
    this.resize = new ResizeObserver(entries => {
      const width = entries[0].contentRect.width;
      if (width === previousWidth) return;
      previousWidth = width; requestAnimationFrame(() => this.autogrow());
    });
    this.resize.observe(this.textarea);
    document.fonts?.ready.then(() => this.autogrow());
    root.addEventListener('click', event => {
      const target = event.target.nodeType === Node.ELEMENT_NODE ? event.target : event.target.parentElement;
      const link = target?.closest('a[data-article]');
      if (!event.defaultPrevented && link && this.links.contains(link)) {
        event.preventDefault();
        this.onOpen?.(link.dataset.article);
      }
    });
    this.updateMargins([]);
    this.updateLinks([]);
  }

  autogrow() { fit(this.textarea); }

  setArticle(item, notes = {}) {
    const articleId = item ? String(item.id ?? item.slug) : null;
    this.articleId = articleId;
    this.textarea.disabled = !item;
    const value = String(notes?.long_notes ?? '');
    if (this.textarea.value !== value) this.textarea.value = value;
    this.autogrow();
    this.textarea.setAttribute('aria-label', item ? `Reflections for ${item.title || 'this article'}` : 'Reflections');
    this.updateMargins(notes?.highlights || []);
    this.updateLinks(notes?.links || []);
  }

  updateMargins(highlights = []) {
    const notes = highlights.filter(highlight => !highlight.deleted).map((highlight, index) => ({ highlight, index }));
    notes.sort((a, b) => {
      const paragraphA = position(a.highlight.para ?? a.highlight.anchor?.para);
      const paragraphB = position(b.highlight.para ?? b.highlight.anchor?.para);
      if (paragraphA !== paragraphB) return paragraphA < paragraphB ? -1 : 1;
      const startA = highlightStart(a.highlight);
      const startB = highlightStart(b.highlight);
      return startA !== startB ? (startA < startB ? -1 : 1) : a.index - b.index;
    });
    const fragment = document.createDocumentFragment();
    if (!notes.length) fragment.append(element('p', 'empty-state margin-notes-empty', 'Your highlights and their notes will appear here.'));
    for (const { highlight } of notes) {
      const entry = element('article', 'margin-note');
      entry.dataset.highlightId = String(highlight.id || '');
      const quote = element('blockquote', 'margin-note-quote');
      const jump = element('button', 'margin-quote-jump', String(highlight.quote || ''));
      jump.type = 'button';
      jump.disabled = !highlight.id;
      jump.addEventListener('click', () => this.onJump?.(highlight.id));
      quote.append(jump);
      const note = String(highlight.note || '').trim() ? element('p', 'margin-note-text', String(highlight.note)) : null;
      entry.append(quote);
      if (note) entry.append(note);
      this.annotations?.appendThread(entry, highlight, false);
      const remove = element('button', 'margin-delete', 'Delete highlight');
      remove.type = 'button';
      remove.disabled = !highlight.id || !this.onDelete;
      remove.addEventListener('click', () => this.onDelete(structuredClone(highlight)));
      entry.append(remove);
      fragment.append(entry);
    }
    this.margins.replaceChildren(fragment);
  }

  updateLinks(links = []) {
    const fragment = document.createDocumentFragment();
    const seen = new Set();
    for (const link of links) {
      if (!link || typeof link.slug !== 'string' || !/^[a-z\d][a-z\d_-]*$/i.test(link.slug) || seen.has(link.slug)) continue;
      seen.add(link.slug);
      const row = element('p', 'kept-link');
      row.dataset.slug = link.slug;
      const item = this.getItem?.(link.slug);
      const anchor = element(item ? 'a' : 'span', '', item?.title || link.title || link.slug);
      if (item) {
        anchor.href = `#article=${encodeURIComponent(link.slug)}`;
        anchor.dataset.article = link.slug;
      }
      row.append(anchor);
      if (!item) row.append(element('span', 'connection-missing', 'not in your library'));
      const remove = element('button', 'kept-link-remove', 'Remove');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove link to ${item?.title || link.title || link.slug}`);
      remove.addEventListener('click', () => this.onRemoveLink?.(link.slug));
      row.append(remove);
      fragment.append(row);
    }
    if (!seen.size) fragment.append(element('p', 'empty-state', 'Links you keep will appear here.'));
    this.links.replaceChildren(fragment);
  }

  focus() {
    this.textarea.focus();
  }
}
