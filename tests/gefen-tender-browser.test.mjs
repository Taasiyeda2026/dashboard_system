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
    headless: true, executablePath: existsSync('/repl/tools/bin/chromium') ? '/repl/tools/bin/chromium' : undefined,
    args: ['--no-sandbox']
  });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setContent('<main id="fixture"></main>');
  await page.addStyleTag({ content: await readFile('frontend/src/styles/gefen-tender-2027.css', 'utf8') });
  await page.evaluate(() => {
    window.fixtureRows = [
      { id: 'test-program', kind: 'program', title: 'תוכנית בדיקה', revision: 1, updated_at: '2026-11-30T08:00:00Z', payload: {
        number: 123, details: { name: 'תוכנית בדיקה', summary: 'תקציר שמור' },
        experience_records: [{ id: 'exp1', organization: 'ארגון קיים', period: '2026', unknown_source_field: 'preserve' }],
        knowledge_items: [], developer_ids: ['test-person'], operator_ids: ['test-person'],
        associations: [{ code: 106, status: 'להגיש', mapping_verified: true, questions: [
          { id: '106.1', number: 1, label: 'שאלה ראשונה לבדיקה', answer: 'תשובה שמורה', answer_type: 'text', mapping_verified: true },
          { id: '106.2', number: 2, label: 'שאלה שנייה לבדיקה', answer: '', answer_type: 'text', mapping_verified: true }
        ] }]
      } },
      { id: 'test-person', kind: 'operator', title: 'איש צוות בדיקה', revision: 1, payload: {
        person_experience_records: [{ id: 'pexp1', domain: 'תחום קיים', detail: 'פירוט', archived_evidence: 'preserve' }],
        person_recommenders: [{ id: 'prec1', name: 'ממליץ בדיקה', notes: 'לשמר' }]
      } },
      { id: 'admin-test', kind: 'administrative', title: 'מנהל בדיקה', revision: 1, payload: { sections: { 1: { notes: 'הערה קיימת', status: 'בהכנה' } } } }
    ];
    window.fixtureWrites = [];
    window.tenderTestApi = {
      from() {
        let id;
        return {
          select() { return this; }, order() { return this; },
          eq(key, value) { if (key === 'id') id = value; return this; },
          single() { return Promise.resolve({ data: structuredClone(window.fixtureRows.find((r) => r.id === id)), error: null }); },
          then(resolve) { return Promise.resolve(resolve({ data: structuredClone(window.fixtureRows), error: null })); }
        };
      },
      async rpc(name, args) {
        if (window.fixtureFailure) return { data: null, error: window.fixtureFailure };
        const row = window.fixtureRows.find((r) => r.id === args.p_id);
        if (args.p_expected_revision !== row.revision) return { data: null, error: { code: '40001', message: 'revision_conflict' } };
        row.payload = structuredClone(args.p_payload);
        row.revision++;
        row.updated_at = new Date().toISOString();
        window.fixtureWrites.push(structuredClone(args));
        return { data: structuredClone(row), error: null };
      }
    };
    window.confirm = () => true;
  });
  try {
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.evaluate(() => window.TenderFixture.mountGefenTender(document.querySelector('#fixture')));
    await expect(page.locator('.gt-nav [data-tab]')).toHaveCount(4);
    await page.locator('[data-select="test-program"]').click();
    await expect(page.locator('[data-dossier-section]')).toHaveCount(6);
    await page.locator('[data-field="summary"]').fill('תקציר חדש שנשמר לפני סגירה');
    await page.locator('[data-dossier-toggle="details"]').click();
    await expect.poll(() => page.evaluate(() => window.fixtureRows[0].payload.details.summary)).toBe('תקציר חדש שנשמר לפני סגירה');
    await page.locator('[data-dossier-toggle="details"]').click();
    await expect(page.locator('[data-field="summary"]')).toHaveValue('תקציר חדש שנשמר לפני סגירה');

    await page.locator('[data-dossier-toggle="questionnaires"]').click();
    await page.locator('.gt-dossier-questionnaire > summary').click();
    await page.locator('[data-goto-submission="test-program"]').click();
    await page.locator('[data-question-view="all"]').click();
    await page.locator('[data-question-card="0"] summary').click();
    await page.locator('[data-question-card="1"] summary').click();
    await page.locator('[data-answer-block="0"] [data-q-text]').fill('תשובה א מעודכנת');
    await page.locator('[data-answer-block="1"] [data-q-text]').fill('תשובה ב מעודכנת');
    await page.locator('[data-save-answer="1"]').click();
    await expect.poll(() => page.evaluate(() => window.fixtureRows[0].payload.associations[0].questions.map((q) => q.answer))).toEqual(['תשובה א מעודכנת', 'תשובה ב מעודכנת']);
    await page.locator('[data-filter-q]').selectOption('empty');
    await expect(page.locator('.gt-empty')).toContainText('אין שאלות התואמות');
    await expect(page.locator('[data-filter-q]')).toBeVisible();
    await page.locator('[data-filter-q]').selectOption('');

    await page.locator('[data-tab="administrative"]').click();
    await page.locator('[data-admin-edit="1"]').click();
    await page.locator('[data-admin-panel="1"] [data-a="notes"]').fill('הערה מנהלית שנשמרת אוטומטית');
    await expect.poll(() => page.evaluate(() => window.fixtureRows.find((r) => r.kind === 'administrative').payload.sections[1].notes)).toBe('הערה מנהלית שנשמרת אוטומטית');
    await page.locator('[data-tab="program"]').click();
    await page.locator('[data-select="test-program"]').click();
    await page.locator('[data-field="summary"]').fill('טיוטה בזמן כשל תקשורת');
    await page.evaluate(() => { window.fixtureFailure = { message: 'network unavailable' }; });
    await page.locator('[data-save-program]').click();
    await expect(page.locator('[data-gt-status]')).toContainText('שגיאת שמירה');
    await expect(page.locator('[data-field="summary"]')).toHaveValue('טיוטה בזמן כשל תקשורת');
    await page.locator('[data-list-back]').click();
    await expect(page.locator('[data-dossier-section]')).toHaveCount(6);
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
    await page.locator('[data-dialog-close]').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('[data-dossier-toggle="details"]')).toBeVisible();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
