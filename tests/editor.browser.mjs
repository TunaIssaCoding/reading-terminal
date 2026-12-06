// With Playwright installed: node tests/editor.browser.mjs [webkit|chromium]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, webkit } from 'playwright';

const engine = process.argv[2] === 'webkit' ? webkit : chromium;
const browser = await engine.launch(engine === chromium && process.env.CHROME ? { channel: 'chrome' } : {});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  await page.route('https://reader.test/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: `
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <link rel="stylesheet" href="/styles.css">
      <main id="reader-pane" style="height:744px;margin-top:56px">
        <div style="height:1200px"></div><mark data-highlight="end">Last sentence</mark>
        <textarea class="note-editor" data-id="end"></textarea>
      </main>
      <script type="module">
        import { trackEditor, fit, revealEditor } from '/js/editor.js';
        // Headless engines do not summon a real keyboard. Simulate its viewport resize.
        const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 800 });
        Object.defineProperty(window, 'visualViewport', { value: viewport });
        const editor = document.querySelector('textarea');
        trackEditor(editor);
        editor.addEventListener('input', () => fit(editor));
        fit(editor);
        editor.focus({ preventScroll: true });
        revealEditor(editor, true);
        viewport.height = 390;
        viewport.dispatchEvent(new Event('resize'));
      </script>` });
    if (!['/styles.css', '/js/editor.js'].includes(path)) return route.abort();
    return route.fulfill({ contentType: path.endsWith('.css') ? 'text/css' : 'text/javascript',
      body: await readFile(new URL('..' + path, import.meta.url)) });
  });
  await page.goto('https://reader.test/');
  const measure = () => page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return {
      scroll: document.querySelector('main').scrollTop,
      end: document.querySelector('textarea').getBoundingClientRect().bottom,
      quote: document.querySelector('mark').getBoundingClientRect().bottom
    };
  });
  const opened = await measure();
  assert.ok(opened.quote > 130 && opened.quote < 220, 'quotation comfortably above keyboard');
  await page.keyboard.insertText('First line');
  assert.equal((await measure()).scroll, opened.scroll, 'no movement while there is room');
  await page.keyboard.insertText('\nAnother line'.repeat(80));
  const typed = await measure();
  assert.ok(typed.end > 320 && typed.end < 370, 'last line clears the keyboard');
  await page.locator('main').evaluate(el => { el.scrollTop = 0; });
  await page.keyboard.insertText('!');
  assert.ok(Math.abs((await measure()).end - typed.end) < 3, 'typing brings the caret back');
  await page.locator('textarea').evaluate(el => el.setSelectionRange(2, 2));
  await page.keyboard.insertText('!');
  const middle = await measure();
  assert.ok(middle.quote > 0 && middle.quote < 300 && middle.end > 800, 'follows insertion point inside a tall note');
} finally {
  await browser.close();
}
