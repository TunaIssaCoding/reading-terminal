// Exercise the full app in a disposable synthetic profile, including persistence.
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';

const engine = process.argv[2] === 'webkit' ? webkit : chromium;
const browser = await engine.launch();
try {
  const page = await browser.newPage({ viewport: {width: 1440, height: 900}, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const q = selector => page.locator(selector);
  const base = process.env.READING_BASE_URL || 'http://127.0.0.1:8808';
  await page.goto(base.replace(/\/$/, '') + '/#demo&article=the-space-between-observations');
  const mark = q('mark[data-highlight="demo-highlight-question"]').first();
  await mark.waitFor();
  assert.equal(await q('#reader-pane #bot-box, .note-controls, .margin-send-button').count(), 0);
  await q('#notes-pane #bot-box').waitFor();
  await mark.click();
  await q('.note-editor').waitFor();
  await q('.note-block .thought-add').click();
  await q('.note-block .thought-input').fill('I changed my mind.');
  await q('.note-block .thought-save').click();
  await mark.click();
  assert.equal(await q('.note-block .thought-body').isVisible(), false);
  await q('#flow-reflect').fill('Why?');
  assert.equal(await q('.long-notes-editor').inputValue(), 'Why?');
  await q('.long-notes-editor').fill('Why now?');
  assert.equal(await q('#flow-reflect').inputValue(), 'Why now?');
  const reload = async () => {
    await page.waitForFunction(() => !/saving/i.test(document.querySelector('#sync-status').textContent));
    await page.reload();
    await q('.source-paragraph').first().waitFor();
  };
  await reload();
  assert.equal(await q('#flow-reflect').inputValue(), 'Why now?');
  const row = q('#notes-pane [data-highlight-id="demo-highlight-question"]');
  assert.equal(await row.locator('.thought-body').textContent(), 'I changed my mind.');
  await row.locator('.margin-delete').click();
  assert.equal(await mark.count(), 0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await mark.waitFor();
  await reload();
  await mark.click();
  assert.equal(await q('.note-block .thought-body').textContent(), 'I changed my mind.');
  assert.deepEqual(errors, []);
  console.log(engine.name(), 'shared reflection, interpretation placement, collapse, history, deletion and Undo passed');
} finally { await browser.close(); }
