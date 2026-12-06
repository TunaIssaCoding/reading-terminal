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
        <link rel="stylesheet" href="/styles.css">
        <main style="padding-top:90px" id="reader-pane" tabindex="-1"><article id="article-body" class="article-body"></article></main>
        <div id="selection-actions" class="selection-actions" hidden><button id="highlight-selection">Highlight</button><button id="copy-selection">Copy</button><button id="send-selection">Send</button></div>
        <div id="warnings"></div><button id="outside">Elsewhere</button>
        <script type="module">
          import { Reader } from '/js/reader.js';
          window.saved = [];
          window.reader = new Reader({root: document.querySelector('article'), warnings: document.querySelector('#warnings'),
            onChange: items => window.saved = items, onDelete: item => window.removed = item.id });
          reader.setArticle('First passage. A **second** passage.\\n\\nAnother paragraph to select.');
        </script>` });
      if (!/^\/(js\/[\w-]+\.js|styles\.css)$/.test(path)) return route.abort();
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
    } else {
      await select(0);
      assert.equal(await mark.count(), 1);
      assert.equal(await editor.count(), 0);
      assert.equal(await page.evaluate(() => getSelection().toString()), 'First');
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
      await page.getByRole('button', { name: 'Remove highlight' }).click();
      assert.equal(await page.evaluate(() => removed === saved[1].id), true);
      await page.evaluate(() => {
        const text = document.querySelector('strong').firstChild;
        getSelection().setBaseAndExtent(text, 0, text, text.length);
      });
      await page.locator('#highlight-selection').click();
      await page.locator('#outside').click();
      await page.keyboard.type('x');
      assert.equal(await editor.count(), 0);
      await mark.last().click();
      assert.equal(await editor.inputValue(), 'r');
      assert.equal(await page.evaluate(() => saved[0].note), 'j is the first letter');
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally { await browser.close(); }
