import test from 'node:test';
import assert from 'node:assert/strict';
import { activitySchoolOptions, assertDirectorySchool } from '../frontend/src/activity-school-directory.js';
import { resolveSchoolRecord, schoolBelongsToAuthority } from '../frontend/src/screens/shared/activity-form-rules.js';

const catalog = {
  authority_records: [{ id: '341', name: 'עכו' }, { id: '2', name: 'קריית גת' }],
  school_records: [{ school_id: '10', name: 'אלון', authority_id: '341', semel_mosad: '123456' }]
};
const client = { source_id: '1', school_name: 'אייל', authority_name: 'עכו', authority_id: 341, semel_mosad: 220038 };

test('active client without a school FK, quote or activity resolves once by code and name', () => {
  const { school_records: rows } = activitySchoolOptions(catalog, [client, { ...client, source_id: '2' }]);
  assert.equal(rows.length, 2);
  const selected = resolveSchoolRecord(rows, 'אייל', 341);
  assert.equal(selected.school_id, null);
  assert.equal(resolveSchoolRecord(rows, '220038', 341), selected);
  assert.ok(schoolBelongsToAuthority(rows, selected.selectionKey, 341));
  assert.equal(resolveSchoolRecord(rows, 'אייל', 2), null);
  assert.throws(() => assertDirectorySchool(selected, selected.semel_mosad, 341));
});

test('catalog identity survives selection and cannot change before saving', () => {
  const school = { id: 45, semel_mosad: 220038, authority_id: 341, active: 'yes' };
  const linked = { ...catalog, school_records: [...catalog.school_records,
    { ...school, school_id: '45', name: 'אייל' }] };
  const rows = activitySchoolOptions(linked, [{ ...client, school_id: 45 }]).school_records;
  assert.equal(rows.filter(row => row.semel_mosad == 220038).length, 1);
  const selected = resolveSchoolRecord(rows, 'אייל', 341);
  assert.equal(selected.school_id, '45');
  assertDirectorySchool(school, selected.semel_mosad, 341);
  for (const changed of [null, { ...school, active: 'no' }, { ...school, authority_id: 2 }, { ...school, semel_mosad: 123456 }]) {
    assert.throws(() => assertDirectorySchool(changed, selected.semel_mosad, 341));
  }
});

test('canonical FK wins over aliases and homonyms require unambiguous selection', () => {
  const { school_records: rows } = activitySchoolOptions(catalog, [
    { ...client, semel_mosad: 123456 }, { ...client, school_name: 'אלון' }
  ]);
  assert.equal(rows.length, 2);
  assert.equal(resolveSchoolRecord(rows, 'אלון', 341), null);
  assert.equal(resolveSchoolRecord(rows, 'אלון (123456)', 341).school_id, '10');
  assert.equal(resolveSchoolRecord(rows, 'אלון (220038)', 341).source_id, '1');
});

test('missing codes use local names only within the same authority', () => {
  const row = { ...client, semel_mosad: null, authority_id: null, authority_name: 'קרית גת' };
  const { school_records: rows } = activitySchoolOptions(catalog, [row, row, client]);
  assert.equal(rows.length, 3);
  assert.equal(resolveSchoolRecord(rows, 'אייל', 2).authority, 'קריית גת');
  assert.equal(resolveSchoolRecord(rows, 'אייל', 341).semel_mosad, '220038');
});

test('legacy schools remain visible without turning authority contacts into schools', () => {
  const legacy = { ...client, client_type: null, semel_mosad: null };
  const rows = activitySchoolOptions(catalog, [legacy, { ...legacy, school_name: 'עכו' }]).school_records;
  assert.equal(rows.length, 2);
  assert.equal(resolveSchoolRecord(rows, 'אייל', 341).selectionKey, 'contact:1');
});
