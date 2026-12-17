import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {JSDOM} from 'jsdom';

test('drawer keeps a missing link until explicit selection and unlinks only that activity', async () => {
  const source = readFileSync('frontend/src/screens/activities.js','utf8');
  const binder = source.slice(source.indexOf('function bindContact2027Section('), source.indexOf('function makeOnOpen(contentRoot)'));
  const {document,Event} = new JSDOM(`<form data-drawer-form>
    <section data-contact-2027-section data-school-id="3">
      <select data-contact-2027-select></select>
      <input data-contact-2027-id-input value="54"><input data-contact-2027-ref>
      <input data-contact-2027-hidden-name value="Legacy">
      <button type="button" data-contact-2027-unlink></button>
      <span data-contact-2027-pname></span><span data-contact-2027-prole></span>
      <span data-contact-2027-pphone></span><span data-contact-2027-pemail></span>
    </section></form>`).window;
  const api = {contactsForSchool:async () => [{id:'schools:3',contact_name:'Principal'}]};
  const bind = new Function('api','state','document','canCreateClientContacts',
    binder + '\nreturn bindContact2027Section;')(api,{},document,()=>false);
  bind(document);
  await new Promise(resolve => setImmediate(resolve));
  const section = document.querySelector('section');
  const [id,ref,name] = document.querySelectorAll('input');
  const select = document.querySelector('select');
  assert.equal(select.value, '54');
  assert.deepEqual([id.value,ref.value,name.value,section.dataset.changed],['54','','Legacy',undefined]);
  select.value = 'schools:3';
  select.dispatchEvent(new Event('change'));
  assert.deepEqual([id.value,ref.value,name.value,section.dataset.changed],['','schools:3','Principal','yes']);
  document.querySelector('button').click();
  assert.deepEqual([id.value,ref.value,name.value],['','','']);
});

test('staff actions use only a live matching recipient and retain the original delivery display', () => {
  const source = readFileSync('frontend/src/screens/impact-feedback.js','utf8');
  const body = source.slice(source.indexOf('function slotCardHtml('),source.indexOf('function prePostMetricTableHtml('));
  const campaign = {id:'example', audience:'educational_staff', recipient:{email:'snapshot@example.test'},
    share_contact:{email:'updated@example.test'}};
  const render = runInNewContext(body+'\nslotCardHtml;', {
    canShareEducationalStaffFeedback:()=>true,slotCampaign:()=>campaign,campaignUiStatus:()=>({key:'active'}),
    staffScheduleHtml:()=>'',esc:String,fmtDate:()=>'',programTitle:()=>'',campaignLink:()=>'',feedbackReadOnly:false,
    personalShareLinks:({recipient})=>({email:recipient.email,hasEmail:true}),campaignStatusHtml:()=>''
  });
  const html = () => render({has_contact:true},{audience:'educational_staff',stage:'pre'},{});
  assert.match(html(),/href="updated@example.test"/);
  assert.match(html(),/snapshot@example.test/);
  campaign.share_contact = null;
  assert.doesNotMatch(html(),/data-ifb-share=|data-ifb-copy=|href=/);
});
