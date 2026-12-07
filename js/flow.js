import { fit, trackEditor } from './editor.js';

const $ = selector => document.querySelector(selector);
const mobile = matchMedia('(max-width:860px)');

export function setupFlow({ reader, pane, getActive, open }) {
  const scroller = $('#reader-pane');
  const body = document.body;
  const source = pane.textarea;
  const locked = () => body.classList.contains('auth-blocked');

  // The two editors share one save path, including offline sync.
  const reflection = document.createElement('section');
  reflection.className = 'flow-ending';
  reflection.hidden = true;
  reflection.innerHTML = `
    <label for="flow-reflect">What stayed with you?</label>
    <textarea id="flow-reflect" rows="2" placeholder="A thought, a question, a connection…" aria-describedby="flow-hint"></textarea>
    <small id="flow-hint">Saved in Reflections</small>`;
  $('#anchor-warnings').before(reflection);
  const field = $('#flow-reflect');
  trackEditor(field);
  function syncReflection() {
    reflection.hidden = !getActive() || source.disabled || locked();
    const value = reflection.hidden ? '' : source.value;
    if (field.value === value) return;
    field.value = value;
    if (reflection.hidden) field.style.removeProperty("height");
    if (!reflection.hidden) fit(field);
  }
  function writeReflection(event) {
    if (reflection.hidden || source.disabled || locked()) return;
    fit(field);
    source.value = field.value;
    source.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: event.isComposing }));
  }
  field.addEventListener('input', writeReflection);
  field.addEventListener('compositionend', writeReflection);
  source.addEventListener('input', syncReflection);
  new MutationObserver(syncReflection).observe(source, { attributes: true, attributeFilter: ['disabled'] });
  new MutationObserver(() => { if (!reflection.hidden) fit(field); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-reading-size'] });
  let width;
  new ResizeObserver(([entry]) => {
    if (entry.contentRect.width === width) return;
    width = entry.contentRect.width;
    if (width) requestAnimationFrame(() => fit(field));
  }).observe(field);

  const controls = document.createElement('div');
  controls.className = 'flow-wayback';
  controls.hidden = true;
  controls.innerHTML = '<button id="flow-return">↩ Return to reading</button><button aria-label="Dismiss return to reading">×</button>';
  body.append(controls);
  const back = $('#flow-return');
  let origin = null, restoring = false, jumping = false;
  let last = scroller.scrollTop, highest = last, travel = 0;
  const showBar = () => { body.classList.remove('flow-quiet'); travel = 0; };
  function clear() {
    origin = null;
    highest = last = scroller.scrollTop;
    controls.hidden = true;
    back.removeAttribute('title');
  }
  function remember(y = scroller.scrollTop) {
    const item = getActive();
    if (restoring || origin || !item || source.disabled || locked()) return;
    // Keep the original paragraph at the same screen coordinate across reflow,
    // changes to the mobile header, and notes inserted above it.
    const shift = scroller.scrollTop - y;
    const paragraphs = reader.paragraphs || [];
    let lo = 0, hi = paragraphs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (paragraphs[mid].el.getBoundingClientRect().bottom + shift < 120) lo = mid + 1;
      else hi = mid;
    }
    const anchor = paragraphs[lo]?.el;
    const offset = anchor && anchor.getBoundingClientRect().top + shift;
    origin = { slug: item.slug, y, index: offset < innerHeight ? lo : -1, offset, moved: false };
    back.title = item.title || 'Return to reading';
    controls.hidden = false;
  }
  function destination() {
    const anchor = reader.paragraphs?.[origin.index]?.el;
    return anchor ? scroller.scrollTop + anchor.getBoundingClientRect().top - origin.offset : origin.y;
  }
  controls.lastElementChild.addEventListener('click', clear);
  back.addEventListener('click', async () => {
    if (!origin || restoring) return;
    restoring = true;
    try {
      const slug = origin.slug;
      reader.close();
      if (getActive()?.slug !== slug) await open(slug);
      if (!origin || getActive()?.slug !== slug || source.disabled) return;
      showBar();
      scroller.focus({ preventScroll: true });
      scroller.scrollTop = destination();
      clear();
    } finally { restoring = false; }
  });

  function beforeJump(slug) {
    remember();
    jumping = Boolean(slug && slug !== getActive()?.slug);
  }
  document.addEventListener('readerjump', event => beforeJump(event.detail?.slug));
  document.addEventListener('click', event => {
    const link = event.target.closest('a[data-article]');
    if (link) beforeJump(link.dataset.article);
    else if (event.target.closest('.margin-quote-jump, [data-footnote], [data-footnote-ref], li[data-fn-def]')) remember();
    if (body.classList.contains('flow-quiet') && scroller.contains(event.target) && !getSelection()?.toString()) showBar();
  }, true);

  scroller.addEventListener('scroll', () => {
    const y = scroller.scrollTop, delta = y - last;
    const editing = scroller.contains(document.activeElement) && document.activeElement.matches('textarea');
    if (!editing && Math.abs(delta) > scroller.clientHeight * 1.5) remember(last);
    // A deliberate look back often takes several short swipes.
    if (!origin && !editing && highest - y > scroller.clientHeight * 1.5) remember(highest);
    highest = origin || editing || restoring ? y : Math.max(highest, y);
    last = y;
    if (origin && !restoring && getActive()?.slug === origin.slug) {
      const distance = Math.abs(y - destination());
      if (distance > 60) origin.moved = true;
      if (origin.moved && distance < 20) clear();
    }
    const atReflection = !reflection.hidden && reflection.getBoundingClientRect().top < scroller.getBoundingClientRect().bottom;
    if (!mobile.matches || y < 72 || editing || restoring || atReflection || scroller.inert || !$('#more-menu').hidden) {
      showBar();
      return;
    }
    // Ignore small reversals from finger jitter and elastic overscroll.
    travel = Math.sign(delta) === Math.sign(travel) ? travel + delta : delta;
    if (travel > 36) body.classList.add('flow-quiet');
    if (travel < -12) showBar();
  }, { passive: true });
  document.addEventListener('focusin', e => {
    if (e.target.closest('.topbar, textarea, #sidebar, #notes-pane')) showBar();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' || e.key === 'Tab') showBar(); });
  mobile.addEventListener('change', showBar);

  let wasLocked = locked();
  new MutationObserver(() => {
    if (wasLocked === locked()) return;
    wasLocked = locked();
    clear();
    showBar();
    syncReflection();
  }).observe(body, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('articlechange', () => {
    if (!restoring && !jumping) clear();
    jumping = false;
    highest = last = scroller.scrollTop;
    showBar();
    syncReflection();
  });
  document.addEventListener('noteschange', syncReflection);
  syncReflection();
}
