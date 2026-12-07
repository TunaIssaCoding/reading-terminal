// Both editors grow inside independently scrolling panes. Shrinking a tall textarea
// to measure it can clamp the pane's scrollTop all the way back to the quotation.
export function fit(editor) {
  const pane = editor.closest('#reader-pane, #notes-pane');
  const top = pane?.scrollTop;
  editor.style.height = '0px';
  editor.style.height = `${editor.scrollHeight}px`;
  editor.scrollTop = 0;
  if (pane) pane.scrollTop = top;
}

// Textareas expose character offsets but no caret rectangle. Mirror the full text
// so words wrap the same way even when editing in the middle of a long note.
function caretLine(editor) {
  const style = getComputedStyle(editor);
  const line = parseFloat(style.lineHeight);
  const mirror = document.createElement('div');
  mirror.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;white-space:pre-wrap';
  for (const key of ['font', 'lineHeight', 'letterSpacing', 'wordSpacing', 'wordBreak', 'overflowWrap', 'tabSize', 'direction', 'padding']) {
    mirror.style[key] = style[key];
  }
  mirror.style.width = `${editor.clientWidth}px`;
  const offset = editor.selectionDirection === 'backward' ? editor.selectionStart : editor.selectionEnd;
  const marker = document.createElement('span');
  marker.textContent = editor.value.slice(offset) || '\u200b';
  mirror.append(editor.value.slice(0, offset), marker);
  document.body.append(mirror);
  const y = marker.getClientRects()[0]?.top || 0;
  mirror.remove();
  const top = editor.getBoundingClientRect().top + Math.floor(y / line) * line;
  return { top, bottom: top + line };
}

export function scrollDelta(top, bottom, caret, passageBottom) {
  const height = bottom - top;
  if (height <= 0) return 0;
  const margin = Math.min(48, height * .12);
  const low = caret.bottom - (bottom - margin);
  const high = caret.top - (top + margin);
  // On opening, place the passage near the upper third, keeping the insertion
  // point visible even when the note already spans several screens.
  const desired = passageBottom == null ? 0 : passageBottom - (top + height * .35);
  return Math.max(low, Math.min(high, desired));
}

const sessions = new WeakMap();
export function revealEditor(editor, opening = false) {
  const session = sessions.get(editor);
  if (!session) return;
  session.opening = opening;
  session.schedule();
}

export function trackEditor(editor) {
  editor.addEventListener('focus', () => {
    const pane = editor.closest('#reader-pane, #notes-pane');
    if (!pane) return;
    const viewport = window.visualViewport;
    let frame, previousTop;
    const session = { opening: false, schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (document.activeElement !== editor) return;
        const rect = pane.getBoundingClientRect();
        const top = Math.max(rect.top, viewport?.offsetTop || 0);
        const bottom = Math.min(rect.bottom, viewport ? viewport.offsetTop + viewport.height : innerHeight);
        // Supply scroll room even at the very last sentence behind a software keyboard.
        pane.style.setProperty('--editor-space', `${Math.max(0, rect.bottom - bottom) + Math.max(56, (bottom - top) * .65)}px`);
        const mark = session.opening && editor.dataset.id
          ? [...pane.querySelectorAll(`mark[data-highlight="${CSS.escape(editor.dataset.id)}"]`)].at(-1) : null;
        const delta = scrollDelta(top, bottom, caretLine(editor), mark?.getBoundingClientRect().bottom);
        if (Math.abs(delta) >= .5) pane.scrollTop += Math.round(delta);
      });
    }};
    sessions.set(editor, session);
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const stopCentering = () => { session.opening = false; };
    for (const event of ['pointerdown', 'wheel', 'keydown']) pane.addEventListener(event, stopCentering, options);
    editor.addEventListener('beforeinput', () => { previousTop = pane.scrollTop; }, options);
    editor.addEventListener('input', () => {
      stopCentering();
      if (previousTop != null) pane.scrollTop = previousTop;
      previousTop = undefined;
      session.schedule();
    }, options);
    editor.addEventListener('keyup', session.schedule, options);
    editor.addEventListener('click', session.schedule, options);
    viewport?.addEventListener('resize', session.schedule, options);
    viewport?.addEventListener('scroll', session.schedule, options);
    let width;
    const resize = new ResizeObserver(([entry]) => {
      if (width === entry.contentRect.width) return;
      width = entry.contentRect.width;
      requestAnimationFrame(() => {
        if (!editor.isConnected) return;
        fit(editor);
        session.schedule();
      });
    });
    resize.observe(editor);
    // WebKit can remove a focused editor during a re-render without firing blur.
    const removal = new MutationObserver(() => { if (!editor.isConnected) cleanup(); });
    removal.observe(pane, { childList: true, subtree: true });
    function cleanup() {
      removal.disconnect();
      cancelAnimationFrame(frame);
      controller.abort();
      resize.disconnect();
      sessions.delete(editor);
      if (!pane.contains(document.activeElement) || !sessions.has(document.activeElement)) {
        pane.style.removeProperty('--editor-space');
      }
    }
    editor.addEventListener('blur', cleanup, { ...options, once: true });
    session.schedule();
  });
}
