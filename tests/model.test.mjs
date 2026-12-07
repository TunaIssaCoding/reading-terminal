import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveState, migrateState, libraryFields, splitArrivals, pickUnread, displaySourceLabel, articleKicker, isPaper } from '../js/model.js';
import { mergeState, mergeMigratingState, mergeNotes } from '../js/store.js';

const time = '2026-06-15T12:00:00.000Z';
const earlier = '2026-05-01T08:00:00.000Z';
const later = '2026-06-16T12:00:00.000Z';

for (const [name, legacy, progress] of [
  ['unread', { status: 'unread' }, 'new'],
  ['read', { status: 'read' }, 'finished'],
  ['automatically commented unread', { status: 'commented', commented_from: 'unread' }, 'reading'],
  ['automatically commented read', { status: 'commented', commented_from: 'read' }, 'finished'],
  ['manually commented null', { status: 'commented', commented_from: null }, 'finished'],
  ['manually commented missing provenance', { status: 'commented' }, 'finished'],
  ['missing status', {}, 'new'],
  ['null status', { status: null }, 'new'],
]) {
  test(`migration maps ${name} without losing unrelated user fields`, () => {
    const input = { fictional: { ...legacy, starred: true, status_changed_at: earlier,
      status_updated_at: earlier, status_changed_at_updated_at: earlier,
      tuna: { collection: 'Fictional estuary' }, _timestamps: { status: earlier,
        status_changed_at: earlier, commented_from: earlier, tuna: earlier } } };
    const original = structuredClone(input);
    const { state, changed } = migrateState(input, [], time);
    assert.equal(changed, true);
    assert.equal(state.fictional.progress, progress);
    assert.equal(state.fictional.triaged_at, progress === 'new' ? null : time);
    assert.equal(state.fictional.position, 0);
    assert.equal(state.fictional.starred, true);
    assert.equal(state.fictional.progress_changed_at, earlier);
    assert.equal(state.fictional.last_opened_at, null);
    assert.deepEqual(state.fictional.tuna, input.fictional.tuna);
    assert.equal(state.fictional._timestamps.tuna, earlier);
    for (const field of ['status', 'status_changed_at', 'status_updated_at', 'status_changed_at_updated_at', 'commented_from']) {
      assert.equal(Object.hasOwn(state.fictional, field), false);
      assert.equal(Object.hasOwn(state.fictional._timestamps, field), false);
    }
    assert.deepEqual(input, original);
    assert.deepEqual(migrateState(state, [], later), { state, changed: false });
  });
}

test('library legacy state fills missing entries only during legacy cutover', () => {
  const library = [
    { id: 'first', slug: 'first', status: 'read', starred: true },
    { id: 'second', slug: 'second', status: 'commented', commented_from: 'unread', starred: true },
  ];
  const first = migrateState({ first: { status: 'unread', starred: false } }, library, time);
  assert.equal(first.state.first.progress, 'new');
  assert.equal(first.state.first.starred, false);
  assert.equal(first.state.second.progress, 'reading');
  assert.equal(first.state.second.starred, true);
  const grown = [...library, { id: 'arrival', slug: 'arrival', status: 'unread' }];
  assert.deepEqual(migrateState(first.state, grown, later), { state: first.state, changed: false });
  assert.equal(migrateState(null, library, time).state.first.progress, 'finished');
});

for (const starredCount of [0, 2]) {
  test(`migration keeps 1,000 unread records sparse with ${starredCount} starred defaults`, () => {
    const library = Array.from({ length: 1000 }, (_, index) => ({
      id: `fiction-${index}`, status: 'unread', ...(index % 2 ? { starred: false } : {}),
    }));
    for (let index = 0; index < starredCount; index++) library[998 + index].starred = true;
    const input = {
      'fiction-0': { status: 'unread', starred: false },
      'fiction-1': { status: 'read' },
      orphan: { status: 'commented', commented_from: 'unread', custom: { keep: true } },
    };
    const original = structuredClone({ input, library });
    const result = migrateState(input, library, time);
    assert.equal(result.changed, true);
    assert.deepEqual(Object.keys(result.state).sort(),
      ['fiction-0', 'fiction-1', 'orphan', ...library.filter(record => record.starred).map(record => record.id)].sort());
    assert.equal(Object.keys(result.state).length, 3 + starredCount);
    assert.equal(result.state.orphan.progress, 'reading');
    assert.deepEqual(result.state.orphan.custom, { keep: true });
    for (const record of library.slice(2)) {
      for (const state of [input, result.state]) {
        const current = effectiveState(record, state[record.id], time);
        assert.equal(current.progress, 'new');
        assert.equal(current.triaged_at, null);
        assert.equal(current.position, 0);
        assert.equal(current.starred, record.starred === true);
      }
    }
    assert.deepEqual(migrateState(result.state, library, later), { state: result.state, changed: false });
    assert.deepEqual({ input, library }, original);
  });
}

test('an untouched default-only library needs no migration or state write', () => {
  const library = [{ id: 'unread', status: 'unread' }, { id: 'missing' }, { id: 'null', status: null }];
  for (const input of [null, {}]) {
    const result = migrateState(input, library, time);
    assert.deepEqual(result, { state: {}, changed: false });
    assert.deepEqual(migrateState(result.state, library, later), result);
  }
});

test('absent entries retain library legacy defaults before and after an all-v2 load', () => {
  const library = [
    { id: 'read', status: 'read' },
    { id: 'automatic', status: 'commented', commented_from: 'unread', starred: true },
    { id: 'manual', status: 'commented' },
    { id: 'keeper', status: 'unread', starred: true },
  ];
  const state = { existing: { progress: 'new' } };
  const migrated = migrateState(state, library, time);
  assert.deepEqual(migrated, { state, changed: false });
  for (const source of [state, migrated.state]) {
    assert.deepEqual(library.map(record => effectiveState(record, source[record.id], time).progress),
      ['finished', 'reading', 'finished', 'new']);
    assert.deepEqual(library.map(record => effectiveState(record, source[record.id], time).starred),
      [false, true, false, true]);
    assert.equal(effectiveState(library[0], { progress: 'new', starred: false }, time).progress, 'new');
    assert.equal(effectiveState(library[1], { progress: 'let_go', starred: false }, time).starred, false);
  }
  const dated = library.map(record => ({ ...record, added_at: time }));
  assert.deepEqual(splitArrivals(dated, migrated.state, time).arrivals.map(record => record.id), ['keeper']);
});

test('manual state does not inherit automatic commented provenance from library metadata', () => {
  const library = [{ id: 'fiction', status: 'commented', commented_from: 'unread' }];
  const { state } = migrateState({ fiction: { status: 'commented', triaged_at: earlier } }, library, time);
  assert.equal(state.fiction.progress, 'finished');
  assert.equal(state.fiction.triaged_at, time);
});

test('existing v2 entries remain byte-shape equivalent even in a mixed migration', () => {
  const v2 = { progress: 'let_go', position: 0.42, triaged_at: earlier,
    starred: true, progress_changed_at: earlier, last_opened_at: earlier,
    future_tuna_field: ['preserve'], _timestamps: { progress: earlier } };
  const result = migrateState({ kept: v2, old: { status: 'read' } }, [], time);
  assert.deepEqual(result.state.kept, v2);
  assert.equal(result.state.old.progress, 'finished');
  assert.deepEqual(migrateState({ kept: v2 }, [], later), { state: { kept: v2 }, changed: false });
});

test('v2 migration removes legacy residue without changing progress or unrelated timestamps', () => {
  const input = { fiction: { progress: 'reading', position: 0.3, status: 'commented', commented_from: 'read',
    status_changed_at: earlier, _timestamps: { status: earlier, progress: later, tuna: earlier } } };
  const { state, changed } = migrateState(input, [], time);
  assert.equal(changed, true);
  assert.deepEqual(state.fiction, { progress: 'reading', position: 0.3, _timestamps: { progress: later, tuna: earlier } });
  assert.deepEqual(migrateState(state, [], later), { state, changed: false });
});

test('migration retry honors remote legacy edits and unknown fields changed after migration began', () => {
  const base = { fiction: { status: 'unread', starred: false, tuna: { shelf: 'before' }, removed_remote_field: 'old' } };
  const local = migrateState(base, [], time).state;
  const remote = { fiction: { status: 'read', starred: true, status_changed_at: later,
    tuna: { shelf: 'remote' }, remote_only: { keep: true } } };
  const merged = mergeMigratingState(local, remote, base, [], time).fiction;
  assert.equal(merged.progress, 'finished');
  assert.equal(merged.starred, true);
  assert.equal(merged.progress_changed_at, later);
  assert.deepEqual(merged.tuna, { shelf: 'remote' });
  assert.deepEqual(merged.remote_only, { keep: true });
  assert.equal(Object.hasOwn(merged, 'removed_remote_field'), false);
  assert.equal(Object.hasOwn(merged, 'status'), false);
});

test('migration retry preserves local edits while retaining newer independent remote v2 fields', () => {
  const base = { fiction: { status: 'unread', starred: false } };
  const local = migrateState(base, [], time).state;
  local.fiction.starred = true;
  local.fiction._timestamps.starred = later;
  const remote = migrateState(base, [], time).state;
  Object.assign(remote.fiction, { progress: 'reading', position: 0.35, triaged_at: later, progress_changed_at: later, tuna_new: 'retained' });
  Object.assign(remote.fiction._timestamps, { progress: later, position: later, triaged_at: later, progress_changed_at: later });
  const merged = mergeMigratingState(local, remote, base, [], time).fiction;
  assert.equal(merged.starred, true);
  assert.equal(merged.progress, 'reading');
  assert.equal(merged.position, 0.35);
  assert.equal(merged.triaged_at, later);
  assert.equal(merged.tuna_new, 'retained');
});

test('in-flight migration rebase keeps edits queued after the sent snapshot', () => {
  const snapshot = migrateState({ fiction: { status: 'read', starred: false } }, [], time).state;
  const sent = structuredClone(snapshot);
  sent.fiction.tuna = { remote: 'kept' };
  const current = structuredClone(snapshot);
  Object.assign(current.fiction, { progress: 'let_go', position: 0.7, starred: true, progress_changed_at: later, last_opened_at: later });
  for (const field of ['progress', 'position', 'starred', 'progress_changed_at', 'last_opened_at']) current.fiction._timestamps[field] = later;
  const merged = mergeState(current, sent, snapshot).fiction;
  assert.equal(merged.progress, 'let_go');
  assert.equal(merged.position, 0.7);
  assert.equal(merged.starred, true);
  assert.equal(merged.last_opened_at, later);
  assert.deepEqual(merged.tuna, { remote: 'kept' });
});


test('library fallbacks preserve explicit metadata and leave missing summaries absent', () => {
  const old = { created_at: earlier, words: 231, source_type: 'fictional-web', tuna: true };
  assert.deepEqual(libraryFields(old), { ...old, added_at: earlier, read_minutes: 2, source_label: 'fictional-web' });
  assert.equal(Object.hasOwn(libraryFields(old), 'summary'), false);
  assert.equal(Object.hasOwn(old, 'added_at'), false);
  const explicit = { ...old, added_at: later, read_minutes: 4, source_label: 'Fictional journal', summary: 'A supplied summary.' };
  assert.deepEqual(libraryFields(explicit), explicit);
  assert.equal(libraryFields({ words: 230 }).read_minutes, 1);
  assert.equal(libraryFields({}).read_minutes, 0);
});

test('independent kept and hidden connections merge by slug without dropping notes', () => {
  const base = { long_notes: 'Original fictional note', highlights: [], links: [{ slug: 'known', title: 'Known' }], hidden_links: [] };
  const local = { ...base, links: [...base.links, { slug: 'left', title: 'Left' }], hidden_links: ['hide-left'] };
  const remote = { ...base, long_notes: 'Remote fictional note', links: [...base.links, { slug: 'right', title: 'Right' }], hidden_links: ['hide-right'] };
  const merged = mergeNotes(local, remote, base);
  assert.deepEqual(merged.links.map(link => link.slug), ['known', 'left', 'right']);
  assert.deepEqual(merged.hidden_links, ['hide-left', 'hide-right']);
  assert.equal(merged.long_notes, 'Remote fictional note');
  assert.deepEqual(mergeNotes(remote, local, base), merged);
  assert.deepEqual(mergeNotes(merged, remote, base).links, merged.links);
});

test('Undo of a synced Hide removes only that slug, preserving a concurrent independent Hide', () => {
  const base = { long_notes: '', highlights: [], hidden_links: ['undo-me'] };
  const local = { ...base, hidden_links: [] };
  const remote = { ...base, hidden_links: ['undo-me', 'keep-hidden'] };
  assert.deepEqual(mergeNotes(local, remote, base).hidden_links, ['keep-hidden']);
  assert.deepEqual(mergeNotes(remote, local, base).hidden_links, ['keep-hidden']);
});

test('kept-link removals beat an unchanged copy while independent additions and Hides survive', () => {
  const known = { slug: 'known', title: 'Known' };
  const base = { long_notes: 'Original note', links: [known], hidden_links: ['previous'] };
  const local = { ...base, links: [], hidden_links: ['previous', 'local-hidden'] };
  const remote = { ...base, links: [known, known, { slug: 'new', title: 'New' }], hidden_links: ['previous', 'remote-hidden'] };
  const result = mergeNotes(local, remote, base);
  assert.deepEqual(result.links, [{ slug: 'new', title: 'New' }]);
  assert.deepEqual(result.hidden_links, ['local-hidden', 'previous', 'remote-hidden']);
  assert.deepEqual(mergeNotes(remote, local, base), result);
  assert.deepEqual(mergeNotes(result, remote, base), result);
});

test('keeping a previously hidden link clears only its hidden membership across sync', () => {
  const base = { links: [], hidden_links: ['known', 'other'] };
  const local = { links: [{ slug: 'known', title: 'Known' }], hidden_links: ['other'] };
  const remote = { links: [{ slug: 'remote', title: 'Remote' }], hidden_links: ['known', 'other', 'remote-hidden'] };
  const merged = mergeNotes(local, remote, base);
  assert.deepEqual(merged.links.map(link => link.slug), ['known', 'remote']);
  assert.deepEqual(merged.hidden_links, ['other', 'remote-hidden']);
});

test('feeling lucky picks only unread articles and never the open one', () => {
  const items = [{ id: 'a', progress: 'new' }, { id: 'b', progress: 'finished' }, { id: 'c', progress: 'new' }, { id: 'd', progress: 'reading' }, { id: 'e', progress: 'let_go' }];
  assert.equal(pickUnread(items, null, () => 0).id, 'a');
  assert.equal(pickUnread(items, null, () => 0.99).id, 'c');
  assert.equal(pickUnread(items, 'a', () => 0.5).id, 'c');
  assert.equal(pickUnread([{ id: 'b', progress: 'finished' }, { id: 'd', progress: 'reading' }]), null);
  assert.equal(pickUnread([{ id: 'a', progress: 'new' }], 'a'), null);
});

test('collections: a collection field wins, papers and books come from source_type, everything else is Library', async () => {
  const { collectionOf } = await import('../js/model.js');
  assert.equal(collectionOf({ source_type: 'tweet' }), 'library');
  assert.equal(collectionOf({ source_type: 'substack' }), 'library');
  assert.equal(collectionOf({ source_type: 'Paper' }), 'papers');
  assert.equal(collectionOf({ source_type: 'book' }), 'books');
  assert.equal(collectionOf({ source_type: 'textbook' }), 'books');
  assert.equal(collectionOf({ source_type: 'essay', collection: 'papers' }), 'papers');
  assert.equal(collectionOf({ source_type: 'paper', collection: 'nonsense' }), 'papers');
  assert.equal(collectionOf({}), 'library');
});

test('displaySourceLabel shortens author lists of more than two names and leaves shorter lists alone', () => {
  const paper = { source_type: 'paper' };
  const butterfly = 'Wanli Yang, Fei Sun, Xinyu Ma, Xun Liu, Dawei Yin, and Xueqi Cheng';
  const spectral = 'Chi Zhang, Mengqi Zhang, Xiaotian Ye, Runxi Cheng, Zisheng Zhou, Ying Zhou, Pengjie Ren, and Zhumin Chen';
  const three = 'Akshat Gupta, Anurag Rao, and Gopala Anumanchipalli';
  assert.equal(displaySourceLabel(butterfly, paper), 'Yang et al.');
  assert.equal(displaySourceLabel(spectral, paper), 'Zhang et al.');
  assert.equal(displaySourceLabel(three, paper), 'Gupta et al.');
  assert.equal(displaySourceLabel('Alice Smith and Bob Jones', paper), 'Alice Smith and Bob Jones');
  assert.equal(displaySourceLabel('Alice Smith, Bob Jones', paper), 'Alice Smith, Bob Jones');
  assert.equal(displaySourceLabel('Wanli Yang', paper), 'Wanli Yang');
  assert.equal(displaySourceLabel('Paper', paper), 'Paper');
  assert.equal(displaySourceLabel('Ludwig van Beethoven, Ada Lovelace, and Alan Turing', paper), 'van Beethoven et al.');
});

test('displaySourceLabel does not shorten non-paper source labels even when they look like names', () => {
  const venue = 'Bellweather Review';
  assert.equal(displaySourceLabel(venue, { source_type: 'essay' }), venue);
  const ambiguous = 'Maria de la Cruz, John Smith, and Jane Doe';
  assert.equal(displaySourceLabel(ambiguous, { source_type: 'essay' }), ambiguous);
  assert.equal(displaySourceLabel(ambiguous, { collection: 'papers' }), 'de la Cruz et al.');
  assert.equal(displaySourceLabel(ambiguous, { source_type: 'Paper' }), 'de la Cruz et al.');
  assert.equal(isPaper({ source_type: 'paper' }), true);
  assert.equal(isPaper({ collection: 'papers' }), true);
  assert.equal(isPaper({ source_type: 'essay' }), false);
});

test('articleKicker keeps paper author names in normal case and uppercases other sources', () => {
  const butterfly = 'Wanli Yang, Fei Sun, Xinyu Ma, Xun Liu, Dawei Yin, and Xueqi Cheng';
  assert.equal(
    articleKicker({ source_label: butterfly, source_type: 'paper', read_minutes: 18 }),
    'Yang et al. / 18 MIN READ',
  );
  assert.equal(
    articleKicker({ source_label: 'Alice Smith and Bob Jones', collection: 'papers', read_minutes: 7 }),
    'Alice Smith and Bob Jones / 7 MIN READ',
  );
  assert.equal(
    articleKicker({ source_label: 'Bellweather Review', source_type: 'essay', read_minutes: 12 }),
    'BELLWEATHER REVIEW / 12 MIN READ',
  );
  assert.equal(
    articleKicker({ source_type: 'field notes', read_minutes: 4 }),
    'FIELD NOTES / 4 MIN READ',
  );
});

test('source filter options dedupe by the shortened display label and still match each full list', () => {
  const paper = { source_type: 'paper' };
  const a = 'Wanli Yang, Fei Sun, Xinyu Ma, Xun Liu, Dawei Yin, and Xueqi Cheng';
  const aVariant = 'Wanli Yang, Other Person, and Third Author';
  const b = 'Chi Zhang, Mengqi Zhang, Xiaotian Ye, Runxi Cheng, Zisheng Zhou, Ying Zhou, Pengjie Ren, and Zhumin Chen';
  const labels = [...new Set([a, aVariant, b].map(label => displaySourceLabel(label, paper)))].sort();
  assert.deepEqual(labels, ['Yang et al.', 'Zhang et al.']);
  assert.equal(displaySourceLabel(a, paper), 'Yang et al.');
  assert.equal(displaySourceLabel(aVariant, paper), 'Yang et al.');
  assert.ok(displaySourceLabel(b, paper) !== 'Yang et al.');
});


test('concurrent follow-ups survive an independent original edit and bot serialization', async () => {
  const {notesForSync} = await import('../js/store.js');
  const first = {id:'a',date:'2026-01-01T00:00:00Z',text:'First reconsideration'};
  const later = {id:'b',date:'2026-02-01T00:00:00Z',text:'Another thought'};
  const h = {id:'highlight',quote:'Author words',note:'Original',updated_at:first.date};
  const base = {highlights:[h],long_notes:'Separate reflection'};
  const left = {...base,highlights:[{...h,note:'Edited',thoughts:[first]}]};
  const right = {...base,highlights:[{...h,updated_at:later.date,thoughts:[later]}]};
  const merged = mergeNotes(left,right,base);
  assert.deepEqual(merged,mergeNotes(right,left,base));
  assert.equal(merged.highlights[0].note,'Edited');
  assert.deepEqual(merged.highlights[0].thoughts,[first,later]);
  const wire = notesForSync(merged);
  assert.match(wire.highlights[0].note,/Edited[\s\S]*First reconsideration[\s\S]*Another thought/);
  assert.equal(wire.long_notes,'Separate reflection');
  assert.deepEqual(mergeNotes(wire,wire),merged);
});
