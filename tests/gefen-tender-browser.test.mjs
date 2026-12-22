import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';
import { ADMIN_SECTIONS } from '../frontend/src/gefen-tender/constants.js';
import { DEFAULT_TEMPLATE_MAPS, OFFICIAL_HEADERS } from '../frontend/src/gefen-tender/excel-templates.js';

// Test-only dependency injection. The app's real authentication and Supabase
// imports are not changed, and this bundle is never part of the production build.
test('tender workspace saves real DOM edits, protects drafts and keeps four main tabs', { timeout: 90000 }, async () => {
  const bundle = await build({
    entryPoints: ['frontend/src/screens/gefen-tender-2027.js'],
    bundle: true, write: false, format: 'iife', globalName: 'TenderFixture',
    loader: { '.css': 'empty' }, logLevel: 'silent',
    plugins: [{
      name: 'test-only-tender-dependencies',
      setup(builder) {
        builder.onLoad({ filter: /\/src\/supabase-client\.js$/ }, () => ({
          contents: 'export const supabase=window.tenderTestApi; export async function waitForSupabaseAuthSession(){}'
        }));
        builder.onLoad({ filter: /\/src\/state\.js$/ }, () => ({
          contents: 'export const state={user:{role:"admin"}};window.tenderTestState=state;'
        }));
      }
    }]
  });
  const browser = await chromium.launch({
    headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (existsSync('/repl/tools/bin/chromium') ? '/repl/tools/bin/chromium' : undefined),
    args: ['--no-sandbox']
  });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => { errors.push(error.message); console.error('Tender browser error:', error.message); });
  await page.setContent('<main id="fixture"></main>');
  await page.addStyleTag({ content: await readFile('frontend/src/styles/gefen-tender-2027.css', 'utf8') });
  await page.evaluate((stemLabels) => {
    let stemIndex = 0;
    window.fixtureRows = [
      { id: 'test-program', kind: 'program', title: 'תוכנית בדיקה', revision: 1, updated_at: '2026-11-30T08:00:00Z', payload: {
        number: 123, details: { name: 'תוכנית בדיקה', summary: 'תקציר שמור', skills: 'חשיבה ביקורתית ויצירתית, עבודת צוות', mode: ['פרונטלי'] },
        experience_records: [{ id: 'exp1', organization: 'ארגון קיים', period: '2026', unknown_source_field: 'preserve' }],
        knowledge_items: [], developer_ids: ['test-person'], operator_ids: ['test-person'],
        syllabus_sessions: Array.from({ length: 11 }, (_, i) => ({ id: `session-${i + 1}`, meeting_number: i + 1, topic: 'שאלת חקר', content: 'ניסוח שאלה ותכנון תהליך חקר', age_stage: 'כללי' })),
        stem_criteria: [4, 4, 5, 2, 3].map((count, gi) => ({
          group: ['תחום התוכן', 'תחום פדגוגי', 'תחום איכות והשפעה', 'תחום הערכה ומדידה', 'תחום יישום ותפעול'][gi], minimum: 1, source: 'https://example.test/official', criteria: Array.from({ length: count }, () => ({
            label: stemLabels[stemIndex], id: ++stemIndex, source: 'https://example.test/official',
            students: 'מענה קיים לבדיקה', educators: 'לא רלוונטי לבדיקה', verified: false, source_metadata: 'keep'
          }))
        })),
        associations: [{ code: 106, status: 'להגיש', mapping_verified: true, questions: [
          { id: '106.1', number: 1, label: 'שאלה ראשונה לבדיקה', answer: 'תשובה שמורה', answer_type: 'text', mapping_verified: true },
          { id: '106.2', number: 2, label: 'שאלה שנייה לבדיקה', answer: '', answer_type: 'text', mapping_verified: true },
          { id: '106.3', number: 3, label: 'בחירה קיימת', answer: 0, answer_type: 'number' }
        ] }, { code: 706, status: 'בתוקף', questions: [{ id: '706.fixture', number: 1, label: 'STEM fixture question', answer: 'stored STEM response' }] }]
      } },
      { id: 'single-program', revision: 1, kind: 'program', title: 'תוכנית בשיוך אחד', payload: {
        number: 456, associations: [
          { code: 106, status: 'בתוקף', questions: [{ id: '106.example', label: 'שאלה משיוך קיים', answer: 'תשובה קיימת' }] },
          { code: 114, status: 'להגיש', validity: '2027', questions: [] }
        ]
      } },
      { id: 'valid-program', kind: 'program', title: 'תוכנית בתוקף', payload: {
        number: 789, associations: [{ code: 106, status: 'בתוקף' }]
      } },
      { id: 'test-person', kind: 'operator', title: 'איש צוות בדיקה', revision: 1, payload: {
        person_experience_records: [{ id: 'pexp1', domain: 'תחום קיים', detail: 'פירוט', archived_evidence: 'preserve' }],
        person_recommenders: [{ id: 'prec1', name: 'ממליץ בדיקה', notes: 'לשמר' }]
      } },
      { id: 'admin-test', kind: 'administrative', title: 'מנהל בדיקה', revision: 1, payload: { sections: { 1: { notes: 'הערה קיימת', status: 'בהכנה', expiry: '2027-12-31' } } } }
    ];
    window.fixtureWrites = [];
    window.fixtureHistory = [];
    window.fixtureSharePointActions = [];
    window.tenderTestApi = {
      functions: {
        async invoke(name, { body }) {
          window.fixtureSharePointActions.push(body.action);
          if (name !== 'gefen-tender-sharepoint' || body.action !== 'upload') throw new Error('Unexpected SharePoint action');
          return { data: { document: {
            name: body.file_name, source: 'upload', item_id: body.file_name,
            url: `https://think365orgil.sharepoint.com/sites/taasiyeda2027/${body.file_name}`
          } } };
        }
      },
      from(table) {
        let id;
        const filters = [];
        let descending = false;
        let range;
        return {
          select() { return this; }, order(key, options) { descending = options?.ascending === false; return this; },
          limit() { return this; }, range(from, to) { range = [from, to]; return this; }, in(key, values) { filters.push([key, values]); return this; }, gte() { return this; },
          eq(key, value) { if (key === 'id') id = value; filters.push([key, value]); return this; },
          single() { return Promise.resolve({ data: structuredClone(window.fixtureRows.find((r) => r.id === id)), error: null }); },
          then(resolve) {
            const source = table === 'gefen_tender_2027_history' ? window.fixtureHistory : table === 'users'
              ? [{ auth_user_id: '00000000-0000-4000-8000-000000000001', full_name: 'משתמש בדיקה' }] : window.fixtureRows;
            let selected = source.filter((row) => filters.every(([key, value]) => Array.isArray(value) ? value.includes(row[key]) : row[key] === value));
            if (descending) selected = [...selected].reverse();
            if (range) selected = selected.slice(range[0], range[1] + 1);
            return Promise.resolve(resolve({ data: structuredClone(selected), error: null }));
          }
        };
      },
      async rpc(name, args) {
        if (name === 'gefen_tender_2027_can_access') return { data: window.fixtureAccess };
        if (name === 'gefen_tender_2027_history_actors') {
          return { data: [{ auth_user_id: '00000000-0000-4000-8000-000000000001', full_name: 'משתמש בדיקה' }] };
        }
        if (window.fixtureFailure) return { data: null, error: window.fixtureFailure };
        const restore = name === 'gefen_tender_2027_restore_history'
          ? window.fixtureHistory.find((entry) => entry.id === Number(args.p_history_id)) : null;
        const row = window.fixtureRows.find((r) => r.id === (restore?.record_id || args.p_id));
        if (args.p_expected_revision !== row.revision) return { data: null, error: { code: '40001', message: 'revision_conflict' } };
        const previous = structuredClone(row.payload);
        if (restore) {
          if (restore.previous_exists) row.payload[restore.area] = structuredClone(restore.previous_value);
          else delete row.payload[restore.area];
        } else row.payload = structuredClone(args.p_payload);
        row.revision++;
        row.updated_at = new Date().toISOString();
        for (const key of new Set([...Object.keys(previous), ...Object.keys(row.payload)])) {
          if (JSON.stringify(previous[key]) !== JSON.stringify(row.payload[key])) window.fixtureHistory.push({
            id: window.fixtureHistory.length + 1, record_id: row.id, area: key,
            previous_value: previous[key], next_value: structuredClone(row.payload[key]),
            previous_exists: Object.hasOwn(previous, key), changed_at: row.updated_at, changed_by: '00000000-0000-4000-8000-000000000001', revision: row.revision
          });
        }
        window.fixtureWrites.push(structuredClone(args));
        return { data: structuredClone(row), error: null };
      }
    };
    window.confirm = () => true;
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { window.fixtureClipboard = text; } } });
  }, DEFAULT_TEMPLATE_MAPS[151].row_numbers.map((row) => OFFICIAL_HEADERS[151][`A${row}`]));
  try {
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.evaluate(() => window.TenderFixture.mountGefenTender(document.querySelector('#fixture')));
    await expect(page.locator('.gt-nav [data-tab]')).toHaveCount(4);
    await page.evaluate(async () => {
      const mount = window.TenderFixture.mountGefenTender;
      const root = document.createElement('div');
      const section = document.createElement('section');
      section.dataset.gefenTenderSection = '';
      section.append(root);
      document.body.append(section);
      window.tenderTestState.user = { role: 'business_development_manager', user_id: '3031', auth_user_id: 'fixture-peer' };
      await mount(root);
      if (root.childNodes.length) throw new Error('Same-role peer could mount the tender');
      window.tenderTestState.user = { role: 'business_development_manager', user_id: '3030', auth_user_id: 'fixture-israa' };
      window.fixtureAccess = false;
      await mount(root);
      if (!root.textContent.includes('אין הרשאה')) throw new Error('Negative server decision ignored');
      window.fixtureAccess = true;
      await mount(root);
      if (root.querySelectorAll('.gt-nav [data-tab]').length !== 4 || root.querySelector('[data-return-to-admin]')) {
        throw new Error('Personal tender workspace or return control is incorrect');
      }
      section.remove();
      window.tenderTestState.user = { role: 'admin' };
    });
    await expect(page.locator('.gt-metrics > div')).toHaveCount(6);
    await expect(page.locator('[data-submission-row]')).toHaveCount(4);
    await expect(page.locator('[data-submission-row="test-program"]')).toHaveCount(1);
    await expect(page.locator('[data-submission-row][data-submission-code="706"]')).toHaveCount(0);
    await expect(page.locator('.gt-submission-group--valid [data-submission-row="test-program"] progress')).toHaveCount(0);
    assert.ok(await page.locator('[data-submission-row]').evaluateAll((rows) => rows.every((row) =>
      row.cells.length === 7 && [...row.cells].every((cell) => cell.colSpan === 1))));
    await page.locator('[data-program-gaps="single-program"]').click();
    const gapsDialog = page.getByRole('dialog', { name: 'תוכנית בשיוך אחד' });
    await expect(gapsDialog).toContainText('נושאים לטיפול');
    await expect(gapsDialog).toContainText('בדיקה מקצועית');
    await expect(gapsDialog).not.toContainText('הכנת טפסים להגשה');
    assert.ok((await gapsDialog.boundingBox()).width <= 480);
    const gapRow = gapsDialog.locator('.gt-gap-row').first();
    assert.equal((await gapRow.boundingBox()).height, 37);
    await expect(gapRow.locator('.gt-status-text')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(gapsDialog.getByRole('button', { name: 'סגירה', exact: true })).toHaveText('×');
    await page.setViewportSize({ width: 390, height: 844 });
    const narrow = await gapsDialog.boundingBox();
    assert.ok(narrow.width <= 366);
    assert.ok(Math.abs(narrow.x + narrow.width / 2 - 195) < 1);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.locator('dialog [data-gap-area="details"]').click();
    await expect(page.locator('.gt-dossier-title')).toContainText('תוכנית בשיוך אחד');
    await page.locator('[data-list-back]').click();
    await page.locator('[data-select="single-program"][data-submission-code="114"]').click();
    await page.locator('[data-dossier-toggle="questionnaires"]').click();
    await expect(page.locator('[data-submission-code-select]')).toHaveValue('114');
    await expect(page.locator('[data-submission-code-select] optgroup')).toHaveCount(2);
    await expect(page.locator('.gt-empty')).toHaveText('שאלון טרם הוזן.');
    await page.locator('[data-submission-code-select]').selectOption('106');
    await expect(page.locator('[data-q-text]')).toHaveValue('תשובה קיימת');
    await page.locator('[data-program-gaps="single-program"]').click();
    await page.locator('dialog [data-gap-field="questionnaires"]').click();
    await expect(page.locator('[data-ministry-id="114.42"]')).toBeVisible();
    await page.locator('[data-ministry="code-stem"]').click();
    await expect(page.locator('[data-ministry-id]')).toHaveCount(19);
    await page.setViewportSize({ width: 390, height: 844 });
    const firstCriterion = page.locator('[data-ministry-id="stem.1"]');
    await firstCriterion.locator('summary').click();
    await firstCriterion.locator('textarea').fill('ניסיון לבדיקת שמירה');
    await firstCriterion.locator('[data-ministry="refresh"]').click();
    await expect(page.locator('[data-gt-status]')).toContainText('נשמר');
    await expect(firstCriterion.locator('textarea')).toHaveValue('ניסיון לבדיקת שמירה');
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.locator('[data-list-back]').click();
    const filters = page.locator('input[type="search"], [data-required-only], [data-syllabus-age], [data-history-area], [data-history-date], [class*="gt-badge"], [class*="gt-qnav__dot"]');
    await expect(filters).toHaveCount(0);
    await expect(page.locator('[data-select="valid-program"]')).toBeVisible();
    await expect(page.locator('[data-program-gaps="valid-program"]')).toHaveCount(0);
    await page.locator('[data-select="valid-program"]').click();
    await page.locator('[data-dossier-toggle="questionnaires"]').click();
    await expect(page.locator('[data-status-validity]')).toContainText('בתוקף');
    await expect(page.getByText('שאלון טרם הוזן.', { exact: true })).toHaveCount(0);
    await page.locator('[data-list-back]').click();
    await page.locator('[data-select="test-program"][data-submission-code="106"]').click();
    await expect(page.locator('.gt-dossier-nav [data-dossier-toggle]')).toHaveCount(7);
    await expect(page.locator('[data-dossier-section]')).toHaveCount(1);
    const editor = page.locator('.gt-program-editor');
    await expect(editor.getByRole('heading', { level: 3 })).toHaveText([
      'פרטים כלליים', 'תוכן פדגוגי', 'התאמה למערכת החינוך', 'מיומנויות', 'שיוכים'
    ]);
    await expect(editor.locator('[data-multi="mode"]').getByRole('checkbox', { name: 'פרונטלי' })).toBeChecked();
    await expect(editor.locator('.gt-saved-choice-text')).toContainText('חשיבה ביקורתית ויצירתית, עבודת צוות');
    await expect(editor.locator('[data-multi="skills"] input:checked')).toHaveCount(0);
    for (const [selector, columns] of [['.gt-edit-grid--3', 3], ['.gt-edit-grid--2', 2], ['[data-multi="skills"]', 3]]) {
      const widths = await editor.locator(selector).first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').map(parseFloat));
      assert.equal(widths.length, columns);
      assert.ok(Math.max(...widths) - Math.min(...widths) < 1);
    }
    assert.equal((await editor.locator('select[data-field="domain"]').boundingBox()).height, 34);
    assert.equal((await editor.locator('input[data-field="name"]').boundingBox()).height, 34);
    assert.equal((await editor.locator('[data-knowledge-fill]').boundingBox()).height, 34);
    await page.setViewportSize({ width: 1366, height: 560 });
    await page.evaluate(() => window.scrollTo(0, 500));
    await expect.poll(() => page.locator('.gt-dossier-nav').evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBe(8);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.locator('[data-field="summary"]').fill('תקציר חדש שנשמר לפני סגירה');
    await page.locator('[data-dossier-toggle="experience"]').click();
    await expect(page.locator('[data-dossier-section="experience"]')).toBeVisible();
    await expect(page.locator('[data-field="summary"]')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.fixtureRows[0].payload.details.summary)).toBe('תקציר חדש שנשמר לפני סגירה');
    await page.locator('[data-dossier-toggle="details"]').click();
    assert.equal(await page.evaluate(() => window.fixtureRows[0].payload.details.skills), 'חשיבה ביקורתית ויצירתית, עבודת צוות');
    await page.locator('[data-multi="skills"]').getByRole('checkbox', { name: 'חשיבה יצירתית', exact: true }).check();
    await expect.poll(() => page.evaluate(() => window.fixtureRows[0].payload.details.skills)).toEqual([
      'חשיבה ביקורתית ויצירתית, עבודת צוות', 'חשיבה יצירתית'
    ]);
    await expect(page.locator('[data-field="summary"]')).toHaveValue('תקציר חדש שנשמר לפני סגירה');

    await page.locator('[data-dossier-toggle="syllabus"]').click();
    await expect(page.locator('.gt-table--syllabus')).toContainText('ניסוח שאלה ותכנון תהליך חקר');
    await page.locator('[data-dossier-toggle="people"]').click();
    await expect(page.locator('[data-person-dossier]')).toHaveCount(2);
    await page.locator('[data-person-dossier]').first().click();
    await expect(page.locator('[data-save-operator]')).toBeVisible();
    await page.locator('[data-list-back]').click();
    await expect(page.locator('[data-dossier-section="people"]')).toBeVisible();
    await page.locator('[data-dossier-toggle="documents"]').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByText('צירוף קישור', { exact: true }).click();
    const evidenceDialog = page.getByRole('dialog', { name: 'צירוף אסמכתא' });
    await evidenceDialog.getByLabel('כתובת המסמך').fill('https://example.test/document.pdf');
    await evidenceDialog.getByRole('button', { name: 'צירוף קישור' }).click();
    await expect(page.getByRole('link', { name: 'פתיחה', exact: true })).toHaveAttribute('href', 'https://example.test/document.pdf');

    await page.locator('[data-program-sub="knowledge"]').click();
    await expect(page.locator('[data-toggle-add-knowledge]')).toBeVisible();
    await page.locator('[data-dossier-toggle="questionnaires"]').click();
    await expect(page.locator('[data-dossier-section="questionnaires"]')).toBeVisible();
    await expect(page.locator('[data-submission-code-select]')).toHaveValue('106');
    await expect(page.locator('.gt-qwork__title')).toContainText('שאלה ראשונה לבדיקה');
    await expect(page.locator('.gt-qnav__num').first()).toHaveCSS('color', 'rgb(21, 128, 61)');
    await expect(page.locator('.gt-qnav__num').nth(1)).toHaveCSS('color', 'rgb(185, 28, 28)');
    await expect(page.locator('.gt-question-reference[open]')).toHaveCount(0);
    await page.getByText('מקורות ידע', { exact: true }).click();
    await expect(page.locator('.gt-question-reference[open]')).toHaveCount(1);

    await page.locator('[data-question-view="all"]').click();
    await expect(page.locator('[data-question-chapter]')).toHaveCount(1);
    await page.locator('[data-questions-toggle="open"]').click();
    await page.locator('[data-context-preview="0"]').click();
    await expect(page.locator('dialog')).toContainText('סיוע בניסוח באמצעות ChatGPT');
    await expect(page.locator('[data-context-modal-copy]')).toBeVisible();
    await page.locator('[data-dialog-close]').click();
    await page.locator('[data-questions-toggle="close"]').click();
    await page.locator('[data-question-card="0"] > summary').click();
    await page.locator('[data-question-card="1"] > summary').click();
    await page.locator('[data-answer-block="0"] [data-q-text]').fill('תשובה א מעודכנת');
    await page.locator('[data-answer-block="1"] [data-q-text]').fill('תשובה ב מעודכנת');
    await page.locator('[data-save-answer="1"]').click();
    await expect.poll(() => page.evaluate(() => window.fixtureRows[0].payload.associations[0].questions.map((q) => q.answer))).toEqual(['תשובה א מעודכנת', 'תשובה ב מעודכנת', 0]);
    await expect(page.locator('[data-question-card]')).toHaveCount(3);
    await expect(filters).toHaveCount(0);
    await page.locator('[data-question-view="single"]').click();
    const nav = page.locator('.gt-qnav');
    await expect(nav.getByRole('button')).toHaveCount(3);
    await expect(nav.getByRole('button').first()).toHaveAttribute('aria-current', 'step');
    await expect(nav.getByRole('button').first()).toHaveCSS('background-color', 'rgb(204, 251, 241)');
    await expect(page.locator('.gt-qwork .gt-q-actions')).toHaveCSS('position', 'static');
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await nav.evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth));
    }
    await page.setViewportSize({ width: 1366, height: 900 });
    const steps = page.locator('.gt-q-steps');
    const stepsTop = await steps.evaluate((el) => el.offsetTop);
    await nav.getByRole('button').nth(1).click();
    await expect(page.locator('.gt-qwork__title')).toContainText('שאלה שנייה לבדיקה');
    assert.equal(await steps.evaluate((el) => el.offsetTop), stepsTop);
    const [previous, next] = await Promise.all([steps.getByRole('button').first().boundingBox(), steps.getByRole('button').last().boundingBox()]);
    assert.equal(previous.y, next.y);
    await steps.getByRole('button').first().click();
    await page.locator('[data-context-preview="0"]').click();
    await expect(page.locator('[data-context-packet]')).toBeVisible();
    await page.locator('[data-answer-block="0"] [data-q-text]').fill('תשובה עדכנית לאחר יצירת התצוגה');
    await page.locator('[data-context-copy="0"]').click();
    await expect.poll(() => page.evaluate(() => window.fixtureClipboard)).toContain('תשובה עדכנית לאחר יצירת התצוגה');
    await expect.poll(() => page.evaluate(() => window.fixtureRows[0].payload.associations[0].questions[0].answer)).toBe('תשובה עדכנית לאחר יצירת התצוגה');

    await page.locator('[data-tab="administrative"]').click();
    await page.locator('button[data-admin-edit="1"]').first().click();
    await page.locator('[data-admin-panel="1"] [data-a="notes"]').fill('הערה מנהלית שנשמרת אוטומטית');
    await expect.poll(() => page.evaluate(() => window.fixtureRows.find((r) => r.kind === 'administrative').payload.sections[1].notes)).toBe('הערה מנהלית שנשמרת אוטומטית');
    const adminRow = page.locator('[data-admin-expand="1"]');
    const adminPanel = page.locator('[data-admin-panel="1"]');
    const adminTable = page.locator('.gt-admin-table');
    const adminSection = () => page.evaluate(() => window.fixtureRows.find((r) => r.kind === 'administrative').payload.sections[1]);
    const documentStatus = (status, tone) => expect(adminRow.locator(`.gt-status-text--${tone}`).filter({ hasText: status })).toBeVisible();
    await expect(adminTable.getByRole('columnheader', { name: 'תוקף', exact: true })).toHaveCount(0);
    await expect(adminTable.locator('input[type="date"]')).toHaveCount(0);
    assert.ok(decodeURIComponent(await page.getByRole('link', { name: 'פתיחת תיקיית SharePoint' }).getAttribute('href'))
      .endsWith('/ניהול/מכרז גפן 2027/11 - טופס מנהלי והצהרות'));
    await documentStatus('חסר מסמך', 'danger');
    const file = (name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF fixture') });
    const input = adminPanel.locator('[data-doc-file]');
    await input.setInputFiles([file('first.pdf'), file('second.pdf')]);
    await expect(adminPanel.locator('.gt-docs__item')).toHaveCount(2);
    await documentStatus('ממתין לבדיקה', 'warn');
    await expect(page.getByText(`צורפו 1 מתוך ${ADMIN_SECTIONS.length}`)).toBeVisible();
    await adminPanel.locator('[data-a="document_review"]').selectOption('approved');
    await documentStatus('נבדק ואושר', 'ok');
    await expect(page.getByText(`אושרו 1 מתוך ${ADMIN_SECTIONS.length}`)).toBeVisible();
    await expect(page.getByText(`הוגשו בגפ״ן 0 מתוך ${ADMIN_SECTIONS.length}`)).toBeVisible();

    await adminPanel.locator('[data-doc-link-open]').click();
    const linkDialog = page.getByRole('dialog', { name: 'צירוף אסמכתא' });
    const linkInput = linkDialog.getByLabel('כתובת המסמך');
    const sharePointSite = 'https://think365orgil.sharepoint.com/sites/taasiyeda2027';
    await linkInput.fill(`${sharePointSite}/first.pdf?web=1`);
    await linkDialog.getByRole('button', { name: 'צירוף קישור' }).click();
    await expect(linkDialog.getByRole('alert')).toContainText('כבר משויך');
    await linkInput.fill(`${sharePointSite}/existing.pdf`);
    await linkDialog.getByRole('button', { name: 'צירוף קישור' }).click();
    await expect(adminPanel.locator('.gt-docs__item')).toHaveCount(3);
    await expect(adminPanel.getByRole('link', { name: 'פתיחה וצפייה' }).last()).toHaveAttribute('href', `${sharePointSite}/existing.pdf`);
    await documentStatus('ממתין לבדיקה', 'warn');

    const replacementPicker = page.waitForEvent('filechooser');
    await adminPanel.locator('[data-doc-replace]').first().click();
    await (await replacementPicker).setFiles(file('replaced.pdf'));
    await expect(adminPanel.locator('.gt-docs__item').first()).toContainText('replaced.pdf');
    await page.evaluate(() => { window.confirm = () => false; });
    await adminPanel.locator('[data-doc-unlink]').last().click();
    await expect(adminPanel.locator('.gt-docs__item')).toHaveCount(3);
    await page.evaluate(() => { window.confirm = () => true; });
    await adminPanel.locator('[data-doc-unlink]').last().click();
    await expect(adminPanel.locator('.gt-docs__item')).toHaveCount(2);
    const savedAdmin = await adminSection();
    assert.equal(savedAdmin.expiry, '2027-12-31');
    assert.equal(savedAdmin.status, 'בהכנה');
    assert.deepEqual(savedAdmin.documents.map(({ name }) => name), ['replaced.pdf', 'second.pdf']);
    assert.deepEqual(await page.evaluate(() => window.fixtureSharePointActions), ['upload', 'upload', 'upload']);
    await page.locator('[data-tab="operator"]').click();
    await page.locator('button[data-select="test-person"]').first().click();
    await page.locator('[data-pexp-id="pexp1"][data-pexp-field="detail"]').fill('ניסיון מקצועי מעודכן לבדיקה');
    await expect.poll(() => page.evaluate(() => window.fixtureRows.find((row) => row.id === "test-person").payload.person_experience_records[0].detail)).toBe('ניסיון מקצועי מעודכן לבדיקה');
    assert.equal(await page.evaluate(() => window.fixtureRows.find((row) => row.id === "test-person").payload.person_experience_records[0].archived_evidence), 'preserve');
    await page.locator('[data-tab="program"]').click();
    await page.locator('[data-select="test-program"][data-submission-code="106"]').click();
    await expect(page.locator('[data-dossier-section="questionnaires"]')).toBeVisible();
    await expect(page.locator('[data-question-view="single"]')).toBeDisabled();
    await page.locator('[data-dossier-toggle="people"]').click();
    await page.locator('[data-person-form="159"][data-person-field="detail"]').fill('ניסיון שנערך בטופס החובה');
    await page.locator('[data-save-program]').click();
    await expect.poll(() => page.evaluate(() => window.fixtureRows.find((row) => row.id === 'test-person').payload.person_experience_records[0].detail)).toBe('ניסיון שנערך בטופס החובה');
    await expect(page.locator('[data-person-form="160"][data-person-field="detail"]')).toHaveValue('ניסיון שנערך בטופס החובה');
    assert.equal(await page.evaluate(() => window.fixtureRows.find((row) => row.id === 'test-person').payload.person_experience_records[0].archived_evidence), 'preserve');
    await page.locator('[data-dossier-toggle="details"]').click();
    await page.locator('[data-field="summary"]').fill('טיוטה בזמן כשל תקשורת');
    await page.evaluate(() => { window.fixtureFailure = { message: 'network unavailable' }; });
    await page.locator('[data-save-program]').click();
    await expect(page.locator('[data-gt-status]')).toContainText('שגיאת שמירה');
    await expect(page.locator('[data-field="summary"]')).toHaveValue('טיוטה בזמן כשל תקשורת');
    await page.locator('[data-list-back]').click();
    await expect(page.locator('.gt-dossier-nav [data-dossier-toggle]')).toHaveCount(7);
    await expect(page.locator('[data-dossier-section]')).toHaveCount(1);
    await page.evaluate(() => { window.fixtureFailure = null; });
    await page.locator('[data-save-program]').click();
    await expect.poll(() => page.evaluate(() => window.fixtureRows[0].payload.details.summary)).toBe('טיוטה בזמן כשל תקשורת');

    await page.locator('[data-field="summary"]').fill('טיוטה בזמן התנגשות גרסאות');
    await page.evaluate(() => {
      window.fixtureRows[0].revision++;
      window.fixtureRows[0].payload.details.summary = 'עריכה מקבילה';
      window.fixtureRows[0].payload.remote_only = 'נשמר ללא התנגשות';
    });
    await page.locator('[data-save-program]').click();
    await expect(page.locator('[data-compare-conflict]')).toBeVisible();
    await page.locator('[data-compare-conflict]').click();
    await expect(page.locator('dialog')).toContainText('עריכה מקבילה');
    await page.locator('[data-conflict-choice="0"]').selectOption('local');
    await page.locator('[data-conflict-apply]').click();
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.fixtureRows[0].payload.details.summary)).toBe('טיוטה בזמן התנגשות גרסאות');
    assert.equal(await page.evaluate(() => window.fixtureRows[0].payload.remote_only), 'נשמר ללא התנגשות');

    await page.locator('[data-export-dialog]').click();
    await expect(page.locator('dialog')).toBeVisible();
    await expect(page.locator('[data-export-selected-answers]')).toBeVisible();
    await expect(page.locator('[data-export-official="151"]')).toHaveCount(0);
    await expect(page.locator('[data-export-official="159"]')).toBeDisabled();
    const downloadPromise = page.waitForEvent('download');
    await page.getByText('גיליון עזר לעבודה', { exact: true }).click();
    await page.locator('[data-export-data-package]').click();
    const download = await downloadPromise;
    assert.match(download.suggestedFilename(), /^gefen-data-package-test-program[.]xlsx$/);
    assert.equal(await download.failure(), null);
    await page.locator('[data-dialog-close]').click();
    const previousSummary = await page.evaluate(() => window.fixtureHistory.filter((entry) => entry.record_id === 'test-program' && entry.area === 'details').at(-1).previous_value.summary);
    const revisionBeforeRestore = await page.evaluate(() => window.fixtureRows[0].revision);
    await page.locator('[data-change-history]').click();
    await expect(filters).toHaveCount(0);
    await expect(page.locator('.gt-history-table')).toContainText('תקציר התוכנית');
    await expect(page.locator('.gt-history-table')).toContainText('משתמש בדיקה');
    await expect(page.locator('.gt-history-table')).not.toContainText(/revision|summary|00000000-/);

    await page.locator('[data-restore-history][data-history-label="פרטי התוכנית"]').first().click();
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.fixtureRows[0].payload.details.summary)).toBe(previousSummary);
    assert.equal(await page.evaluate(() => window.fixtureRows[0].revision), revisionBeforeRestore + 1);
    await page.locator('[data-dossier-toggle="questionnaires"]').click();
    await page.locator('[data-submission-code-select]').selectOption('706');
    await page.locator('[data-stem-mode]').click();
    await expect(page.locator('[data-stem-workspace]')).toContainText('תחום התוכן');
    await expect(page.locator('[data-stem-workspace]')).not.toContainText(/criterion-0-0|מיפוי/);
    await page.locator('[data-stem-group="0"][data-stem-criterion="0"][data-stem-field="students"]').fill('מענה STEM מעודכן לבדיקה');
    await page.locator('[data-save-program]').click();
    await expect.poll(() => page.evaluate(() => window.fixtureRows[0].payload.stem_criteria[0].criteria[0].students)).toBe('מענה STEM מעודכן לבדיקה');
    assert.equal(await page.evaluate(() => window.fixtureRows[0].payload.stem_criteria.flatMap((g) => g.criteria).length), 18);
    assert.equal(await page.evaluate(() => window.fixtureRows[0].payload.stem_criteria[0].criteria[0].source_metadata), 'keep');
    assert.equal(await page.evaluate(() => window.fixtureRows[0].payload.stem_criteria[0].criteria[0].educators), 'לא רלוונטי לבדיקה');
    await page.locator('[data-tab="documents"]').click();
    await expect(page.getByText('תבניות וטפסים', { exact: true })).toBeVisible();
    await expect(page.locator('[data-export-dialog]')).toBeDisabled();
    await page.locator('[data-tab="program"]').click();
    for (const [width, height] of [[1366, 768], [1440, 900], [1600, 900], [1920, 1080], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await expect(filters).toHaveCount(0);
      const frame = await page.locator('#fixture > .gt').boundingBox();
      assert.ok(frame.width >= width - 20, `workspace must use full available width at ${width}, got ${frame.width}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      assert.equal(overflow, false, `page must fit viewport ${width}`);
    }
    await page.locator('[data-select="test-program"][data-submission-code="106"]').click();
    await expect(page.locator('[data-dossier-toggle="details"]')).toBeVisible();
    await expect(page.locator('#fixture')).not.toContainText(/מיפוי|לא מופה|תבנית לא אומתה/);
    await expect(filters).toHaveCount(0);
    await page.getByRole('button', { name: 'קליטה מ־ChatGPT' }).click();
    const importDialog = page.getByRole('dialog', { name: 'קליטה מ־ChatGPT' });
    const importText = importDialog.getByRole('textbox', { name: 'מקבץ JSON לתוכנית אחת' });
    const evidenceUrl = 'https://think365orgil.sharepoint.com/sites/taasiyeda2027/Shared%20Documents/evidence.pdf?web=1';
    await importText.fill(JSON.stringify({
      version: 1, program: 123,
      changes: [
        { field: 'details.summary', value: 'תקציר חדש ממקבץ' },
        { basket: 106, question: '106.1', documents: [{ name: 'evidence.pdf', type: 'אסמכתה', url: evidenceUrl }] },
        { basket: 106, question: 2, value: 'תשובה שלא נבחרה' },
        { basket: 106, question: 3, value: 'לא מספר' },
        { field: 'stem_criteria', value: [{ group: 'תחום התוכן', criteria: [
          { id: 1, students: 'מענה חדש לתלמידים', educators: 'מענה לצוות שלא נבחר' }
        ] }] }
      ]
    }));
    const writesBeforeImport = await page.evaluate(() => window.fixtureWrites.length);
    await importDialog.getByRole('button', { name: 'בדיקה והשוואה' }).click();
    await expect(importDialog.getByText('תקציר חדש ממקבץ')).toBeVisible();
    await expect(importDialog.getByText('יש להזין מספר תקין.')).toBeVisible();
    await expect(importDialog.getByRole('button', { name: 'אישור ושמירת הנבחרים' })).toBeDisabled();
    assert.equal(await page.evaluate(() => window.fixtureWrites.length), writesBeforeImport);
    await importDialog.getByRole('checkbox', { name: 'אישור תקציר התוכנית' }).check();
    const stemPreview = importDialog.getByRole('row').filter({ hasText: 'מענה חדש לתלמידים' });
    await expect(stemPreview).toContainText('מענה STEM מעודכן לבדיקה');
    await stemPreview.getByRole('checkbox').check();
    const evidencePreview = importDialog.getByRole('row').filter({ hasText: 'evidence.pdf' });
    await expect(evidencePreview).toContainText(evidenceUrl);
    await evidencePreview.getByRole('checkbox').check();
    await importDialog.getByRole('button', { name: 'אישור ושמירת הנבחרים' }).click();
    await expect(page.getByText(/נשמרו ואומתו 3 שינויים מול Supabase/)).toBeVisible();
    if (!await page.locator('[data-dossier-section="questionnaires"]').isVisible()) {
      await page.locator('[data-dossier-toggle="questionnaires"]').click();
    }
    if (!await page.getByRole('link', { name: 'evidence.pdf' }).isVisible()) {
      await page.locator('.gt-qnav__num').first().click();
    }
    await expect(page.getByRole('link', { name: 'evidence.pdf' })).toHaveAttribute('href', evidenceUrl);
    assert.equal(await page.evaluate(() => window.fixtureRows[0].payload.details.summary), 'תקציר חדש ממקבץ');
    const stemSaved = await page.evaluate(() => window.fixtureRows[0].payload.stem_criteria[0].criteria[0]);
    assert.equal(stemSaved.students, 'מענה חדש לתלמידים');
    assert.equal(stemSaved.educators, 'לא רלוונטי לבדיקה');
    assert.equal(stemSaved.source_metadata, 'keep');
    assert.notEqual(await page.evaluate(() => window.fixtureRows[0].payload.associations[0].questions[1].answer), 'תשובה שלא נבחרה');
    assert.equal(await page.evaluate(() => window.fixtureWrites.length), writesBeforeImport + 1);
    await page.getByRole('button', { name: 'קליטה מ־ChatGPT' }).click();
    await importText.fill(JSON.stringify({ version: 1, program: 'test-program', changes: [
      { basket: 106, question: 2, value: 'תשובה באישור מרוכז' },
      { field: 'syllabus_sessions', value: [{ topic: 'סילבוס לבדיקה', content: 'תוכן מפגש' }] }
    ] }));
    await importDialog.getByRole('button', { name: 'בדיקה והשוואה' }).click();
    await importDialog.getByRole('button', { name: 'בחירת כל השינויים התקינים' }).click();
    await page.evaluate(() => { window.fixtureRows[0].revision++; });
    await importDialog.getByRole('button', { name: 'אישור ושמירת הנבחרים' }).click();
    await expect(importDialog.getByRole('status')).toContainText('הרשומה השתנתה מאז ההשוואה');
    assert.equal(await page.evaluate(() => window.fixtureWrites.length), writesBeforeImport + 1);
    await importDialog.getByRole('button', { name: 'בדיקה והשוואה' }).click();
    await importDialog.getByRole('button', { name: 'בחירת כל השינויים התקינים' }).click();
    await importDialog.getByRole('button', { name: 'אישור ושמירת הנבחרים' }).click();
    await expect(page.getByText(/נשמרו ואומתו 2 שינויים מול Supabase/)).toBeVisible();
    assert.equal(await page.evaluate(() => window.fixtureRows[0].payload.syllabus_sessions[0].topic), 'סילבוס לבדיקה');
    assert.equal(await page.evaluate(() => Object.hasOwn(window.fixtureRows[0].payload.syllabus_sessions[0], 'duration_minutes')), false);
    assert.equal(await page.evaluate(() => window.fixtureRows[0].payload.associations[0].questions[1].answer), 'תשובה באישור מרוכז');
    // Exercise the full import dialog on 18 isolated records with a stale revision in the middle.
    const synthetic = await page.evaluate(async () => {
      const records = Array.from({ length: 18 }, (_, index) => ({
        id: `batch-fixture-${index}`, kind: 'program', title: `תוכנית מקבץ ${index + 1}`, revision: 1,
        payload: { number: 92000 + index, details: { summary: 'תקציר קודם', goal: 'מטרה קודמת' },
          final_answers: { 'details.goal': { value: 'מטרה קודמת' } }, associations: [{ code: 112, status: 'להגיש' }] }
      }));
      window.fixtureRows = records;
      window.fixtureWrites = [];
      window.fixtureHistory = [];
      await window.TenderFixture.mountGefenTender(document.querySelector('#fixture'));
      return records;
    });
    await expect(page.locator('[data-select]')).toHaveCount(18);
    await page.getByRole('button', { name: 'קליטה מ־ChatGPT' }).click();
    const batchText = importDialog.getByRole('textbox', { name: 'מקבץ JSON לתוכנית אחת או לכמה תוכניות' });
    const batchPacket = { version: 1, programs: synthetic.map((record, index) => ({
      program: index % 2 ? record.payload.number : record.id,
      changes: [
        { field: 'details.summary', value: `תקציר חדש ${index + 1}` },
        { field: 'details.goal', value: 'מטרה מוגנת' },
        { field: 'syllabus', value: 'סילבוס אופציונלי' }
      ]
    })) };
    await batchText.fill(JSON.stringify(batchPacket));
    await importDialog.getByRole('button', { name: 'בדיקה והשוואה' }).click();
    const programs = importDialog.locator('[data-import-program]');
    await expect(programs).toHaveCount(18);
    await expect(programs.first().getByText('התשובה כבר אושרה.')).toBeVisible();
    const programCheck = programs.first().getByRole('checkbox', { name: 'בחירת התוכנית' });
    await programCheck.check();
    await expect(programs.first().locator('[data-import-index]:checked')).toHaveCount(2);
    await programCheck.uncheck();
    await expect(programs.first().locator('[data-import-index]:checked')).toHaveCount(0);
    await importDialog.getByRole('button', { name: 'בחירת כל השינויים התקינים' }).click();
    const failedProgram = programs.nth(8);
    await failedProgram.getByRole('checkbox', { name: 'אישור סילבוס' }).uncheck();
    await page.evaluate(() => {
      window.fixtureRows[8].revision++;
      const rpc = window.tenderTestApi.rpc;
      window.tenderTestApi.rpc = async (name, args) => {
        if (name === 'gefen_tender_2027_import' && args.p_id === 'batch-fixture-0') {
          window.firstProgramSaveCalls = (window.firstProgramSaveCalls || 0) + 1;
          await new Promise((resolve) => { window.releaseFixtureImport = resolve; });
        }
        return rpc(name, args);
      };
    });
    const saveSelected = importDialog.getByRole('button', { name: 'אישור ושמירת הנבחרים' });
    await saveSelected.evaluate((button) => {
      const submit = button.onclick;
      button.click();
      submit();
    });
    await expect(importDialog.getByRole('progressbar')).toHaveAttribute('max', '18');
    await expect(importDialog.getByRole('status')).toHaveText('נשמרו 0 מתוך 18 תוכניות שנבחרו');
    await expect(saveSelected).toHaveCount(0);
    assert.equal(await page.evaluate(() => window.firstProgramSaveCalls), 1);
    await page.evaluate(() => window.releaseFixtureImport());
    const results = importDialog.locator('[data-import-results]');
    await expect(results.getByRole('listitem')).toHaveCount(18);
    await expect(results.getByText(/נשמרו ואומתו 2 שינויים/)).toHaveCount(17);
    await expect(results.getByText(/הרשומה השתנתה מאז ההשוואה/)).toHaveCount(1);
    assert.equal(await page.evaluate(() => window.fixtureWrites.length), 17);
    await expect(importDialog.getByRole('status')).toContainText('הקליטה הושלמה חלקית');
    await expect(importDialog.locator('[data-import-totals]')).toContainText('תוכניות שעודכנו 17 · שדות שנשמרו 34 · שגיאות 19');
    const finishImport = importDialog.getByRole('button', { name: 'סיום וחזרה לרשימת התוכניות' });
    await expect(finishImport).toBeHidden();
    await results.getByRole('button', { name: 'בדיקה מחדש של התוכניות שנכשלו' }).click();
    await expect(programs).toHaveCount(1);
    await expect(programs.first()).toContainText('תוכנית מקבץ 9');
    await expect(programs.first().locator('[data-import-index]')).toHaveCount(1);
    await importDialog.getByRole('button', { name: 'בחירת כל השינויים התקינים' }).click();
    await saveSelected.click();
    await expect(results.getByText(/נשמרו ואומתו/)).toHaveCount(18);
    await expect(importDialog).toBeVisible();
    await expect(importDialog.getByRole('status')).toContainText('הקליטה הושלמה בהצלחה');
    await expect(importDialog.locator('[data-import-totals]')).toContainText('תוכניות שעודכנו 18 · שדות שנשמרו 35 · שגיאות 18');
    await expect(finishImport).toBeFocused();
    await page.evaluate(() => { window.fixtureRows[0].title = 'שם מעודכן מהשרת'; });
    await finishImport.click();
    await expect(importDialog).toBeHidden();
    await expect(page.locator('[data-select="batch-fixture-0"]')).toContainText('שם מעודכן מהשרת');
    const afterBatch = await page.evaluate(() => ({
      writes: window.fixtureWrites, history: window.fixtureHistory, records: window.fixtureRows
    }));
    assert.deepEqual(afterBatch.writes.map((write) => write.p_id).sort(), synthetic.map((record) => record.id).sort());
    assert.equal(afterBatch.writes.at(-1).p_id, 'batch-fixture-8');
    assert.equal(afterBatch.writes.at(-1).p_expected_revision, 2);
    assert.equal(afterBatch.history.filter((entry) => entry.area === 'details').length, 18);
    for (const [index, record] of afterBatch.records.entries()) {
      assert.equal(record.payload.details.summary, `תקציר חדש ${index + 1}`);
      assert.equal(record.payload.details.goal, 'מטרה קודמת');
      assert.equal(record.payload.syllabus, index === 8 ? undefined : 'סילבוס אופציונלי');
    }
    const ids = ['p-960', 'p-46091'];
    const basket112 = { code: 112, status: 'להגיש', questions: [{ id: '112.1', answer: 'תשובה קיימת' }] };
    await page.evaluate(({ ids, basket112 }) => {
      let criterionId = 0;
      window.fixtureRows = [
        ...[...ids, 'game-lab'].map((id, i) => ({
          id, kind: 'program', title: id, revision: 3,
          payload: { number: [960, 46091, 42][i], associations: [basket112], details: { summary: 'תקציר קיים' } }
        })),
        { id: 'p-new-google-ai', kind: 'program', revision: 1, title: 'STEM template', payload: {
          associations: [{ code: 706, status: 'להגיש', questions: Array.from({ length: 5 }, (_, i) => ({
            id: `706.${i + 1}`, number: i + 1, label: `שאלה ${i + 1}`, answer: 'תשובת מקור', attachments: ['source']
          })) }],
          stem_criteria: [4, 4, 5, 2, 3].map((count, i) => ({
            group: `קבוצה ${i + 1}`, minimum: 1, criteria: Array.from({ length: count }, () => ({
              id: ++criterionId, label: `קריטריון ${criterionId}`, verified: true, students: 'תשובת מקור'
            }))
          }))
        } }
      ];
      window.fixtureWrites = [];
      return window.TenderFixture.mountGefenTender(document.querySelector('#fixture'));
    }, { ids, basket112 });
    for (const id of ids) {
      await page.locator(`[data-select="${id}"]`).click();
      await page.locator('[data-initialize-stem]').click();
      await expect(page.locator('[data-submission-code-select]')).toHaveValue('706');
      await expect(page.locator('.gt-qnav__num')).toHaveCount(5);
      await page.locator('[data-stem-mode]').click();
      await expect(page.locator('[data-stem-field="students"]')).toHaveCount(18);
      await page.locator('[data-list-back]').click();
    }
    const writes = await page.evaluate(() => window.fixtureWrites);
    assert.deepEqual(writes.map(({ p_id }) => p_id), ids);
    for (const { p_payload, p_expected_revision, p_mode } of writes) {
      assert.equal(p_expected_revision, 3);
      assert.equal(p_mode, 'save_payload');
      assert.deepEqual(p_payload.associations[0], basket112);
      assert.equal(p_payload.details.summary, 'תקציר קיים');
      assert.equal(p_payload.associations[1].status, 'להגיש');
      assert.ok(p_payload.associations[1].questions.every((q) => q.answer === '' && q.answer_extra === '' && !q.attachments));
      assert.ok(p_payload.stem_criteria.flatMap((g) => g.criteria).every((c) => !c.verified && c.students === '' && c.educators === ''));
    }
    await page.evaluate(() => window.TenderFixture.mountGefenTender(document.querySelector('#fixture')));
    for (const id of ids) {
      await page.locator(`[data-select="${id}"][data-submission-code="112"]`).click();
      await expect(page.locator('[data-initialize-stem]')).toHaveCount(0);
      await page.locator('[data-dossier-toggle="questionnaires"]').click();
      await page.locator('[data-submission-code-select]').selectOption('706');
      await expect(page.locator('.gt-qnav__num')).toHaveCount(5);
      await page.locator('[data-stem-mode]').click();
      await expect(page.locator('[data-stem-field="educators"]')).toHaveCount(18);
      await page.locator('[data-list-back]').click();
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('Round 2 shell layout, full-width workspace, status clarity and non-overlapping save bar', { timeout: 60000 }, async () => {
  const adminCss = (await readFile('frontend/src/screens/admin-home.js', 'utf8'))
    .match(/<style>([\s\S]*?)<\/style>/)?.[1] || '';
  const mainCss = await readFile('frontend/src/styles/main.css', 'utf8');
  const tenderCss = await readFile('frontend/src/styles/gefen-tender-2027.css', 'utf8');
  const bundled = await build({
    stdin: {
      contents: `import { mountGefenTender } from './frontend/src/screens/gefen-tender-2027.js';
      window.mountGefenTender = mountGefenTender;`,
      resolveDir: process.cwd(),
      loader: 'js'
    },
    bundle: true,
    write: false,
    format: 'iife',
    plugins: [{
      name: 'mock-gefen-round2-deps',
      setup(api) {
        api.onResolve({ filter: /^\.\.\/(supabase-client|state)\.js$/ }, (args) => ({ path: args.path, namespace: 'mock' }));
        api.onResolve({ filter: /gefen-tender-2027\.css$/ }, () => ({ path: 'css', namespace: 'mock' }));
        api.onLoad({ filter: /state\.js/, namespace: 'mock' }, () => ({ contents: `export const state = { user: { role: 'admin', name: 'משתמש בדיקה' } };` }));
        api.onLoad({ filter: /css/, namespace: 'mock' }, () => ({ contents: '' }));
        api.onLoad({ filter: /supabase-client\.js/, namespace: 'mock' }, () => ({
          contents: `
          window.r2Rows = [{
            id: 'prog-6089',
            kind: 'program',
            title: 'יזמות ביומימיקרי (יסודי)',
            revision: 1,
            updated_at: '2026-12-01T10:00:00Z',
            payload: {
              number: 6089,
              details: { name: 'יזמות ביומימיקרי (יסודי)', domain: 'לימודי', summary: 'תקציר בדיקה' },
              associations: [
                {
                  code: 112,
                  validity: '2027',
                  status: 'בתוקף',
                  questions: [
                    { id: '112.1', number: 1, label: 'שאלה ארוכה עם דרישות מקצועיות', answer_type: 'text', limit: 2000,
                      requirements: 'פירוט מתודולוגיה ורציונל פדגוגי מלא', threshold_conditions: 'עמידה בדרישות תת סל 112',
                      answer: 'תשובה מפורטת לבדיקה. '.repeat(60) },
                    { id: '112.2', number: 2, label: 'שאלה חלקית כן/לא + טקסט', answer_type: 'yes_no_text',
                      answer: 'כן', answer_extra: '' },
                    { id: '112.6', number: 6, label: 'שאלת בחירה ותיבות סימון', answer_type: 'multi_choice',
                      choices: ['חטיבה צעירה', 'יסודי', 'חט״ב', 'חט״ע', 'חינוך מיוחד'], answer: ['יסודי'] },
                    { id: '112.8', number: 8, label: 'שאלה חסרה לבדיקה', answer_type: 'text', limit: 500, answer: '' },
                    { id: '112.12', number: 12, label: 'שאלה בחריגה לבדיקה', answer_type: 'text', limit: 10, answer: 'טקסט ארוך החורג מהמגבלה' }
                  ]
                },
                {
                  code: 706,
                  validity: '2027',
                  status: 'להגיש',
                  questions: [
                    { id: '706.1', number: 1, label: 'שאלת STEM 1', answer: 'מענה מלא 1' },
                    { id: '706.2', number: 2, label: 'שאלת STEM 2', answer: 'מענה מלא 2' }
                  ]
                }
              ],
              knowledge_items: [{ id: 'k1', title: 'מסמך תכנית', content: 'מידע רלוונטי', related_questions: ['112.1'] }],
              historical_answers: [{ id: 'h1', tender_year: '2026', question_id: '112.1', answer: 'תשובה קודמת' }]
            }
          }, {
            id: 'admin',
            kind: 'administrative',
            title: 'הגשה מנהלית',
            revision: 1,
            updated_at: '2026-12-01T10:00:00Z',
            payload: { sections: {} }
          }];
          export const waitForSupabaseAuthSession = async () => ({ user: { id: 'u1' }, access_token: 'tok' });
          export const supabase = {
            from(table) {
              let id;
              const filters = [];
              return {
                select() { return this; },
                order() { return this; },
                limit() { return this; },
                range() { return this; },
                in(key, values) { filters.push([key, values]); return this; },
                gte() { return this; },
                eq(key, value) { if (key === 'id') id = value; filters.push([key, value]); return this; },
                single() { return Promise.resolve({ data: structuredClone(window.r2Rows.find((r) => r.id === id)), error: null }); },
                then(resolve) {
                  const src = table === 'gefen_tender_2027_history' ? [] : table === 'users'
                    ? [{ auth_user_id: 'u1', full_name: 'משתמש בדיקה' }] : window.r2Rows;
                  const selected = src.filter((row) => filters.every(([k, v]) => Array.isArray(v) ? v.includes(row[k]) : row[k] === v));
                  return Promise.resolve(resolve({ data: structuredClone(selected), error: null }));
                }
              };
            },
            async rpc(_fn, args) {
              const row = window.r2Rows.find((r) => r.id === args.p_id);
              row.payload = structuredClone(args.p_payload);
              row.revision++;
              row.updated_at = new Date().toISOString();
              return { data: structuredClone(row), error: null };
            }
          };`
        }));
      }
    }]
  });

  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setContent(`<!doctype html><html lang="he" dir="rtl"><head><style>${mainCss}</style><style>${adminCss}</style><style>${tenderCss}</style></head>
      <body><div class="app-shell route-admin-home"><aside class="shell-sidebar"></aside><div class="shell-main"><header class="shell-top"></header>
      <main class="shell-stage"><div id="screenRoot" class="screen-root"><div class="ds-screen-stack"><section class="admin-management-home">
        <header class="ds-page-header"><div><h1 class="ds-page-title">ניהול</h1><p class="ds-page-subtitle">כלי הניהול המרכזיים במקום אחד</p></div></header>
        <div data-course-results-main><button type="button" data-gefen-tender-open>מכרז גפ״ן 2027</button></div>
        <section data-gefen-tender-section hidden><button type="button" data-gefen-tender-back>חזרה לניהול</button><h2>מכרז גפן 2027</h2><div data-gefen-tender-workspace></div></section>
      </section></div></div></main></div></div></body></html>`);
    await page.addScriptTag({ content: bundled.outputFiles[0].text });
    await page.evaluate(() => {
      const pageHeader = document.querySelector('.admin-management-home > .ds-page-header');
      const main = document.querySelector('[data-course-results-main]');
      const tender = document.querySelector('[data-gefen-tender-section]');
      document.querySelector('[data-gefen-tender-open]').addEventListener('click', () => {
        pageHeader.hidden = true;
        main.hidden = true;
        tender.hidden = false;
        window.mountGefenTender(tender.querySelector('[data-gefen-tender-workspace]'));
      });
      document.querySelector('[data-gefen-tender-back]').addEventListener('click', () => {
        tender.hidden = true;
        main.hidden = false;
        pageHeader.hidden = false;
      });
    });

    // Banner visible on admin home before opening tender
    await expect(page.locator('.admin-management-home > .ds-page-header')).toBeVisible();
    await page.locator('[data-gefen-tender-open]').click();
    await expect(page.locator('.gt-header__title')).toHaveText('מכרז גפ״ן 2027');

    // Banner and duplicate outer heading hidden when tender is active, full width without 1120px cap
    await expect(page.locator('.admin-management-home > .ds-page-header')).toBeHidden();
    await expect(page.locator('[data-gefen-tender-section] > h2')).toBeHidden();
    for (const [width, height] of [[1366, 768], [1440, 900], [1600, 900], [1920, 1080], [390, 844]]) {
      await page.setViewportSize({ width, height });
      const metrics = await page.evaluate(() => {
        const gt = document.querySelector('.gt')?.getBoundingClientRect();
        const stage = document.querySelector('.shell-stage')?.getBoundingClientRect();
        return { gtW: gt?.width || 0, stageW: stage?.width || 0, overflowX: document.documentElement.scrollWidth > window.innerWidth };
      });
      assert.equal(metrics.overflowX, false, `no horizontal overflow at ${width}x${height}`);
      assert.ok(metrics.gtW >= metrics.stageW - 24, `gt must fill shell-stage at ${width}x${height} (${metrics.gtW} vs ${metrics.stageW})`);
    }

    // Open Program 6089 questionnaire (basket 112 is valid, basket 706 is historical)
    await page.setViewportSize({ width: 1366, height: 768 });
    await expect(page.locator('[data-goto-submission="prog-6089"][data-submission-code="112"]')).toHaveCount(0);
    const validRow = page.locator('.gt-submission-group--valid [data-submission-row="prog-6089"][data-submission-code="112"]');
    await expect(validRow).toHaveCount(1);
    await expect(validRow.locator('progress, [data-program-gaps]')).toHaveCount(0);
    await page.locator('[data-list-basket]').selectOption('112');
    await expect(validRow).toHaveCount(1);
    await expect(page.locator('[data-submission-row][data-submission-code="706"]')).toHaveCount(0);
    await page.locator('[data-list-basket]').selectOption('');
    await page.locator('[data-list-sort]').selectOption('basket');
    for (const group of await page.locator('.gt-submission-group').all()) {
      const codes = await group.locator('[data-submission-row]').evaluateAll((rows) =>
        rows.map((row) => Number(row.dataset.submissionCode)));
      assert.deepEqual(codes, [...codes].sort((a, b) => a - b));
    }
    await validRow.locator('td').first().click();
    await expect(page.locator('[data-submission-code-select]')).toHaveValue('112');
    await page.locator('[data-list-back]').click();
    const historical = page.locator('[data-submission-row="prog-6089"][data-submission-code="706"]');
    await expect(historical).toHaveCount(0);
    await validRow.locator('td').first().click();
    await page.locator('[data-dossier-toggle="documents"]').click();
    await page.locator('[data-program-sub="knowledge"]').click();
    await expect(page.locator('[data-historical-associations]')).toContainText('שאלת STEM 1');
    await page.locator('[data-dossier-toggle="questionnaires"]').click();
    await page.locator('[data-submission-code-select]').selectOption('706');
    await expect(page.locator('[data-submission-code-select]')).toHaveValue('706');
    await page.locator('[data-submission-code-select]').selectOption('112');
    await expect(page.locator('[data-dossier-section="questionnaires"]')).toBeVisible();
    await expect(page.locator('.gt-dossier-nav')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(page.locator('.gt-dossier-nav [data-dossier-toggle="ministry"]')).toContainText('ללא חובת הגשה');

    const strip = page.locator('[data-status-clarification]');
    await expect(strip.locator('[data-status-validity]')).toContainText('בתוקף');
    await expect(strip.locator('[data-status-selected], [data-status-required], [data-status-readiness]')).toHaveCount(0);
    await expect(page.locator('.gt-q-progress-wrap, [data-q-missing], [data-q-state]')).toHaveCount(0);

    // Collapsible requirements starts closed and opens on click
    const reqDetails = page.locator('details.gt-question-requirements');
    await expect(reqDetails).toHaveCount(1);
    assert.equal(await reqDetails.evaluate((el) => el.open), false);
    await reqDetails.locator('summary').click();
    assert.equal(await reqDetails.evaluate((el) => el.open), true);
    await expect(reqDetails).toContainText('פירוט מתודולוגיה ורציונל פדגוגי מלא');
    await reqDetails.locator('summary').click();

    // Save bar NEVER overlaps answer area on long question (top & scrolled), choice question, or mobile
    const assertNoOverlap = async (label) => {
      const check = await page.evaluate(() => {
        const actions = document.querySelector('.gt-qwork .gt-q-actions');
        const answer = document.querySelector('.gt-qwork .gt-answer-area');
        const refs = document.querySelector('.gt-qwork .gt-question-references');
        const ar = actions.getBoundingClientRect();
        const an = answer.getBoundingClientRect();
        const rf = refs.getBoundingClientRect();
        return {
          pos: getComputedStyle(actions).position,
          overlapsAnswer: ar.top < an.bottom - 1 && ar.bottom > an.top + 1,
          overlapsRefs: ar.top < rf.bottom - 1 && ar.bottom > rf.top + 1
        };
      });
      assert.equal(check.pos, 'static', `${label}: save bar must be in-flow (static)`);
      assert.equal(check.overlapsAnswer, false, `${label}: save bar must not overlap answer area`);
      assert.equal(check.overlapsRefs, false, `${label}: save bar must not overlap helper bar`);
    };

    await assertNoOverlap('long-question-top');
    await page.evaluate(() => {
      const stage = document.querySelector('.shell-stage');
      if (stage) stage.scrollTop = 260;
      window.scrollTo(0, 260);
    });
    await assertNoOverlap('long-question-scrolled');

    // The archived questionnaire keeps its chapter and question navigation.
    await expect(page.locator('.gt-qnav .gt-qnav__chapter')).toHaveCount(2);
    await expect(page.locator('.gt-qnav [data-q-state]')).toHaveCount(0);
    await page.locator('.gt-qnav [data-q-goto="2"]').click();
    await assertNoOverlap('multi-choice-question');

    // Mobile 390x844 check
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoOverlap('mobile-390');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);

    // Dark mode renders cleanly without JS errors
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await expect(page.locator('.gt-qwork')).toHaveCSS('background-color', 'rgb(17, 28, 45)');

    // Return to admin restores the admin banner
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.locator('[data-return-to-admin]').click();
    await expect(page.locator('.admin-management-home > .ds-page-header')).toBeVisible();

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
