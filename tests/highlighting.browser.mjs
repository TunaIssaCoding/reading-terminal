// Run with Playwright installed: node tests/highlighting.browser.mjs [webkit|chromium]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, webkit } from 'playwright';

const engine = process.argv[2] === 'webkit' ? webkit : chromium;
const browser = await engine.launch(engine === chromium && process.env.CHROME ? { channel: 'chrome' } : {});
try {
  for (const touch of [false, true]) {
    const page = await browser.newPage({ hasTouch: touch, isMobile: touch, viewport: { width: touch ? 390 : 1100, height: 820 } });
    page.setDefaultTimeout(3000);
    const errors = [];
    page.on('pageerror', e => errors.push(e));
    await page.route('https://reader.test/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: `
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/annotations.css">
        <div id="view-menu"><div class="reading-sizes"></div></div>
        <main style="padding-top:90px" id="reader-pane" tabindex="-1"><article id="article-body" class="article-body"></article></main>
        <div id="selection-actions" class="selection-actions" hidden><button id="highlight-selection">Highlight</button></div>
        <div id="warnings"></div><div id="margins"></div><button id="outside">Elsewhere</button>
        <script type="module">
          import { Reader } from '/js/reader.js';
          import { NotesPane } from '/js/notes.js';
          import { setupAnnotations } from '/js/annotations.js';
          window.saved = [];
          const pane = new NotesPane({root: document.querySelector('#margins'), onDelete: item => window.removed = item.id});
          window.reader = new Reader({root: document.querySelector('article'), warnings: document.querySelector('#warnings'),
            onChange: items => pane.updateMargins(window.saved = items) });
          setupAnnotations({reader, pane});
          reader.setArticle('First passage. A **second** passage.\\n\\nAnother paragraph to select.');
        </script>` });
      if (!/^\/(js\/[\w-]+\.js|[\w-]+\.css)$/.test(path)) return route.abort();
      await route.fulfill({ contentType: path.endsWith('.css') ? 'text/css' : 'text/javascript',
        body: await readFile(new URL('..' + path, import.meta.url)) });
    });
    await page.goto('https://reader.test/');
    const paragraphs = page.locator('.source-paragraph');
    const editor = page.locator('.note-editor');
    const mark = page.locator('mark');
    const select = async index => {
      const box = await paragraphs.nth(index).evaluate(p => {
        const text = p.querySelector('.source-run').firstChild;
        const range = new Range(); range.setStart(text, 0); range.setEnd(text, 5);
        const { x, y, width, height } = range.getBoundingClientRect();
        return { x, y: y + height / 2, width };
      });
      await page.mouse.move(box.x + 1, box.y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width, box.y, { steps: 6 });
      await page.mouse.up();
    };
    if (touch) {
      await paragraphs.first().evaluate(p => {
        const text = p.querySelector('.source-run').firstChild;
        getSelection().setBaseAndExtent(text, 0, text, 5);
      });
      await page.locator('#highlight-selection').tap();
      assert.equal(await editor.count(), 0);
      assert.equal(await page.evaluate(() => getSelection().isCollapsed), true);
      await mark.first().tap();
      assert.equal(await editor.evaluate(el => el === document.activeElement), true);
      await editor.fill('My mobile note');
      assert.equal(await page.getByRole('button', { name: /add thought/i, includeHidden: true }).count(), 0);
      assert.equal(await page.locator('.margin-note-text').textContent(), 'My mobile note');
      await mark.first().tap();
      assert.equal(await editor.count(), 0);
    } else {
      await select(0);
      assert.equal(await mark.count(), 1);
      assert.equal(await editor.count(), 0);
      assert.equal(await page.evaluate(() => getSelection().toString()), 'First');
      assert.equal(await page.locator('#selection-actions').isVisible(), false);
      await page.keyboard.type('j is the first letter');
      assert.equal(await editor.inputValue(), 'j is the first letter');
      await page.keyboard.press('Escape');
      await select(1);
      assert.equal(await mark.count(), 2);
      await page.keyboard.type('r');
      assert.equal(await editor.inputValue(), 'r');
      await page.keyboard.press('Escape');
      await paragraphs.last().evaluate(p => {
        const text = p.querySelector('mark').firstChild;
        getSelection().setBaseAndExtent(text, 0, text, 5);
      });
      await page.getByRole('button', { name: 'Delete highlight' }).last().click();
      assert.equal(await page.evaluate(() => removed === saved[1].id), true);
      await page.evaluate(() => {
        const text = document.querySelector('strong').firstChild;
        text.parentElement.scrollIntoView({block: "center"});
        getSelection().setBaseAndExtent(text, 0, text, text.length);
      });
      await page.locator('#highlight-selection').click();
      await page.locator('#outside').click();
      await page.keyboard.type('x');
      assert.equal(await editor.count(), 0);
      await mark.last().click();
      assert.equal(await editor.inputValue(), 'r');
      const active = page.locator('.annotation-open');
      assert.equal(await active.locator('.thought-date').count(), 0);
      await editor.fill('A later perspective');
      assert.equal(await page.getByRole('button', { name: /add thought/i, includeHidden: true }).count(), 0);
      assert.equal(await active.locator('textarea').count(), 1);
      assert.equal(await page.locator('.margin-note-text').last().textContent(), 'A later perspective');
      await mark.last().click();
      assert.equal(await editor.count(), 0);
      const revised = page.locator('.note-block .note-text', { hasText: 'A later perspective' });
      assert.equal(await revised.isVisible(), false);
      await page.locator('[data-annotation-mode=expanded]').click();
      assert.equal(await revised.isVisible(), true);
      await page.locator('[data-annotation-mode=clean]').click();
      assert.equal(await revised.isVisible(), false);
      assert.equal(await page.evaluate(() => saved[0].note), 'j is the first letter');
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally { await browser.close(); }
