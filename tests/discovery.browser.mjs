// Serve the repo locally, install Playwright and run node tests/discovery.browser.mjs.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' });
try {
  for (const width of [390, 1280]) {
    const mobile = width < 860;
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', e => { console.error(e); errors.push(e.message); });
    page.on('requestfailed', r => console.error(r.url(), r.failure()));
    page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()); });
    page.setDefaultTimeout(12000);
    await page.goto((process.env.READING_BASE_URL || 'http://127.0.0.1:8808') + '/#demo&article=a-library-that-remembers-why');
    await page.waitForSelector('.source-line');
    const show = async () => {
      if (await page.locator('body.flow-quiet').count()) await page.keyboard.press('Tab');
      if (await page.getAttribute('#library-toggle', 'aria-expanded') !== 'true') await page.click('#library-toggle');
      await page.click('#my-writing');
    };
    await show();
    await page.fill('.discovery input', 'proximity');
    await page.click('.discovery-source');
    await page.waitForSelector('mark[data-highlight="demo-highlight-question"]');
    assert.match(page.url(), /the-space-between-observations/);
    await show();
    await page.fill('.discovery input', 'useful schedule');
    await page.click('.discovery-source');
    await page.waitForSelector('.long-notes-editor:visible');
    assert.match(await page.inputValue('.long-notes-editor'), /useful schedule/);
    await show();
    await page.waitForSelector('.discovery-source');
    assert(await page.locator('.discovery').evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.evaluate(() => document.dispatchEvent(new Event('disconnect')));
    assert.equal(await page.locator('.discovery[open], .discovery article').count(), 0);
    assert.equal(await page.inputValue('.discovery input'), '');
    assert.deepEqual(errors, []);
    console.log('My writing passed at width', width);
    await page.close();
  }
} finally { await browser.close(); }
