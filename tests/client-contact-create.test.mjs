import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { canCreateClientContacts, canManageClientContacts } from '../frontend/src/client-contact-owner.js';

const user = { user_id: '6000', auth_user_id: '906c2fe3-be9e-4264-9ded-ab493482d2a8',
  role: 'operation_manager', is_active: true };
test('creation is identity scoped and independent from ownership', () => {
  assert.ok(canCreateClientContacts({user}));
  assert.ok(!canManageClientContacts({user}));
  for (const patch of [{user_id:'6001'}, {auth_user_id:'other'}, {role:'admin'}, {is_active:false}]) {
    assert.equal(canCreateClientContacts({user:{...user,...patch}}), false);
  }
  for (const [user_id,auth_user_id] of [['7000','aa746ea4-d93e-4df6-bee8-28a87241b68b'],
    ['8000','e9ca304a-4e66-4774-830e-14f1318c4908']]) {
    const state = {user:{user_id,auth_user_id}};
    assert.ok(canManageClientContacts(state) && canCreateClientContacts(state));
  }
});

test('activity drawer saves for the selected school and restores the contact ID on reload', async () => {
  const source = readFileSync('frontend/src/screens/activities.js','utf8');
  const binder = source.slice(source.indexOf('function bindContact2027Section('), source.indexOf('function makeOnOpen(contentRoot)'));
  const rows = [];
  const api = {
    contactsForSchool: async id => rows.filter(row => row.school_id === id),
    createSchoolContact: async fields => {
      const row = {...fields,id:42};
      rows.push(row);
      return row;
    }
  };
  const {document,Event} = new JSDOM(`<form data-drawer-form>
    <input name="school_id" value="1"><input name="school" value="First">
    <input name="authority" value="District">
    <section data-contact-2027-section data-school-id="1">
      <select data-contact-2027-select></select><input data-contact-2027-id-input>
      <button type="button" data-contact-2027-add-btn></button>
      <div data-contact-2027-add-form>
        <input data-new-contact-name value="New"><input data-new-contact-role>
        <input data-new-contact-phone value="0501111111"><input data-new-contact-email>
        <button type="button" data-contact-2027-save-new></button>
      </div>
      <span data-contact-2027-pname></span><span data-contact-2027-prole></span>
      <span data-contact-2027-pphone></span><span data-contact-2027-pemail></span>
    </section></form>`).window;
  const bind = new Function('api','state','document','canCreateClientContacts',
    binder + '\nreturn bindContact2027Section;')(api,{user},document,canCreateClientContacts);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  bind(document);
  document.querySelector('[name=school_id]').value = '2';
  const school = document.querySelector('[name=school]');
  school.value = 'Second';
  school.dispatchEvent(new Event('change',{bubbles:true}));
  await tick();
  document.querySelector('[data-contact-2027-add-btn]').click();
  document.querySelector('[data-contact-2027-save-new]').click();
  await tick();
  assert.equal(rows[0].school_id,'2');
  assert.equal(rows[0].school,'Second');
  assert.equal(document.querySelector('[data-contact-2027-id-input]').value,'42');
  rows.unshift({id:41,school_id:'2',contact_name:'Other'});
  const refreshed = document.createElement('div');
  refreshed.append(document.querySelector('form').cloneNode(true));
  bind(refreshed);
  await tick();
  assert.equal(refreshed.querySelector('select').value,'42');
});
