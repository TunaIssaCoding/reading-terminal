// Serve the repo, then run with Playwright and a fresh synthetic demo profile.
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';

const engine = process.argv[2] === 'webkit' ? webkit : chromium;
const browser = await engine.launch(engine === chromium && process.env.CHROME ? { channel: 'chrome' } : {});
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true,
    serviceWorkers: 'block', reducedMotion: 'reduce'
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(6000);
  const slug = 'a-library-that-remembers-why';
  const base = process.env.READING_BASE_URL || 'http://127.0.0.1:8808';
  await page.goto(base + '/#demo&article=' + slug);
  await page.waitForSelector('.source-paragraph');
  const reader = page.locator('#reader-pane');
  const field = page.locator('#flow-reflect');
  const source = page.locator('.long-notes-editor');
  const back = page.locator('#flow-return');
  const position = () => reader.evaluate(el => el.scrollTop);
  const scroll = y => reader.evaluate(async (el, y) => {
    el.scrollTop = y;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, y);
  await scroll(450);
  assert.equal(await page.locator('body.flow-quiet').count(), 1);
  await scroll(380);
  assert.equal(await page.locator('body.flow-quiet').count(), 0);

  // A different article opened via My writing must not replace the saved place.
  const original = await position();
  await page.click('#library-toggle');
  await page.click('#my-writing');
  await page.getByRole('button', { name: 'With notes', exact: true }).click();
  await page.locator('.discovery-source').first().click();
  await page.waitForSelector('mark[data-highlight="demo-highlight-question"]', { state: 'attached' });
  await back.click();
  await page.waitForURL('**article=' + slug);
  await back.waitFor({ state: 'hidden' });
  assert.ok(Math.abs(await position() - original) < 3, 'return restores the original screen');

  // Several short upward swipes count as a detour, ordinary forward reading does not.
  for (const y of [800, 1200, 1600, 2000]) await scroll(y);
  const furthest = await position();
  assert.equal(await back.isVisible(), false);
  for (const y of [1600, 1200, 800, 400, 0]) await scroll(y);
  await back.click();
  assert.ok(Math.abs(await position() - furthest) < 3, 'return after several swipes');

  await field.fill('A thought from the end of the essay.');
  assert.equal(await source.inputValue(), await field.inputValue());
  await field.blur();
  await page.click('#notes-toggle');
  await source.fill('Revised in Notes.');
  assert.equal(await field.inputValue(), 'Revised in Notes.');
  await source.blur();
  await page.waitForFunction(() => !/saving/i.test(document.querySelector('#sync-status').textContent));
  await page.reload();
  await field.waitFor();
  assert.equal(await field.inputValue(), 'Revised in Notes.');

  // Exercise the lock transition without connecting any private account.
  await page.evaluate(() => document.body.classList.add('auth-blocked'));
  assert.equal(await field.inputValue(), '');
  assert.equal(await back.getAttribute('title'), null);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
