import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { fillVerifiedTemplateFile, rowsForForm } from '../frontend/src/gefen-tender/excel-templates.js';

const original = {
  '[Content_Types].xml': strToU8('<Types/>'),
  'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Official" sheetId="1" r:id="rId1"/></sheets></workbook>'),
  'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
  'xl/styles.xml': strToU8('<styleSheet><cellXfs count="1"/></styleSheet>'),
  'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="2"><c r="A2" s="5" t="s"><v>0</v></c><c r="B2" s="2"/><c r="C2"><f>A2+B2</f><v>0</v></c></row></sheetData><mergeCells><mergeCell ref="D1:F1"/></mergeCells><dataValidations count="1"><dataValidation sqref="B2" type="whole"><formula1>0</formula1></dataValidation></dataValidations></worksheet>'),
  'xl/worksheets/sheet2.xml': strToU8('<worksheet>untouched hidden sheet</worksheet>')
};
const stored = { mapping_verified: true, mapping: { sheet: 'Official', columns: { answer: 'A', count: 'B' }, start_row: 2 } };

test('official template fill changes only mapped cell values and preserves every other ZIP entry', async () => {
  const output = unzipSync(await fillVerifiedTemplateFile(zipSync(original), stored, [{ answer: 'א & <test> $&', count: 4 }]));
  assert.deepEqual(Object.keys(output).sort(), Object.keys(original).sort());
  for (const name of Object.keys(original).filter((name) => name !== 'xl/worksheets/sheet1.xml')) {
    assert.deepEqual(output[name], original[name], `${name} must remain byte-identical`);
  }
  const xml = strFromU8(output['xl/worksheets/sheet1.xml']);
  assert.match(xml, /r="A2" s="5" t="inlineStr"/);
  assert.match(xml, /א &amp; &lt;test&gt; \$&amp;/);
  assert.match(xml, /<c r="B2" s="2"><v>4<\/v><\/c>/);
  assert.match(xml, /<f>A2\+B2<\/f>/);
  assert.match(xml, /<mergeCell ref="D1:F1"/);
  assert.match(xml, /<dataValidation sqref="B2"/);
});

test('unverified mappings, absent sheets, formula targets and absent cells fail explicitly', async () => {
  const bytes = zipSync(original);
  await assert.rejects(fillVerifiedTemplateFile(bytes, { ...stored, mapping_verified: false }, [{}]), /טרם אומת/);
  await assert.rejects(fillVerifiedTemplateFile(bytes, { ...stored, mapping: { ...stored.mapping, sheet: 'Missing' } }, [{}]), /אינו קיים/);
  await assert.rejects(fillVerifiedTemplateFile(bytes, { ...stored, mapping: { ...stored.mapping, columns: { answer: 'C' } } }, [{}]), /נוסחה/);
  await assert.rejects(fillVerifiedTemplateFile(bytes, stored, [{}, {}]), /אינו קיים/);
});

test('form 151 extracts only stored criteria without inventing labels or answers', () => {
  assert.deepEqual(rowsForForm(151, { payload: {} }), []);
  const result = rowsForForm(151, { payload: { stem_criteria: [{ group: 'stored', criteria: [{ id: 'c1', students: 'recorded', educators: '' }] }] } });
  assert.equal(result.length, 1);
  assert.equal(result[0].students, 'recorded');
  assert.equal(result[0].educators, '');
  assert.equal(result[0].group_min, '');
});
