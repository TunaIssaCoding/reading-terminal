import test from 'node:test';
import assert from 'node:assert/strict';
import { scrollDelta } from '../js/editor.js';

test('typing stays still until a line reaches the keyboard margin, then follows one line at a time', () => {
  const movement = y => scrollDelta(100, 500, { top: y, bottom: y + 24 });
  assert.equal(movement(200), 0);
  assert.equal(movement(428), 0);
  assert.equal(movement(452), 24);
  assert.equal(movement(1428), 1000, 'resume typing after scrolling far away');
  assert.equal(movement(48), -100, 'editing above the visible area');
});

test('opening places the passage in view unless a long note needs room for the caret', () => {
  assert.equal(scrollDelta(100, 500, { top: 400, bottom: 424 }, 390), 150);
  assert.equal(scrollDelta(100, 500, { top: 900, bottom: 924 }, 390), 472);
});
