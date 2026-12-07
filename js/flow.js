import { fit, trackEditor } from './editor.js';

const $ = selector => document.querySelector(selector);
const mobile = matchMedia('(max-width:860px)');

export function setupFlow(ctx) {
  const reader = $('#reader-pane');
  const body = document.body;
  const source = ctx.pane.textarea;

  // Use the existing Reflections input path, including its draft handling and sync.
  const reflection = document.createElement('section');
  reflection.className = 'flow-ending';
  reflection.hidden = true;
  reflection.innerHTML = `
    <label for="flow-reflect">What stayed with you?</label>
    <textarea id="flow-reflect" rows="2" placeholder="A thought, a question, a connection…" aria-describedby="flow-hint"></textarea>
    <small id="flow-hint">Saved in Reflections</small>`;
  $('#bot-box').before(reflection);
  const field = $('#flow-reflect');
  trackEditor(field);
  function syncReflection() {
    reflection.hidden = !(ctx.enabled(7) && ctx.getActive() && !source.disabled && !body.classList.contains('auth-blocked'));
    const value = reflection.hidden ? '' : source.value;
    if (field.value !== value) field.value = value;
    if (!reflection.hidden) fit(field);
  }
  field.addEventListener('input', event => {
    source.value = field.value;
    source.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: event.isComposing }));
  });
  source.addEventListener('input', syncReflection);
  // Sending a quote writes directly into the original field and focuses it.
  source.addEventListener('focus', syncReflection);
  source.addEventListener('keyup', e => { if (e.key === 'Escape') syncReflection(); });
  new MutationObserver(syncReflection).observe(source, { attributes: true, attributeFilter: ['disabled'] });

  const controls = document.createElement('div');
  controls.className = 'flow-wayback';
  controls.hidden = true;
  controls.innerHTML = '<button id="flow-return">↩ Return to reading</button><button aria-label="Dismiss return to reading">×</button>';
  body.append(controls);
  let origin = null, restoring = false, last = reader.scrollTop, travel = 0;
  const showBar = () => { body.classList.remove('flow-quiet'); travel = 0; };
  function clear() {
    origin = null;
    controls.hidden = true;
    $('#flow-return').removeAttribute('title');
  }
  function remember(y = reader.scrollTop) {
    const item = ctx.getActive();
    if (!ctx.enabled(2) || restoring || origin || !item || source.disabled) return;
    // Anchor the return to a paragraph so reflow and newly inserted notes above
    // it don't displace the reader. Fall back to pixels in headers and footers.
    const paneTop = reader.getBoundingClientRect().top;
    const shift = reader.scrollTop - y;
    const paragraphs = ctx.reader.paragraphs || [];
    let lo = 0, hi = paragraphs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (paragraphs[mid].el.getBoundingClientRect().bottom + shift < paneTop + 90) lo = mid + 1;
      else hi = mid;
    }
    const anchor = paragraphs[lo]?.el;
    const offset = anchor && anchor.getBoundingClientRect().top + shift - paneTop;
    origin = { slug: item.slug, y, index: offset < reader.clientHeight ? lo : -1, offset, moved: false };
    $('#flow-return').title = item.title || 'Return to reading';
    controls.hidden = false;
  }
  function destination() {
    const anchor = ctx.reader.paragraphs?.[origin.index]?.el;
    return anchor ? reader.scrollTop + anchor.getBoundingClientRect().top - reader.getBoundingClientRect().top - origin.offset : origin.y;
  }
  controls.lastElementChild.addEventListener('click', clear);
  $('#flow-return').addEventListener('click', async () => {
    if (!origin || restoring) return;
    restoring = true;
    try {
      const slug = origin.slug;
      ctx.reader.close();
      if (ctx.getActive()?.slug !== slug) await ctx.open(slug);
      if (!origin || ctx.getActive()?.slug !== slug || source.disabled) return;
      showBar();
      reader.focus({ preventScroll: true });
      reader.scrollTop = destination();
      last = reader.scrollTop;
      clear();
    } finally { restoring = false; }
  });
  document.addEventListener('previewjump', () => remember());
  document.addEventListener('click', event => {
    if (event.target.closest('.margin-quote-jump, [data-footnote], [data-footnote-ref], li[data-fn-def]')) remember();
    if (event.target.closest('a[data-article]')) remember();
    if (body.classList.contains('flow-quiet') && reader.contains(event.target) && !getSelection()?.toString()) showBar();
  }, true);

  let highest = 0;
  reader.addEventListener('scroll', () => {
    const y = reader.scrollTop, delta = y - last;
    const editing = reader.contains(document.activeElement) && document.activeElement.matches('textarea');
    if (ctx.enabled(2) && !editing && Math.abs(delta) > reader.clientHeight * 1.5) remember(last);
    // A deliberate look back often takes several short swipes.
    if (!origin && !editing && !restoring && highest - y > reader.clientHeight * 1.5) remember(highest);
    highest = origin || editing || restoring ? y : Math.max(highest,y);
    last = y;
    if (origin && !restoring && ctx.getActive()?.slug === origin.slug) {
      const distance = Math.abs(y - destination());
      if (distance > 60) origin.moved = true;
      if (origin.moved && distance < 20) clear();
    }
    if (!ctx.enabled(9) || !mobile.matches || y < 72 || editing || reader.inert || !$('#more-menu').hidden) {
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
  function update() {
    if (!ctx.enabled(2) || !ctx.getActive() || body.classList.contains('auth-blocked')) clear();
    body.classList.toggle('flow-enabled', ctx.enabled(9));
    if (!ctx.enabled(9)) showBar();
    syncReflection();
  }
  let locked = body.classList.contains('auth-blocked');
  new MutationObserver(() => {
    if (locked === body.classList.contains('auth-blocked')) return;
    locked = !locked;
    update();
  }).observe(body, { attributes: true, attributeFilter: ['class'] });
  ctx.onArticle(() => {
    highest = last = reader.scrollTop;
    showBar();
    update();
  });
  document.addEventListener('previewchange', update);
  update();
}
