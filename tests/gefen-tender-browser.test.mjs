import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';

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
          contents: 'export const state={user:{role:"admin"}};'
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
  await page.evaluate(() => {
    window.fixtureRows = [
      { id: 'test-program', kind: 'program', title: 'תוכנית בדיקה', revision: 1, updated_at: '2026-11-30T08:00:00Z', payload: {
        number: 123, details: { name: 'תוכנית בדיקה', summary: 'תקציר שמור', skills: 'חשיבה ביקורתית ויצירתית, עבודת צוות', mode: ['פרונטלי'] },
        experience_records: [{ id: 'exp1', organization: 'ארגון קיים', period: '2026', unknown_source_field: 'preserve' }],
        knowledge_items: [], developer_ids: ['test-person'], operator_ids: ['test-person'],
        syllabus_sessions: Array.from({ length: 11 }, (_, i) => ({ id: `session-${i + 1}`, meeting_number: i + 1, topic: 'שאלת חקר', content: 'ניסוח שאלה ותכנון תהליך חקר', age_stage: 'כללי' })),
        stem_criteria: [4, 4, 5, 2, 3].map((count, gi) => ({
          group: ['תחום התוכן', 'תחום פדגוגי', 'תחום איכות והשפעה', 'תחום הערכה ומדידה', 'תחום יישום ותפעול'][gi], minimum: 1, source: 'https://example.test/official', criteria: Array.from({ length: count }, (_, ci) => ({
            id: `criterion-${gi}-${ci}`, label: `בדיקת יישום התוכנית בכיתה ${ci + 1}`, source: 'https://example.test/official',
            students: 'מענה קיים לבדיקה', educators: 'לא רלוונטי לבדיקה', verified: false, source_metadata: 'keep'
          }))
        })),
        associations: [{ code: 106, status: 'להגיש', mapping_verified: true, questions: [
          { id: '106.1', number: 1, label: 'שאלה ראשונה לבדיקה', answer: 'תשובה שמורה', answer_type: 'text', mapping_verified: true },
          { id: '106.2', number: 2, label: 'שאלה שנייה לבדיקה', answer: '', answer_type: 'text', mapping_verified: true },
          { id: '106.3', number: 3, label: 'בחירה קיימת', answer: 0, answer_type: 'number' }
        ] }, { code: 706, status: 'בתוקף', questions: [{ id: '706.fixture', number: 1, label: 'STEM fixture question', answer: 'stored STEM response' }] }]
      } },
      { id: 'single-program', kind: 'program', title: 'תוכנית בשיוך אחד', payload: {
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
      { id: 'admin-test', kind: 'administrative', title: 'מנהל בדיקה', revision: 1, payload: { sections: { 1: { notes: 'הערה קיימת', status: 'בהכנה' } } } }
    ];
    window.fixtureWrites = [];
    window.fixtureHistory = [];
    window.tenderTestApi = {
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
  });
  try {
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.evaluate(() => window.TenderFixture.mountGefenTender(document.querySelector('#fixture')));
    await expect(page.locator('.gt-nav [data-tab]')).toHaveCount(4);
    await expect(page.locator('.gt-metrics > div')).toHaveCount(6);
    await expect(page.locator('.gt-program-table tbody > tr')).toHaveCount(3);
    await expect(page.locator('.gt-program-table tbody > tr').first().locator('.gt-association-line')).toHaveCount(2);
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
    await page.locator('[data-select="single-program"]').click();
    await page.locator('[data-dossier-toggle="questionnaires"]').click();
    await expect(page.locator('[data-submission-code-select]')).toHaveValue('114');
    await expect(page.locator('[data-submission-code-select] optgroup')).toHaveCount(2);
    await expect(page.locator('.gt-empty')).toHaveText('שאלון טרם הוזן.');
    await page.locator('[data-submission-code-select]').selectOption('106');
    await expect(page.locator('[data-q-text]')).toHaveValue('תשובה קיימת');
    await page.locator('[data-program-gaps="single-program"]').click();
    await page.locator('dialog [data-gap-field="questionnaires"]').click();
    await expect(page.locator('[data-submission-code-select]')).toHaveValue('114');
    await page.locator('[data-list-back]').click();
    const filters = page.locator('input[type="search"], [data-required-only], [data-syllabus-age], [data-history-area], [data-history-date], [class*="gt-badge"], [class*="gt-qnav__dot"]');
    await expect(filters).toHaveCount(0);
    await expect(page.locator('[data-select="valid-program"]')).toBeVisible();
    await page.locator('[data-select="test-program"]').click();
    await expect(page.locator('.gt-dossier-nav [data-dossier-toggle]')).toHaveCount(6);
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
    assert.equal((await editor.locator('select[data-field="domain"]').boundingBox()).height, 32);
    assert.equal((await editor.locator('[data-knowledge-fill]').boundingBox()).height, 32);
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
    await expect(nav.getByRole('button').first()).toHaveCSS('text-decoration-line', 'underline');
    await expect(nav.getByRole('button').first()).toHaveCSS('border-top-width', '0px');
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
    await page.locator('[data-tab="operator"]').click();
    await page.locator('button[data-select="test-person"]').first().click();
    await page.locator('[data-pexp-id="pexp1"][data-pexp-field="detail"]').fill('ניסיון מקצועי מעודכן לבדיקה');
    await expect.poll(() => page.evaluate(() => window.fixtureRows.find((row) => row.id === "test-person").payload.person_experience_records[0].detail)).toBe('ניסיון מקצועי מעודכן לבדיקה');
    assert.equal(await page.evaluate(() => window.fixtureRows.find((row) => row.id === "test-person").payload.person_experience_records[0].archived_evidence), 'preserve');
    await page.locator('[data-tab="program"]').click();
    await page.locator('[data-select="test-program"]').click();
    await expect(page.locator('[data-dossier-section="questionnaires"]')).toBeVisible();
    await expect(page.locator('[data-question-view="single"]')).toBeDisabled();
    await page.locator('[data-dossier-toggle="details"]').click();
    await page.locator('[data-field="summary"]').fill('טיוטה בזמן כשל תקשורת');
    await page.evaluate(() => { window.fixtureFailure = { message: 'network unavailable' }; });
    await page.locator('[data-save-program]').click();
    await expect(page.locator('[data-gt-status]')).toContainText('שגיאת שמירה');
    await expect(page.locator('[data-field="summary"]')).toHaveValue('טיוטה בזמן כשל תקשורת');
    await page.locator('[data-list-back]').click();
    await expect(page.locator('.gt-dossier-nav [data-dossier-toggle]')).toHaveCount(6);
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
    await expect(page.locator('[data-export-official="151"]')).toBeDisabled();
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
    await page.locator('[data-stem-mode]').click();
    await expect(page.locator('[data-stem-workspace]')).toContainText('תחום התוכן');
    await expect(page.locator('[data-stem-workspace]')).not.toContainText(/criterion-0-0|מיפוי/);
    await page.locator('[data-stem-group-panel="0"] > summary').click();
    await page.locator('[data-stem-group-panel="0"] > details > summary').first().click();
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
    for (const [width, height] of [[1366, 768], [1600, 900], [1920, 1080], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await expect(filters).toHaveCount(0);
      const frame = await page.locator('#fixture > .gt').boundingBox();
      assert.ok(frame.width <= 1280);
      assert.ok(Math.abs(frame.x + frame.width / 2 - width / 2) < 1);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      assert.equal(overflow, false, `page must fit viewport ${width}`);
    }
    await page.locator('[data-select="test-program"]').click();
    await expect(page.locator('[data-dossier-toggle="details"]')).toBeVisible();
    await expect(page.locator('#fixture')).not.toContainText(/מיפוי|לא מופה|תבנית לא אומתה/);
    await expect(filters).toHaveCount(0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
