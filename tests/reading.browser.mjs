// Serve the repository on port 8808. All writes stay in a fresh demo profile.
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';

const engine = process.argv[2] === 'webkit' ? webkit : chromium;
const browser = await engine.launch();
try {
  for (const width of [320, 390, 430, 844, 1440]) {
    const mobile = width < 861;
    const page = await browser.newPage({
      viewport: { width, height: width === 844 ? 390 : 820 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce'
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(8000);
    const base = process.env.READING_BASE_URL || 'http://127.0.0.1:8808';
    await page.goto(base + '/#demo&article=a-library-that-remembers-why');
    await page.waitForSelector('.source-paragraph');
    await page.click('#more-toggle');
    await page.click('#view-toggle');
    const sizes = [];
    for (const size of ['small', 'normal', 'large']) {
      await page.click('[data-size="' + size + '"]');
      sizes.push(await page.locator('#article-body').evaluate(el => parseFloat(getComputedStyle(el).fontSize)));
    }
    assert(sizes[0] < sizes[1] && sizes[1] < sizes[2]);
    await page.click('#library-density');
    await page.click('#more-toggle');
    if (mobile) await page.click('#notes-toggle');
    const notes = page.locator('.long-notes-editor');
    await notes.fill('A reflection that should survive a reload.');
    assert(await notes.evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16));
    assert.equal(await page.evaluate(() => visualViewport.scale), 1);
    for (const selector of ['#reader-pane', '#notes-pane', '.topbar']) {
      assert(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1), selector + ' overflows at ' + width);
    }
    await notes.blur();
    await page.waitForFunction(() => !/saving/i.test(document.querySelector('#sync-status').textContent));
    await page.reload();
    await page.waitForSelector('.source-paragraph');
    assert.equal(await page.locator('html').getAttribute('data-reading-size'), 'large');
    assert.equal(await page.locator('#library').getAttribute('data-density'), 'comfortable');
    assert.equal(await notes.inputValue(), 'A reflection that should survive a reload.');
    assert.deepEqual(errors, []);
    await page.close();
    console.log(engine.name(), width, 'passed');
  }
} finally {
  await browser.close();
}
