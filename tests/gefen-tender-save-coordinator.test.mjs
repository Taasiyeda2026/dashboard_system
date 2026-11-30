import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaveCoordinator, mergeEditedRecords, compareDraft } from '../frontend/src/gefen-tender/save-coordinator.js';

const record = () => ({ id: 'program-test', revision: 4, payload: { text: 'before' } });
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('serializes saves to one record and reads the newest revision at execution', async () => {
  const row = record();
  const writes = [];
  const release = [];
  const queue = createSaveCoordinator({
    write: (args) => new Promise((resolve) => {
      writes.push(args);
      release.push(() => resolve({ id: row.id, revision: args.p_expected_revision + 1, payload: args.p_payload }));
    })
  });
  const first = queue.save(row, { text: 'first' });
  const second = queue.save(row, { text: 'second' });
  await tick();
  assert.equal(writes.length, 1);
  release.shift()();
  await first;
  assert.deepEqual(queue.draft(row.id), { text: 'second' });
  await tick();
  assert.equal(writes.length, 2);
  assert.equal(writes[1].p_expected_revision, 5);
  release.shift()();
  await second;
  assert.equal(row.payload.text, 'second');
  assert.equal(queue.draft(row.id), null);
});

test('failed network save retains draft and a manual retry can succeed', async () => {
  const row = record();
  let fail = true;
  const queue = createSaveCoordinator({ write: async (args) => {
    if (fail) throw new Error('network unavailable');
    return { id: row.id, revision: 5, payload: args.p_payload };
  } });
  await assert.rejects(queue.save(row, { text: 'draft' }), /network/);
  assert.deepEqual(row.payload, { text: 'before' });
  assert.deepEqual(queue.draft(row.id), { text: 'draft' });
  fail = false;
  await queue.save(row, queue.draft(row.id));
  assert.equal(row.payload.text, 'draft');
});

test('revision conflict blocks subsequent automatic overwrites and retains latest draft', async () => {
  const row = record();
  let writes = 0;
  const queue = createSaveCoordinator({ write: async () => {
    writes++;
    throw Object.assign(new Error('revision_conflict'), { code: '40001' });
  } });
  await assert.rejects(queue.save(row, { text: 'draft A' }));
  await assert.rejects(queue.save(row, { text: 'draft B' }));
  assert.equal(writes, 1);
  assert.equal(queue.hasConflict(row.id), true);
  assert.equal(queue.draft(row.id).text, 'draft B');
  assert.equal(row.revision, 4);
});

test('independent records can save concurrently and unchanged payloads are skipped', async () => {
  const one = record(), two = { ...record(), id: 'other' };
  let writes = 0;
  const queue = createSaveCoordinator({ write: async (args) => {
    writes++;
    return { id: args.p_id, revision: 5, payload: args.p_payload };
  } });
  queue.register(one);
  await queue.save(one, one.payload);
  assert.equal(writes, 0);
  await Promise.all([queue.save(one, { text: 'new A' }), queue.save(two, { text: 'new B' })]);
  assert.equal(writes, 2);
  assert.equal(await queue.flush(), true);
});

test('structured edits keep hidden rows and fields not present in the editor', () => {
  const rows = [{ id: 'a', visible: 'old', private_field: 'preserve' }, { id: 'b', hidden: true }];
  assert.deepEqual(mergeEditedRecords(rows, [{ id: 'a', visible: 'new' }]), [
    { id: 'a', visible: 'new', private_field: 'preserve' }, { id: 'b', hidden: true }
  ]);
});

test('conflict comparison merges different areas but never guesses array conflicts', () => {
  const base = { details: { a: 1 }, syllabus: [{ id: 'one', answer: 'old' }] };
  const local = { details: { a: 2 }, syllabus: [{ id: 'one', answer: 'local' }] };
  const remote = { details: { a: 1 }, syllabus: [{ id: 'one', answer: 'remote' }], remoteOnly: true };
  const result = compareDraft(base, local, remote);
  assert.deepEqual(result.merged.details, { a: 2 });
  assert.equal(result.merged.remoteOnly, true);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].key, 'syllabus');
  assert.equal(result.merged.syllabus[0].answer, 'remote');
});

test('baseline remains the last persisted payload even after local structural mutations', async () => {
  const row = { id: 'p1', revision: 1, payload: { experience_records: [{ id: 'old' }] } };
  const queue = createSaveCoordinator({ write: async () => { throw Object.assign(new Error('revision_conflict'), { code: '40001' }); } });
  queue.register(row);
  row.payload.experience_records.push({ id: 'new-local' });
  await assert.rejects(queue.save(row, row.payload), /revision_conflict/);
  assert.equal(queue.baseline(row.id).experience_records.length, 1);
  assert.equal(queue.draft(row.id).experience_records.length, 2);
  const comparison = compareDraft(queue.baseline(row.id), queue.draft(row.id), { experience_records: [{ id: 'old' }, { id: 'new-remote' }] });
  assert.equal(comparison.conflicts[0].key, 'experience_records');
});
