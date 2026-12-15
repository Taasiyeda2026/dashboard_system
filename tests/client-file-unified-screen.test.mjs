import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const bootstrapDom = new JSDOM('', { url: 'http://localhost/' });
globalThis.localStorage = bootstrapDom.window.localStorage;
globalThis.sessionStorage = bootstrapDom.window.sessionStorage;

const INDEX_FILE = new URL('../index.html', import.meta.url);
const SCREEN_FILE = new URL('../frontend/src/screens/proposals-agreements.js', import.meta.url);
const SW_FILE = new URL('../frontend/sw.js', import.meta.url);
const CONFIG_FILE = new URL('../frontend/src/config.js', import.meta.url);
const INSTRUCTORS_FILE = new URL('../frontend/src/screens/instructors.js', import.meta.url);
const INSTRUCTOR_CONTACTS_FILE = new URL('../frontend/src/screens/instructor-contacts.js', import.meta.url);

const {
  proposalsAgreementsScreen,
  canManageProposalsAgreements,
  clientFacingProposalTypeLabel,
  collapseSemanticDuplicates,
  semanticDuplicateKey,
  isArchivedClientProposal,
  STATUS_LABELS
} = await import('../frontend/src/screens/proposals-agreements.js');

async function withJSDOM(html, fn) {
  const dom = new JSDOM(`<main id="root">${html}</main>`, { url: 'http://localhost/' });
  const saved = {
    document: globalThis.document,
    window: globalThis.window,
    FormData: globalThis.FormData,
    AbortController: globalThis.AbortController,
    CustomEvent: globalThis.CustomEvent,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame
  };
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.FormData = dom.window.FormData;
  globalThis.AbortController = dom.window.AbortController;
  globalThis.CustomEvent = dom.window.CustomEvent;
  const pendingAnimationFrames = new Set();
  globalThis.requestAnimationFrame = (callback) => {
    const handle = dom.window.setTimeout(() => {
      pendingAnimationFrames.delete(handle);
      callback(dom.window.performance.now());
    }, 0);
    pendingAnimationFrames.add(handle);
    return handle;
  };
  globalThis.cancelAnimationFrame = (handle) => {
    pendingAnimationFrames.delete(handle);
    dom.window.clearTimeout(handle);
  };
  try {
    const root = dom.window.document.getElementById('root');
    await fn(root, dom);
  } finally {
    pendingAnimationFrames.forEach((handle) => dom.window.clearTimeout(handle));
    pendingAnimationFrames.clear();
    globalThis.document = saved.document;
    globalThis.window = saved.window;
    globalThis.FormData = saved.FormData;
    globalThis.AbortController = saved.AbortController;
    globalThis.CustomEvent = saved.CustomEvent;
    globalThis.requestAnimationFrame = saved.requestAnimationFrame;
    globalThis.cancelAnimationFrame = saved.cancelAnimationFrame;
  }
}

function stateFor({ manage = false, view = true, role = 'business_development_manager' } = {}) {
  return {
    user: {
      role,
      display_role: role,
      view_proposals_agreements: view,
      manage_proposals_agreements: manage
    },
    effectiveRoutes: ['proposals-agreements']
  };
}

function sampleItems() {
  return [
    { item_name: 'קורס א', gefen_number: '100', quantity: 1, unit_price: 1000, total_price: 1000, sort_order: 1 },
    { item_name: 'קורס ב', gefen_number: '200', quantity: 2, unit_price: 500, total_price: 1000, sort_order: 2 }
  ];
}

test('client file uses a single native implementation without overlay scripts', async () => {
  const index = await readFile(INDEX_FILE, 'utf8');
  const screen = await readFile(SCREEN_FILE, 'utf8');
  assert.match(index, /frontend\/src\/main-with-proposal-pdf-hotfix\.js/);
  assert.doesNotMatch(index, /client-file-overlay\.js/);
  assert.doesNotMatch(index, /client-file-proposal-open\.js/);
  assert.doesNotMatch(index, /client-file-data-adapter\.js/);
  assert.match(screen, /data-pa-client-workspace/);
  assert.match(screen, /טיוטות/);
  assert.match(screen, /ממתינות לאישור/);
  assert.match(screen, /הוחזרו לתיקון/);
  assert.match(screen, /מאושרות וממתינות לשליחה/);
  assert.doesNotMatch(screen, /stopImmediatePropagation/);
});

test('client-file render is data-pure and bind never requests an initial rerender', async () => {
  const state = stateFor({ manage: true, role: 'admin' });
  const data = {
    rows: [{ id: 'pure-1', client_authority: 'חיפה', school_framework: 'אליאנס', school_id: '11', status: 'draft', activity_type_group: 'next_year' }],
    contactOptions: []
  };
  const before = structuredClone(data);
  const html = proposalsAgreementsScreen.render(data, { state });
  assert.deepEqual(data, before, 'render must not mutate the supplied screen data');

  await withJSDOM(html, async (root) => {
    let rerenders = 0;
    assert.doesNotThrow(() => proposalsAgreementsScreen.bind({
      root,
      data: structuredClone(data),
      state,
      api: { readProposalAgreementItems: async () => [] },
      rerender: () => { rerenders += 1; }
    }));
    assert.equal(rerenders, 0, 'bind must not synchronously or implicitly rerender');
  });
});

test('client file displays a duplicated school contact once and keeps the explicit details', async () => {
  const contactBase = {
    client_type: 'school',
    authority_id: 'auth-a',
    school_id: 'school-a',
    authority: 'רשות א',
    school: 'בית ספר א',
    contact_name: 'מיכל כהן'
  };
  const data = {
    rows: [],
    contactOptions: [
      {
        ...contactBase,
        id: 'school-a',
        source_id: 'school-a',
        source_table: 'schools',
        contact_role: 'מנהל/ת',
        phone: '03-1111111'
      },
      {
        ...contactBase,
        id: 'contact-17',
        source_id: 'contact-17',
        source_table: 'contacts_schools',
        contact_role: 'מנהלת',
        mobile: '050-2222222',
        email: 'michal@example.org'
      }
    ]
  };

  await withJSDOM(proposalsAgreementsScreen.render(data, { state: stateFor({ role: 'admin' }) }), async (root, dom) => {
    proposalsAgreementsScreen.bind({ root, data, state: stateFor({ role: 'admin' }), api: {} });
    const search = root.querySelector('[data-pa-client-search]');
    search.value = 'בית ספר א';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    root.querySelector('[data-pa-open-client]')?.click();
    const clientFileText = root.querySelector('[data-pa-client-file]')?.textContent || '';
    assert.equal((clientFileText.match(/מיכל כהן/g) || []).length, 1);
    assert.match(clientFileText, /מנהלת/);
    assert.match(clientFileText, /050-2222222/);
    assert.match(clientFileText, /michal@example\.org/);
  });
});

test('client file labels an 08 landline as phone and displays the duplicated principal once', async () => {
  const data = {
    rows: [],
    contactOptions: [
      {
        client_type: 'school', authority_id: '468', school_id: '2057', authority: 'אשכול', school: 'מרחבי אשכול',
        contact_name: 'שחר ברט', contact_role: 'מנהל/ת בית ספר', phone: '08-666-6666',
        source_table: 'schools', source_id: '2057'
      },
      {
        client_type: 'school', authority_id: '468', school_id: '2057', authority: 'אשכול', school: 'מרחבי אשכול',
        contact_name: ' שחר   ברט ', contact_role: 'מנהלת בית ספר', phone: '08-666-6666',
        mobile: '08-666-6666', email: 'school-mgr@n-e.org.il',
        source_table: 'contacts_schools', source_id: '399'
      }
    ]
  };

  await withJSDOM(proposalsAgreementsScreen.render(data, { state: stateFor({ role: 'admin' }) }), async (root, dom) => {
    proposalsAgreementsScreen.bind({ root, data, state: stateFor({ role: 'admin' }), api: {} });
    const search = root.querySelector('[data-pa-client-search]');
    search.value = 'מרחבי אשכול';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    root.querySelector('[data-pa-open-client]')?.click();
    const clientFileText = root.querySelector('[data-pa-client-file]')?.textContent || '';
    assert.equal((clientFileText.match(/שחר\s+ברט/g) || []).length, 1);
    assert.match(clientFileText, /טלפון:\s*08-666-6666/);
    assert.doesNotMatch(clientFileText, /נייד:\s*08-666-6666/);
    assert.match(clientFileText, /school-mgr@n-e\.org\.il/);
  });
});

const owner = {user_id:'7000',auth_user_id:'aa746ea4-d93e-4df6-bee8-28a87241b68b'};
async function withContactScreen(user,fn) {
  const state=stateFor({ manage:true,role:'admin' });
  Object.assign(state.user,user);
  const data={rows:[{id:'p',client_type:'school',school_framework:'ריגלר',client_authority:'נתניה',school_id:9,authority_id:5}],contactOptions:[]};
  await withJSDOM(proposalsAgreementsScreen.render(data,{state}),async(root,dom)=>{
    const changes=[];
    const contacts=[{ref:'schools:9',contact_name:'Principal'},{ref:'contacts_schools:9',contact_name:'Test',mobile:'0501111111'},
      {ref:'finance_school_invoice_recipients:9',contact_name:'Billing',email:'test@example.test'}];
    const api={
      clientFileContacts:async()=>({data:structuredClone(contacts)}),
      manageClientContact:async params=>{
        changes.push(params);
        const c=contacts.find(c=>c.ref===params.p_ref);
        Object.assign(c,params.p_fields,{archived:params.p_action==='archive'});
        if(params.p_duplicate)contacts.find(c=>c.ref===params.p_duplicate).archived=true;
        return {data:c};
      },
      addContact:async ({row})=>{
        assert.equal(row.id,undefined);assert.equal(row.source_table,undefined);
        contacts.push({...row,ref:'contacts_schools:91'});return {ok:true,row:{...row,id:91}};
      }
    };
    dom.window.confirm=()=>true;
    proposalsAgreementsScreen.bind({root,data,state,api});
    const search=root.querySelector('[data-pa-client-search]');
    search.value='ריגלר';search.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
    await new Promise(r=>setTimeout(r,320));
    root.querySelector('[data-pa-open-client]').click();
    const tick=()=>new Promise(r=>setTimeout(r,15));
    await tick();
    const submit=async form=>{form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));await tick();};
    await fn(root,changes,submit,tick);
  });
}
test('owner edits exact source, refreshes, archives, restores and explicitly merges',async()=>{
  await withContactScreen(owner,async(root,changes,submit,tick)=>{
    root.querySelector('[data-pa-client-edit-contact="contacts_schools:9"]').click();
    const form=root.querySelector('[data-pa-client-contact-form]');
    form.elements.contact_name.value='Updated';
    await submit(form);
    assert.equal(changes[0].p_ref,'contacts_schools:9');
    assert.match(root.textContent,/Updated/);
    root.querySelector('[data-pa-client-delete-contact="schools:9"]').click();await tick();
    root.querySelector('[data-contact-restore="schools:9"]').click();await tick();
    root.querySelector('[data-contact-primary="contacts_schools:9"]').click();
    const merge=root.querySelector('[data-merge-contact]');
    assert.equal(changes.length,3);
    await submit(merge);
    assert.equal(changes[3].p_duplicate,'schools:9');
    assert.equal(changes[3].p_ref,'contacts_schools:9');
  });
});
for (const role of ['admin','finance','operation_manager','business_development_manager','activities_manager']) {
  test('contact editor saves and reloads without advanced controls: '+role, async()=>{
    await withContactScreen({role,user_id:'123'},async(root,changes,submit)=>{
      assert.equal(root.querySelector('[data-pa-client-add-contact],[data-pa-client-delete-contact],[data-contact-primary],[data-contact-restore]'),null);
      root.querySelector('[data-pa-client-edit-contact="contacts_schools:9"]').click();
      const form=root.querySelector('[data-pa-client-contact-form]');
      form.elements.contact_name.value='Edited '+role;
      form.elements.email.value='primary@example.test';
      form.elements.additional_emails.value='a@example.test,b@example.test';
      await submit(form);
      assert.equal(changes[0].p_action,'edit');
      assert.deepEqual(changes[0].p_fields.additional_emails,['a@example.test','b@example.test']);
      assert.ok(root.textContent.includes('Edited '+role));
      assert.ok(root.querySelector('a[href="mailto:primary@example.test"]'));
    });
  });
}
test('unauthorized role with mismatched identity sees no contact actions',async()=>{
  await withContactScreen({...owner,user_id:'8000',role:'domain_manager'},async(root)=>{
    assert.match(root.textContent,/Billing/);
    assert.equal(root.querySelector('[data-pa-client-add-contact],[data-pa-client-edit-contact],[data-pa-client-delete-contact],[data-contact-primary]'),null);
  });
});
test('new client-file contact uses server identity and refreshed catalog',async()=>{
  await withContactScreen({user_id:'8000',auth_user_id:'e9ca304a-4e66-4774-830e-14f1318c4908'},async(root,changes,submit)=>{
    root.querySelector('[data-pa-client-add-contact]').click();
    const form=root.querySelector('[data-pa-client-contact-form]');
    form.elements.contact_name.value='New';form.elements.mobile.value='0501234567';
    await submit(form);
    assert.ok(root.querySelector('[data-pa-client-edit-contact="contacts_schools:91"]'));
    assert.equal(changes.length,0);
  });
});

test('school contact insert sanitizes null identity before reaching Supabase', async () => {
  const apiSource = await readFile(new URL('../frontend/src/api.js', import.meta.url), 'utf8');
  assert.match(apiSource, /if \(nextRow\.id == null \|\| nextRow\.id === ''\) delete nextRow\.id;/);
  assert.match(apiSource, /delete nextRow\.source_id;/);
  assert.match(apiSource, /delete nextRow\.source_table;/);
  assert.match(apiSource, /from\('contacts_schools'\)\.insert\(nextRow\)\.select\(\)\.single\(\)/);
});

test('combined activity-group metadata cannot recurse while the client-file screen renders', () => {
  const data = {
    rows: [],
    contactOptions: [],
    proposalActivityGroups: [{
      group_key: 'combined',
      display_name: 'הצעה משולבת',
      template_key: 'combined',
      included_group_keys: ['summer', 'next_year'],
      is_combined: true,
      is_active: true
    }],
    proposalActivityPricing: [{ proposal_group: 'combined', activity_name: 'חבילה' }]
  };
  assert.doesNotThrow(() => proposalsAgreementsScreen.render(data, { state: stateFor() }));
});

test('a pending client search cannot update a replaced or detached screen root', async () => {
  const state = stateFor();
  const data = {
    rows: [{ id: 'timer-1', client_authority: 'חיפה', school_framework: 'אליאנס', school_id: '11', status: 'draft', activity_type_group: 'next_year' }],
    contactOptions: []
  };
  await withJSDOM(proposalsAgreementsScreen.render(data, { state }), async (root, dom) => {
    proposalsAgreementsScreen.bind({ root, data: structuredClone(data), state, api: { readProposalAgreementItems: async () => [] } });
    const input = root.querySelector('[data-pa-client-search]');
    input.value = 'אל';
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    root.innerHTML = '<p data-replacement>מסך חלופי</p>';
    await new Promise((resolve) => setTimeout(resolve, 320));
    assert.ok(root.querySelector('[data-replacement]'));
    assert.equal(root.querySelector('[data-pa-client-search-results]'), null);
  });
});

test('view-only users do not see management actions; managers do', async () => {
  const viewState = stateFor({ manage: false, role: 'business_development_manager' });
  const manageState = stateFor({ manage: true, role: 'admin' });
  assert.equal(canManageProposalsAgreements(viewState), false);
  assert.equal(canManageProposalsAgreements(manageState), true);

  const row = {
    id: 'p1',
    client_authority: 'נתניה',
    school_framework: 'ריגלר',
    activity_type_group: 'next_year',
    status: 'approved',
    proposal_date: '2026-06-28',
    total_amount: 22600,
    version_number: 1,
    school_id: '1'
  };
  const data = { rows: [row], contactOptions: [] };

  const viewHtml = proposalsAgreementsScreen.render(data, { state: viewState });
  const manageHtml = proposalsAgreementsScreen.render(data, { state: manageState });
  assert.doesNotMatch(viewHtml, /לקוח אחר/);
  assert.doesNotMatch(manageHtml, /לקוח אחר/);
  assert.match(viewHtml, /\+ הצעה חדשה/);
  assert.match(manageHtml, /\+ הצעה חדשה/);

  await withJSDOM(viewHtml, async (root, dom) => {
    const api = { readProposalAgreementItems: async () => [] };
    proposalsAgreementsScreen.bind({ root, data: structuredClone(data), state: viewState, api });
    const search = root.querySelector('[data-pa-client-search]');
    search.value = 'ריגלר';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    root.querySelector('[data-pa-open-client]')?.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(root.querySelector('[data-pa-client-file]'), 'view-only can open client file');
    assert.equal(root.querySelector('[data-pa-client-add-other]'), null);
    assert.ok(root.querySelector('[data-pa-client-add-proposal]'), 'all screen users can start a new proposal');
    assert.equal(root.querySelector('[data-pa-client-add-contact]'), null);
    assert.equal(root.querySelector('[data-pa-clone-row]'), null);
  });

  await withJSDOM(manageHtml, async (root, dom) => {
    const api = { readProposalAgreementItems: async () => [] };
    proposalsAgreementsScreen.bind({ root, data: structuredClone(data), state: manageState, api });
    const search = root.querySelector('[data-pa-client-search]');
    search.value = 'ריגלר';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    root.querySelector('[data-pa-open-client]')?.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(root.querySelector('[data-pa-client-file]'), 'manager can open client file');
    assert.ok(root.querySelector('[data-pa-client-add-proposal]'));
    assert.equal(root.querySelector('[data-pa-client-add-contact]'),null);
    assert.ok(root.querySelector('[data-pa-clone-row]'));
  });
});

test('proposal type labels never expose combined or technical aliases', () => {
  assert.equal(clientFacingProposalTypeLabel({ activity_type_group: 'next_year' }), 'תשפ״ז');
  assert.equal(clientFacingProposalTypeLabel({ activity_type_group: 'summer' }), 'קיץ');
  assert.equal(clientFacingProposalTypeLabel({ activity_type_group: 'tour' }), 'סיור');
  assert.equal(clientFacingProposalTypeLabel({ activity_type_group: 'combined' }), '—');
  assert.equal(clientFacingProposalTypeLabel({ activity_type_group: 'הצעה משולבת' }), '—');
  assert.equal(clientFacingProposalTypeLabel({ activity_type_group: 'combined', template_key: 'summer' }), 'קיץ');
  assert.equal(clientFacingProposalTypeLabel({ activity_type_group: 'weird_unknown_type' }), '—');
  const labels = ['next_year', 'summer', 'tour', 'combined', 'הצעה משולבת']
    .map((v) => clientFacingProposalTypeLabel({ activity_type_group: v }));
  assert.ok(!labels.includes('combined'));
  assert.ok(!labels.includes('הצעה משולבת'));
  assert.ok(!labels.includes('next_year'));
  assert.ok(!labels.includes('summer'));
  assert.ok(!labels.includes('tour'));
});

test('combined does not produce console.warn; truly unknown values do', () => {
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    // Known internal combined values — must resolve silently (no warn).
    assert.equal(clientFacingProposalTypeLabel({ activity_type_group: 'combined' }), '—');
    assert.equal(clientFacingProposalTypeLabel({ activity_type_group: 'הצעה משולבת' }), '—');
    clientFacingProposalTypeLabel({ activity_type_group: 'קיץ תשפ״ו ושנת הלימודים תשפ״ז' });
    assert.equal(warnings.length, 0, `expected no warnings for combined values, got: ${warnings.join(', ')}`);

    // Truly unknown value — must still warn.
    assert.equal(clientFacingProposalTypeLabel({ activity_type_group: 'weird_unknown_type' }), '—');
    assert.equal(warnings.length, 1, 'expected exactly one warning for weird_unknown_type');
    assert.ok(
      warnings[0].includes('weird_unknown_type'),
      `warning should mention the unknown value, got: ${warnings[0]}`
    );
  } finally {
    console.warn = origWarn;
  }
});

test('semantic duplicates collapse to the PDF canonical row', () => {
  const items = sampleItems();
  const base = {
    client_authority: 'נתניה',
    school_framework: 'חט״ב תיכון ריגלר',
    activity_type_group: 'next_year',
    proposal_date: '2026-06-28',
    total_amount: 22600,
    status: 'sent',
    created_at: '2026-06-01T10:00:00Z',
    updated_at: '2026-06-02T10:00:00Z'
  };
  const withPdf = {
    ...base,
    id: 'canonical-pdf',
    final_pdf_path: 'proposals/a.pdf',
    final_pdf_file_name: 'a.pdf',
    document_snapshot: { items },
    sent_at: '2026-06-28T12:00:00Z'
  };
  const duplicate = {
    ...base,
    id: 'duplicate-empty',
    created_at: '2026-06-03T10:00:00Z',
    updated_at: '2026-06-04T10:00:00Z'
  };
  const different = {
    ...base,
    id: 'different-items',
    document_snapshot: {
      items: [{ item_name: 'סיור אחר', gefen_number: '9', quantity: 1, unit_price: 500, total_price: 500, sort_order: 1 }]
    }
  };

  assert.equal(
    semanticDuplicateKey(withPdf, items),
    semanticDuplicateKey(duplicate, items)
  );

  const collapsed = collapseSemanticDuplicates([duplicate, withPdf, different], {
    'canonical-pdf': items,
    'duplicate-empty': items,
    'different-items': different.document_snapshot.items
  });
  assert.equal(collapsed.rows.length, 2);
  assert.equal(collapsed.rows.find((row) => row.id === 'canonical-pdf' || row.id === 'duplicate-empty')?.id, 'canonical-pdf');
  assert.ok(collapsed.duplicateIds.includes('duplicate-empty'));
  assert.ok(collapsed.rows.some((row) => row.id === 'different-items'));
});

test('archive rules keep plain sent current and put superseded/cancelled in archive only', () => {
  const currentSent = { id: 's1', status: 'sent', version_number: 1, proposal_series_id: 'series-a' };
  const oldVersion = { id: 's0', status: 'sent', version_number: 1, proposal_series_id: 'series-b' };
  const newVersion = { id: 's2', status: 'draft', version_number: 2, proposal_series_id: 'series-b', supersedes_proposal_id: 's0' };
  const cancelled = { id: 'c1', status: 'cancelled', version_number: 1 };
  const all = [currentSent, oldVersion, newVersion, cancelled];

  assert.equal(isArchivedClientProposal(currentSent, all), false);
  assert.equal(isArchivedClientProposal(oldVersion, all), true);
  assert.equal(isArchivedClientProposal(newVersion, all), false);
  assert.equal(isArchivedClientProposal(cancelled, all), true);

  const current = all.filter((row) => !isArchivedClientProposal(row, all));
  const archive = all.filter((row) => isArchivedClientProposal(row, all));
  assert.equal(current.filter((row) => archive.some((other) => other.id === row.id)).length, 0);
  assert.ok(current.some((row) => row.id === 's1'));
  assert.ok(archive.some((row) => row.id === 's0'));
  assert.ok(archive.some((row) => row.id === 'c1'));
});

test('כל ההצעות opens the legacy proposals table immediately', async () => {
  const viewState = stateFor({ manage: true, role: 'admin' });
  const data = {
    rows: [
      { id: '1', client_authority: 'נתניה', school_framework: 'ריגלר', activity_type_group: 'next_year', status: 'draft', proposal_date: '2026-06-28', total_amount: 22600 },
      { id: '2', client_authority: 'תל אביב', school_framework: 'אלון', activity_type_group: 'summer', status: 'draft', proposal_date: '2026-05-01', total_amount: 1000 }
    ],
    contactOptions: []
  };
  const html = proposalsAgreementsScreen.render(data, { state: viewState });
  await withJSDOM(html, async (root, dom) => {
    const api = { readProposalAgreementItems: async () => [] };
    proposalsAgreementsScreen.bind({ root, data: structuredClone(data), state: viewState, api });
    root.querySelector('[data-pa-client-all-proposals]')?.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(root.querySelector('[data-pa-client-all]'), null, 'must not show the card-list intermediate screen');
    assert.equal(root.querySelector('.ds-page-header__title')?.textContent, 'תיק לקוח');
    const legacy = root.querySelector('[data-pa-all-proposals-table]');
    assert.ok(legacy);
    assert.equal(legacy.getAttribute('aria-hidden'), 'false');
    assert.ok(root.querySelector('[data-pa-back-to-client-home]'));
    assert.match(root.querySelector('[data-pa-back-to-client-home]')?.textContent || '', /חזרה לתיק הלקוח/);
    assert.ok(root.querySelector('[data-pa-search]'));
    assert.ok(root.querySelector('[data-pa-filter="activity_type_group"]'));
    assert.ok(root.querySelector('[data-pa-filter="status"]'));
    assert.ok(root.querySelector('[data-pa-table-body]'));
    assert.match(root.querySelector('[data-pa-table-body]')?.textContent || '', /נתניה/);
    assert.match(root.querySelector('[data-pa-table-body]')?.textContent || '', /תל אביב/);
    root.querySelector('[data-pa-tab="new"]')?.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(root.querySelector('[data-pa-screen]')?.dataset.paViewMode, 'proposal-editor');
    assert.equal(legacy.getAttribute('aria-hidden'), 'true', 'editor replaces the proposal table');
    assert.equal(root.querySelector('[data-pa-screen-tabs]')?.getAttribute('aria-hidden'), 'true', 'editor hides list tabs');
    assert.equal(root.querySelectorAll('[data-pa-form]').length, 1, 'the existing editor is mounted exactly once');
    assert.match(root.querySelector('[data-pa-cancel-form]')?.textContent || '', /חזרה לכל ההצעות/);
    root.querySelector('[data-pa-cancel-form]')?.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(root.querySelector('[data-pa-screen]')?.dataset.paViewMode, 'all-proposals');
    assert.equal(legacy.getAttribute('aria-hidden'), 'false');
    const search = root.querySelector('[data-pa-search]');
    search.value = 'נתניה';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 350));
    assert.match(root.querySelector('[data-pa-table-body]')?.textContent || '', /נתניה/);
    assert.doesNotMatch(root.querySelector('[data-pa-table-body]')?.textContent || '', /תל אביב/);
    root.querySelector('[data-pa-back-to-client-home]')?.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(root.querySelector('[data-pa-client-home]'));
    assert.equal(root.querySelector('.ds-page-header__title')?.textContent, 'תיק לקוח');
    assert.equal(root.querySelector('[data-pa-all-proposals-table]')?.getAttribute('aria-hidden'), 'true');
  });
});

test('opening a board proposal opens details by id and returns to home queues', async () => {
  const viewState = stateFor({ manage: true, role: 'admin' });
  const row = {
    id: 'exact-id-77',
    client_authority: 'מטה יהודה',
    school_framework: 'מטה יהודה',
    activity_type_group: 'next_year',
    status: 'approved',
    proposal_date: '2026-06-28',
    total_amount: 85000,
    final_pdf_path: 'x.pdf',
    version_number: 1,
    school_id: '77'
  };
  const data = { rows: [row], contactOptions: [] };
  const html = proposalsAgreementsScreen.render(data, { state: viewState });
  await withJSDOM(html, async (root) => {
    const api = { readProposalAgreementItems: async () => sampleItems() };
    proposalsAgreementsScreen.bind({ root, data: structuredClone(data), state: viewState, api });
    const queueBtn = root.querySelector('[data-pa-open-proposal-id="exact-id-77"]');
    assert.ok(queueBtn, 'approved proposal should appear on the treatment board');
    assert.equal(queueBtn.getAttribute('data-pa-return-to'), 'home');
    queueBtn.click();
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(root.querySelector('[data-pa-proposal-detail]'), 'proposal detail opens immediately');
    assert.equal(root.querySelector('[data-pa-client-file]'), null, 'must not open client file first');
    assert.equal(root.querySelector('[data-pa-client-home]'), null, 'must leave the home board');
    assert.equal(root.querySelector('[data-pa-client-all]'), null, 'must not open all-proposals card list');
    assert.ok(root.querySelector('[data-pa-drawer][data-pa-drawer-id="exact-id-77"]'));
    assert.equal(root.querySelector('[data-pa-screen]')?.dataset.paViewMode, 'proposal-details');
    assert.equal(root.querySelector('[data-pa-all-proposals-table]')?.getAttribute('aria-hidden'), 'true');
    assert.equal(root.querySelectorAll('.ds-pa-proposal-info-grid > .ds-pa-info-card').length, 3);
    assert.ok(root.querySelector('.ds-pa-activities-wide'), 'activities use the full-width region below the cards');
    assert.match(root.querySelector('[data-pa-proposal-detail-back]')?.textContent || '', /חזרה לתיק הלקוח/);
    assert.equal(root.querySelector('.ds-page-header__title')?.textContent, 'תיק לקוח');
    // Board open must not activate the all-proposals table as an intermediate step.
    assert.equal(root.querySelector('[data-pa-all-proposals-table]')?.getAttribute('aria-hidden'), 'true');
    root.querySelector('[data-pa-proposal-detail-back]')?.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(root.querySelector('[data-pa-client-home]'), 'back returns to client-file home');
    assert.ok(root.querySelector('[data-pa-client-queues]'), 'treatment board queues are restored');
    assert.equal(root.querySelector('[data-pa-proposal-detail]'), null);
    assert.equal(root.querySelector('.ds-page-header__title')?.textContent, 'תיק לקוח');
  });
});

test('opening a proposal from a client file returns to that client file', async () => {
  const viewState = stateFor({ manage: true, role: 'admin' });
  const row = {
    id: 'client-prop-9',
    client_authority: 'נתניה',
    school_framework: 'ריגלר',
    activity_type_group: 'summer',
    status: 'draft',
    proposal_date: '2026-06-01',
    total_amount: 1200,
    version_number: 1,
    school_id: '9'
  };
  const data = { rows: [row], contactOptions: [] };
  const html = proposalsAgreementsScreen.render(data, { state: viewState });
  await withJSDOM(html, async (root, dom) => {
    const api = { readProposalAgreementItems: async () => [] };
    proposalsAgreementsScreen.bind({ root, data: structuredClone(data), state: viewState, api });
    const search = root.querySelector('[data-pa-client-search]');
    search.value = 'ריגלר';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    root.querySelector('[data-pa-open-client]')?.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(root.querySelector('[data-pa-client-file]'));
    root.querySelector('[data-pa-open-proposal-id="client-prop-9"]')?.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(root.querySelector('[data-pa-proposal-detail]'));
    assert.equal(root.querySelector('[data-pa-client-file]'), null);
    root.querySelector('[data-pa-proposal-detail-back]')?.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(root.querySelector('[data-pa-client-file]'));
    assert.match(root.querySelector('[data-pa-client-file]')?.textContent || '', /ריגלר|נתניה/);
  });
});

test('opening a proposal from all-proposals table returns to the table with filters', async () => {
  const viewState = stateFor({ manage: true, role: 'admin' });
  const data = {
    rows: [
      { id: 'row-a', client_authority: 'מטה יהודה', school_framework: 'מטה יהודה', activity_type_group: 'next_year', status: 'approved', proposal_date: '2026-06-28', total_amount: 85000 },
      { id: 'row-b', client_authority: 'נתניה', school_framework: 'ריגלר', activity_type_group: 'summer', status: 'draft', proposal_date: '2026-05-01', total_amount: 1000 }
    ],
    contactOptions: []
  };
  const html = proposalsAgreementsScreen.render(data, { state: viewState });
  await withJSDOM(html, async (root, dom) => {
    const api = { readProposalAgreementItems: async () => [] };
    proposalsAgreementsScreen.bind({ root, data: structuredClone(data), state: viewState, api });
    root.querySelector('[data-pa-client-all-proposals]')?.click();
    await new Promise((r) => setTimeout(r, 0));
    const search = root.querySelector('[data-pa-search]');
    search.value = 'מטה';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 350));
    assert.match(root.querySelector('[data-pa-table-body]')?.textContent || '', /מטה יהודה/);
    assert.doesNotMatch(root.querySelector('[data-pa-table-body]')?.textContent || '', /נתניה/);
    root.querySelector('[data-pa-row-id="row-a"]')?.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(root.querySelector('[data-pa-proposal-detail]'));
    assert.match(root.querySelector('[data-pa-proposal-detail-back]')?.textContent || '', /חזרה לכל ההצעות/);
    root.querySelector('[data-pa-proposal-detail-back]')?.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(root.querySelector('[data-pa-proposal-detail]'), null);
    assert.equal(root.querySelector('.ds-page-header__title')?.textContent, 'תיק לקוח');
    assert.equal(root.querySelector('[data-pa-all-proposals-table]')?.getAttribute('aria-hidden'), 'false');
    assert.equal(root.querySelector('[data-pa-search]')?.value, 'מטה', 'filters must be preserved');
    assert.match(root.querySelector('[data-pa-table-body]')?.textContent || '', /מטה יהודה/);
    assert.doesNotMatch(root.querySelector('[data-pa-table-body]')?.textContent || '', /נתניה/);
  });
});

test('service worker version and activate-only cache cleanup', async () => {
  const sw = await readFile(SW_FILE, 'utf8');
  const config = await readFile(CONFIG_FILE, 'utf8');
  assert.match(sw, /const CACHE_VERSION = \d+;/);
  const installBlock = sw.match(/self\.addEventListener\('install',[\s\S]*?\n\}\);/)?.[0] || '';
  assert.doesNotMatch(installBlock, /deleteOutdatedCaches\(/);
  assert.match(sw, /self\.addEventListener\('activate'[\s\S]*deleteOutdatedCaches\(/);
  assert.match(sw, /clients\.claim/);
  assert.match(sw, /isApiLikeUrl/);
  assert.match(config, /proposal-error-return-20260802-v1/);
});

test('contact deletion and PDF flow use exact ids without a manual file picker', async () => {
  const [screenSource, apiSource] = await Promise.all([
    readFile(SCREEN_FILE, 'utf8'),
    readFile(new URL('../frontend/src/api.js', import.meta.url), 'utf8')
  ]);
  assert.match(screenSource, /data-pa-client-delete-contact/);
  assert.match(screenSource, /contactRestore\?'restore':'archive',ref/);
  assert.match(apiSource, /deleteSchoolContact:\s*async \(contactId\)/);
  assert.match(apiSource, /p_action:'archive',p_ref:'contacts_schools:'/);
  assert.doesNotMatch(screenSource, /data-pa-legacy-pdf-input|העלאת PDF סופי להצעה ישנה/);
  assert.match(screenSource, /ds-pa-proposal-info-grid/);
  assert.match(apiSource, /upsert:\s*false/);
});

test('STATUS_LABELS remain available for filters', () => {
  assert.equal(STATUS_LABELS.sent, 'נשלח');
  assert.equal(STATUS_LABELS.draft, 'טיוטה');
});

test('instructors screens bind explicit navigation handlers', async () => {
  const instructors = await readFile(INSTRUCTORS_FILE, 'utf8');
  const contacts = await readFile(INSTRUCTOR_CONTACTS_FILE, 'utf8');
  assert.match(instructors, /app:navigate[\s\S]*instructor-contacts/);
  assert.match(contacts, /app:navigate[\s\S]*instructors/);
});

test('client file home header has title only and centered search toolbar', async () => {
  const html = proposalsAgreementsScreen.render({ rows: [], contactOptions: [] }, {
    state: {
      user: { role: 'admin', display_role: 'admin', manage_proposals_agreements: true, view_proposals_agreements: true },
      effectiveRoutes: ['proposals-agreements']
    }
  });
  assert.match(html, /ds-page-header__title">תיק לקוח/);
  assert.doesNotMatch(html, /ds-page-header__subtitle/);
  assert.doesNotMatch(html, /ממתינות לטיפול/);
  assert.match(html, /ds-client-toolbar/);
  assert.match(html, /width:420px/);
  assert.match(html, /ds-client-toolbar-button/);
  assert.match(html, /flex-wrap:nowrap/);
});

test('home board has no close (X) button before a client is opened, and an opened archive starts closed', async () => {
  const manageState = stateFor({ manage: true, role: 'admin' });
  const current = { id: 'v1', client_authority: 'נתניה', school_framework: 'ריגלר', activity_type_group: 'next_year', status: 'sent', proposal_date: '2026-05-01', total_amount: 1000, version_number: 1, school_id: '1' };
  const archived = { id: 'v0', client_authority: 'נתניה', school_framework: 'ריגלר', activity_type_group: 'next_year', status: 'sent', proposal_date: '2026-04-01', total_amount: 900, version_number: 1, archived_at: '2026-04-02T00:00:00Z', school_id: '1' };
  const data = { rows: [current, archived], contactOptions: [] };
  const html = proposalsAgreementsScreen.render(data, { state: manageState });
  assert.equal(html.match(/data-pa-client-close/g), null, 'no close (X) button before any client file is open');
  await withJSDOM(html, async (root, dom) => {
    const api = { readProposalAgreementItems: async () => [] };
    proposalsAgreementsScreen.bind({ root, data: structuredClone(data), state: manageState, api });
    assert.equal(root.querySelector('[data-pa-client-close]'), null, 'home board still has no close button before opening a client');
    const search = root.querySelector('[data-pa-client-search]');
    search.value = 'ריגלר';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    root.querySelector('[data-pa-open-client]')?.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(root.querySelector('[data-pa-client-close]'), 'an X exists once a client file is open');
    const archiveDetails = root.querySelector('.ds-client-archive');
    assert.ok(archiveDetails, 'archive section renders');
    assert.equal(archiveDetails.hasAttribute('open'), false, 'archive must be collapsed by default');
  });
});

test('view-only users can see and open the sent-PDF action; users without access get none', async () => {
  const viewState = stateFor({ manage: false, role: 'business_development_manager' });
  const noAccessState = { user: { role: 'instructor', display_role: 'instructor' }, effectiveRoutes: [] };
  const row = {
    id: 'sent-pdf-1',
    client_authority: 'נתניה',
    school_framework: 'ריגלר',
    activity_type_group: 'summer',
    status: 'sent',
    proposal_date: '2026-06-28',
    total_amount: 5000,
    final_pdf_path: 'proposals/x/sent/1.pdf',
    version_number: 1,
    school_id: '1'
  };
  const data = { rows: [row], contactOptions: [] };

  const noAccessHtml = proposalsAgreementsScreen.render(data, { state: noAccessState });
  assert.match(noAccessHtml, /אין לך הרשאה לצפות במסך זה/, 'a user without proposals access must not see the screen');

  const viewHtml = proposalsAgreementsScreen.render(data, { state: viewState });
  await withJSDOM(viewHtml, async (root, dom) => {
    const api = { readProposalAgreementItems: async () => [] };
    proposalsAgreementsScreen.bind({ root, data: structuredClone(data), state: viewState, api });
    const search = root.querySelector('[data-pa-client-search]');
    search.value = 'ריגלר';
    search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    root.querySelector('[data-pa-open-client]')?.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(root.querySelector('[data-pa-view-final-pdf="sent-pdf-1"]'), 'client card must show the sent-PDF action for a view-only user');
    root.querySelector('[data-pa-open-proposal-id="sent-pdf-1"]')?.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(root.querySelector('[data-pa-view-final-pdf="sent-pdf-1"]'), 'view-only user must see the sent-PDF action in the proposal detail view');
    assert.equal(root.querySelector('[data-pa-print]'), null, 'view-only user must not see the generate/print PDF action');
  });
});

test('all-proposals filters by authority, school and date range combine, and clearing restores every record', async () => {
  const manageState = stateFor({ manage: true, role: 'admin' });
  const data = {
    rows: [
      { id: 'r1', client_authority: 'נתניה', school_framework: 'ריגלר', activity_type_group: 'next_year', status: 'draft', proposal_date: '2026-06-10', total_amount: 1000 },
      { id: 'r2', client_authority: 'נתניה', school_framework: 'אחר', activity_type_group: 'next_year', status: 'draft', proposal_date: '2026-06-20', total_amount: 2000 },
      { id: 'r3', client_authority: 'תל אביב', school_framework: 'ריגלר', activity_type_group: 'summer', status: 'draft', proposal_date: '2026-07-01', total_amount: 3000 }
    ],
    contactOptions: []
  };
  const html = proposalsAgreementsScreen.render(data, { state: manageState });
  await withJSDOM(html, async (root, dom) => {
    const api = { readProposalAgreementItems: async () => [] };
    proposalsAgreementsScreen.bind({ root, data: structuredClone(data), state: manageState, api });
    root.querySelector('[data-pa-client-all-proposals]')?.click();
    await new Promise((r) => setTimeout(r, 0));

    const authorityFilter = root.querySelector('[data-pa-filter="client_authority"]');
    const schoolFilter = root.querySelector('[data-pa-filter="school_framework"]');
    const dateFrom = root.querySelector('[data-pa-filter="date_from"]');
    const dateTo = root.querySelector('[data-pa-filter="date_to"]');
    assert.ok(authorityFilter, 'authority filter must exist');
    assert.ok(schoolFilter, 'school/body filter must exist');
    assert.ok(dateFrom && dateTo, 'date range filters must exist');

    authorityFilter.value = 'נתניה';
    authorityFilter.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    let bodyText = root.querySelector('[data-pa-table-body]')?.textContent || '';
    assert.match(bodyText, /ריגלר/);
    assert.match(bodyText, /אחר/);
    assert.doesNotMatch(bodyText, /תל אביב/, 'authority filter must exclude other authorities');

    schoolFilter.value = 'ריגלר';
    schoolFilter.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    bodyText = root.querySelector('[data-pa-table-body]')?.textContent || '';
    assert.match(bodyText, /ריגלר/);
    assert.doesNotMatch(bodyText, /אחר/, 'authority + school filters must combine (AND), not override each other');

    schoolFilter.value = '';
    schoolFilter.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    dateFrom.value = '2026-06-15';
    dateFrom.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    dateTo.value = '2026-06-25';
    dateTo.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    bodyText = root.querySelector('[data-pa-table-body]')?.textContent || '';
    assert.doesNotMatch(bodyText, /ריגלר/, 'row dated 2026-06-10 is outside the date range');
    assert.match(bodyText, /אחר/, 'row dated 2026-06-20 is inside the date range');

    root.querySelector('[data-pa-clear-filters]')?.click();
    bodyText = root.querySelector('[data-pa-table-body]')?.textContent || '';
    assert.match(bodyText, /ריגלר/);
    assert.match(bodyText, /אחר/);
    assert.match(bodyText, /תל אביב/);
    assert.equal(authorityFilter.value, '', 'clear filters resets the authority filter');
    assert.equal(dateFrom.value, '', 'clear filters resets the date-from filter');
    assert.equal(dateTo.value, '', 'clear filters resets the date-to filter');
  });
});

test('client-file search filters immediately and keeps focus on the same input while typing', async () => {
  const manageState = stateFor({ manage: true, role: 'admin' });
  const data = {
    rows: [
      { id: 'r1', client_authority: 'נתניה', school_framework: 'ריגלר', activity_type_group: 'next_year', status: 'draft', proposal_date: '2026-06-10', total_amount: 1000, school_id: '1' }
    ],
    contactOptions: []
  };
  const html = proposalsAgreementsScreen.render(data, { state: manageState });
  await withJSDOM(html, async (root, dom) => {
    const api = { readProposalAgreementItems: async () => [] };
    proposalsAgreementsScreen.bind({ root, data: structuredClone(data), state: manageState, api });
    const search = root.querySelector('[data-pa-client-search]');
    const results = root.querySelector('[data-pa-client-search-results]');
    search.focus();
    ['ר', 'רי', 'ריג'].forEach((partial) => {
      search.value = partial;
      search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    assert.equal(root.querySelector('[data-pa-client-search]'), search, 'the same input node stays in the DOM (no full re-render)');
    assert.equal(dom.window.document.activeElement, search, 'focus must stay on the search input while typing');
    assert.match(results.textContent, /ריגלר/, 'local results update synchronously');
  });
});

test('routine debug console dumps are removed while relied-on load diagnostics and error logs remain', async () => {
  const screenSource = await readFile(SCREEN_FILE, 'utf8');
  assert.doesNotMatch(screenSource, /\[proposal-schools-filter\]/, 'ad-hoc schools-filter debug dump must be removed');
  assert.doesNotMatch(screenSource, /\[proposal-save-payload\]/, 'ad-hoc save-payload debug dump must be removed');
  assert.doesNotMatch(screenSource, /PA_SAVE_ITEMS/, 'ad-hoc save-items debug dump must be removed');
  assert.doesNotMatch(screenSource, /semantic duplicates collapsed/, 'ad-hoc dedupe debug dump must be removed');
  assert.doesNotMatch(screenSource, /\[proposal-load-debug\]/);
  assert.doesNotMatch(screenSource, /\[proposal-authorities-debug\]/);
  // Real error handling must remain untouched.
  assert.match(screenSource, /console\.warn\('\[client-file\] unknown proposal type value', raw\)/);
});

test('linked proposal drawer reloads live contact without changing historical snapshot', async () => {
  const state = stateFor({ manage: true, role: 'finance' });
  const row = {id:'linked', client_authority:'A', school_framework:'School', school_id:7,
    activity_type_group:'next_year', status:'approved', proposal_date:'2026-06-28',
    total_amount:85000, final_pdf_path:'x.pdf', version_number:1, contact_school_id:12,
    contact_name:'Historical', email:'old@example.test'};
  const data = {rows:[row],contactOptions:[]};
  await withJSDOM(proposalsAgreementsScreen.render(data,{state}), async(root,dom)=>{
    const live = {contact_name:'Current', email:'live@example.test', phone:'02', mobile:'0501234567'};
    const api = {
      readProposalAgreementItems: async()=>sampleItems(),
      currentSchoolContact: async id=>{ assert.equal(String(id),'12'); return {...live}; },
      updateUnifiedContactRecord: async ({fields})=>{ Object.assign(live,fields); return {row:live}; }
    };
    proposalsAgreementsScreen.bind({root,data,state,api});
    const open = async()=>{
      root.querySelector('[data-pa-open-proposal-id="linked"]').click();
      await new Promise(r=>setTimeout(r,80));
      return root.querySelector('[data-pa-drawer-contact-form]');
    };
    const form=await open();
    assert.equal(form.elements.email.value,live.email);
    form.elements.email.value='changed@example.test';
    form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
    await new Promise(r=>setTimeout(r,25));
    assert.equal(live.email,'changed@example.test');
    assert.equal(live.mobile,'0501234567');
    assert.equal(live.phone,'02');
    assert.equal(row.email,'old@example.test');
    root.querySelector('[data-pa-proposal-detail-back]').click();
    assert.equal((await open()).elements.email.value,'changed@example.test');
  });
});
