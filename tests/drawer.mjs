// Serve the repo at localhost:8808, install Playwright, then run node tests/drawer.mjs.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' });
try {
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1280, 900]]) {
    const mobile = width <= 860;
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', error => { console.error(error); errors.push(error.message); });
    page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()); });
    page.on('requestfailed', r => console.error(r.url(), r.failure()));
    page.setDefaultTimeout(15000);
    const click = selector => page.locator(selector).click();
    const expanded = async () => (await page.getAttribute('#library-toggle', 'aria-expanded')) === 'true';
    await page.goto((process.env.READING_BASE_URL || 'http://127.0.0.1:8808') + '/#demo&article=a-library-that-remembers-why');
    await page.waitForSelector('.source-line');
    const position = () => page.locator('#reader-pane').evaluate(el => [el.scrollTop, el.clientWidth]);
    await page.locator('#reader-pane').evaluate(el => { el.scrollTop = 140; });
    const before = await position();
    await click('#library-toggle');
    assert(await expanded());
    assert.deepEqual(await position(), before);
    assert(await page.locator('#reader-pane').evaluate(el => el.inert));
    assert(await page.locator('#sidebar').evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await page.locator('#search:focus').count(), 0);
    for (const collection of ['papers', 'books', 'library']) await click('[data-collection="' + collection + '"]');
    for (const dialog of ['settings', 'help']) {
      await click('#' + dialog + '-open');
      await page.waitForSelector('#' + dialog + '-dialog[open]');
      await page.keyboard.press('Escape');
    }
    if (mobile) {
      await page.locator('#sidebar').evaluate(el => {
        const touch = clientX => new Touch({ identifier: 1, target: el, clientX, clientY: 200 });
        el.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(225)] }));
        el.dispatchEvent(new TouchEvent('touchend', { changedTouches: [touch(40)] }));
      });
    } else await page.keyboard.press('Escape');
    assert(!await expanded());
    assert.deepEqual(await position(), before);
    await page.keyboard.press('/');
    assert.equal(await page.locator('#search:focus').count(), 1);
    await page.keyboard.press('Escape');
    assert(!await expanded());
    await click('#more-toggle');
    assert(await page.locator('#more-menu #view-toggle').isVisible());
    assert(await page.locator('#more-menu #sync-status').isVisible());
    await page.keyboard.press('Escape');
    if (mobile) {
      await click('#notes-toggle');
      await click('#library-toggle');
      await click('#library-toggle');
      assert.equal(await page.getAttribute('#notes-toggle', 'aria-expanded'), 'true');
      await click('#notes-close');
    }
    await click('#library-toggle');
    await page.locator('.library-title').first().click();
    assert(!await expanded());
    assert.deepEqual(errors, []);
    console.log('Drawer passed at ' + width + ' × ' + height);
    await page.close();
  }
} finally { await browser.close(); }
