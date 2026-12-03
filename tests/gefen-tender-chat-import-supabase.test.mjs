import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';

const { GEFEN_TEST_SUPABASE_URL: url, GEFEN_TEST_SUPABASE_KEY: key } = process.env;

test('Chromium imports through Supabase Auth and PostgREST and verifies persisted history', {
  skip: !url || !key ? 'Requires an isolated local Supabase fixture' : false,
  timeout: 60000
}, async () => {
  const endpoint = new URL(url);
  assert.equal(endpoint.hostname, '127.0.0.1', 'This test writes to synthetic local data only');
  const bundle = await build({
    stdin: {
      contents: `
        import { supabase } from './frontend/src/supabase-client.js';
        import { state } from './frontend/src/state.js';
        import { mountGefenTender } from './frontend/src/screens/gefen-tender-2027.js';
        window.fixture = { supabase, state, mountGefenTender };`,
      resolveDir: process.cwd()
    },
    define: { 'import.meta.env': JSON.stringify({ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: key }) },
    bundle: true, write: false, format: 'iife', loader: { '.css': 'empty' }
  });
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    args: ['--no-sandbox']
  });
  try {
    const page = await browser.newPage();
    await page.goto(url);
    await page.setContent('<main id="fixture"></main>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const before = await page.evaluate(async () => {
      const { supabase } = window.fixture;
      const { error } = await supabase.auth.signInWithPassword({ email: 'viewer@example.test', password: 'gefen-local-fixture-only' });
      if (error) throw error;
      const denied = await supabase.rpc('gefen_tender_2027_import', {
        p_id: 'p-new-arduino', p_expected_revision: 0, p_payload: {}
      });
      const deniedRows = await supabase.from('gefen_tender_2027').select('id').eq('id', 'p-new-arduino');
      await supabase.auth.signOut();
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: 'editor@example.test', password: 'gefen-local-fixture-only'
      });
      if (signInError) throw signInError;
      const { data: row, error: readError } = await supabase.from('gefen_tender_2027').select('*').eq('id', 'p-new-arduino').single();
      if (readError) throw readError;
      window.fixture.state.user = { role: 'business_development_manager', user_id: '3030', auth_user_id: data.user.id };
      await window.fixture.mountGefenTender(document.querySelector('#fixture'));
      return { denied: denied.error?.code, deniedRows: deniedRows.data, actor: data.user.id, row };
    });
    assert.equal(before.denied, '42501');
    assert.deepEqual(before.deniedRows, []);
    assert.equal(before.row.payload.number, null);
    await page.locator('[data-select="p-new-arduino"]').click();
    await page.getByRole('button', { name: 'קליטה מ־ChatGPT' }).click();
    const dialog = page.getByRole('dialog', { name: 'קליטה מ־ChatGPT' });
    await dialog.getByRole('textbox').fill(JSON.stringify({ version: 1, program: 'p-new-arduino', changes: [
      { basket: 106, question: 1, value: 'محمي' },
      { basket: 106, question: 2, value: 'תשובה جديدة' },
      { field: 'details.summary', value: 'תקציר ملخّص' },
      { field: 'syllabus_sessions', value: [
        { age_stage: 'יסודי', meeting_number: 1, topic: 'מבוא', content: 'תוכן בעברית' },
        { age_stage: 'المرحلة الإعدادية', meeting_number: 1, topic: 'مقدمة', content: 'المحتوى بالعربية' }
      ] }
    ] }));
    await dialog.getByRole('button', { name: 'בדיקה והשוואה' }).click();
    await expect(dialog.getByText('התשובה כבר אושרה.')).toBeVisible();
    await expect(dialog.getByText('תקציר ملخّص')).toBeVisible();
    await dialog.getByRole('button', { name: 'בחירת כל השינויים התקינים' }).click();
    const readback = page.waitForResponse((response) =>
      response.request().method() === 'GET' && new URL(response.url()).searchParams.get('id') === 'eq.p-new-arduino');
    await dialog.getByRole('button', { name: 'אישור ושמירת הנבחרים' }).click();
    assert.equal((await readback).ok(), true);
    await expect(page.getByText(/נשמרו ואומתו 3 שינויים מול Supabase/)).toBeVisible();
    const after = await page.evaluate(async () => {
      const { supabase } = window.fixture;
      const { data: row, error } = await supabase.from('gefen_tender_2027').select('*').eq('id', 'p-new-arduino').single();
      if (error) throw error;
      const { data: history, error: historyError } = await supabase.from('gefen_tender_2027_history')
        .select('area,revision,changed_by').eq('record_id', row.id).eq('revision', row.revision);
      if (historyError) throw historyError;
      const stale = await supabase.rpc('gefen_tender_2027_import', {
        p_id: row.id, p_expected_revision: row.revision - 1, p_payload: row.payload
      });
      const overwrite = structuredClone(row.payload);
      overwrite.associations[0].questions[0].answer_extra = 'שכתוב אסור';
      const protectedWrite = await supabase.rpc('gefen_tender_2027_import', {
        p_id: row.id, p_expected_revision: row.revision, p_payload: overwrite
      });
      return { row, history, stale: stale.error?.code, staleStatus: stale.status, protectedWrite: protectedWrite.error?.message };
    });
    assert.equal(after.row.revision, before.row.revision + 1);
    assert.equal(after.row.payload.details.summary, 'תקציר ملخّص');
    assert.equal(after.row.payload.details.goal, before.row.payload.details.goal);
    assert.equal(after.row.payload.associations[0].questions[1].answer, 'תשובה جديدة');
    assert.deepEqual(after.row.payload.associations[0].questions[2], before.row.payload.associations[0].questions[2]);
    assert.deepEqual(after.row.payload.final_answers, before.row.payload.final_answers);
    assert.deepEqual(after.row.payload.syllabus_sessions.map(({ age_stage }) => age_stage), ['יסודי', 'المرحلة الإعدادية']);
    assert.deepEqual(after.history.map(({ area }) => area).sort(), ['associations', 'details', 'syllabus_sessions']);
    assert.ok(after.history.every(({ changed_by }) => changed_by === before.actor));
    assert.equal(after.stale, 'PT409');
    assert.equal(after.staleStatus, 409);
    assert.equal(after.protectedWrite, 'final_answer_protected');
  } finally {
    await browser.close();
  }
});
