import test from 'node:test';
import assert from 'node:assert/strict';
import { writingEntries, filterWriting } from '../js/discovery.js';

test('My writing sorts by the latest thought, searches source and text, and excludes deletions', () => {
  const rows = writingEntries([{ slug: 'book', title: 'The Garden', author: 'Lena' }], {
    book: {
      long_notes: 'An idea about seeds', long_notes_updated_at: '2026-01-10',
      highlights: [
        { id: 'a', quote: 'Winter', updated_at: '2025-11-01', thoughts: [{ date: '2026-02-11', text: 'Frost' }] },
        { id: 'b', quote: 'Spring', updated_at: '2025-10-01' },
        { id: 'c', quote: 'Removed', deleted: true },
        { id: 'd', quote: 'Gone' },
      ],
      deleted_highlights: { d: '2026-02-12' },
    },
  });
  assert.deepEqual(rows.map(r => r.id), ['a', undefined, 'b']);
  assert.deepEqual(filterWriting(rows, 'With notes', 'FROST  lena winter').map(r => r.id), ['a']);
  assert.deepEqual(filterWriting(rows, 'Highlight only', 'garden').map(r => r.id), ['b']);
  assert.equal(filterWriting(rows, 'Reflections', 'seeds').length, 1);
  assert.equal(filterWriting(rows, 'All', 'gone').length, 0);
});
