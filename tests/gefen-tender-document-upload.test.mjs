import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import {
  administrativeDocuments, administrativeDocumentProgress, withAdministrativeDocuments,
  makeAdministrativeLink, ADMIN_FILE_RULES,
  GEFEN_DOC_MAX_BYTES,
  fileRuleForArea,
  makeLinkedDocument,
  normalizeDocuments,
  primaryDocumentUrl,
  renderDocumentUploader,
  validateUploadFile
} from '../frontend/src/gefen-tender/document-upload.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('admin file rules enforce 5MB and typed accepts for key sections', () => {
  assert.equal(ADMIN_FILE_RULES[1].maxBytes, GEFEN_DOC_MAX_BYTES);
  assert.deepEqual(ADMIN_FILE_RULES[3].accept, ['.pdf']);
  assert.equal(ADMIN_FILE_RULES[5].multiple, true);
  assert.equal(ADMIN_FILE_RULES[12].multiple, true);
  const rule = fileRuleForArea('administrative', 3);
  assert.equal(rule.multiple, true);
  assert.equal(rule.accept.includes('.pdf'), true);
  assert.equal(rule.accept.includes('.docx'), false);
});

test('validateUploadFile rejects oversized and wrong-type files', () => {
  const rule = fileRuleForArea('administrative', 3);
  assert.throws(
    () => validateUploadFile({ name: 'a.pdf', size: GEFEN_DOC_MAX_BYTES + 1, type: 'application/pdf' }, rule),
    /5MB/
  );
  assert.throws(
    () => validateUploadFile({ name: 'a.docx', size: 100, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }, rule),
    /לא מורשה/
  );
  assert.doesNotThrow(() => validateUploadFile({ name: 'ok.pdf', size: 1024, type: 'application/pdf' }, rule));
});

test('normalizeDocuments upgrades legacy url strings and objects', () => {
  const fromUrl = normalizeDocuments('https://sharepoint.example/file.pdf');
  assert.equal(fromUrl.length, 1);
  assert.equal(fromUrl[0].url, 'https://sharepoint.example/file.pdf');
  assert.equal(fromUrl[0].source, 'link');

  const fromObj = normalizeDocuments({ name: 'a.pdf', url: 'https://x/a.pdf' });
  assert.equal(fromObj.length, 1);
  assert.equal(primaryDocumentUrl(fromObj), 'https://x/a.pdf');
});

test('makeLinkedDocument keeps SharePoint link option', () => {
  const doc = makeLinkedDocument('https://think365orgil.sharepoint.com/sites/x/doc.pdf', 'אישור');
  assert.equal(doc.source, 'link');
  assert.equal(doc.name, 'אישור');
  assert.equal(doc.url.includes('sharepoint.com'), true);
  assert.throws(() => makeLinkedDocument(''), /קישור/);
});

test('administrative attachments preserve legacy data and track review independently of submission', () => {
  const url = 'https://think365orgil.sharepoint.com/sites/taasiyeda2027/file.pdf';
  const section = { documents: [], url, expiry: '2026-05-01', status: 'הועלה / נחתם בגפ״ן', notes: 'לשמור' };
  const docs = administrativeDocuments(section);
  assert.equal(docs[0].url, url);
  assert.deepEqual(administrativeDocumentProgress({ 1: section, 2: { document_review: 'approved' } }),
    { attached: 1, approved: 0 });
  const approved = { ...section, document_review: 'approved' };
  assert.deepEqual(administrativeDocumentProgress({ 1: approved }), { attached: 1, approved: 1 });
  const updated = withAdministrativeDocuments(approved, []);
  assert.deepEqual(updated, { ...section, documents: [], url: '', document_review: '' });
  assert.deepEqual(administrativeDocumentProgress({ 1: updated }), { attached: 0, approved: 0 });
});

test('administrative links accept existing organizational SharePoint files without duplicate associations', () => {
  const base = 'https://think365orgil.sharepoint.com';
  const path = '/sites/taasiyeda2027/Shared Documents/test.pdf';
  const doc = makeAdministrativeLink(base + path, '', []);
  assert.equal(doc.name, 'test.pdf');
  assert.throws(() => makeAdministrativeLink(base + path + '?web=1#view', '', [doc]), /כבר משויך/);
  assert.throws(() => makeAdministrativeLink(base + '/:b:/r' + path + '?csf=1', '', [doc]), /כבר משויך/);
  assert.throws(() => makeAdministrativeLink(base + '/sites/taasiyeda2027/Forms/AllItems.aspx?id=' + encodeURIComponent(path), '', [doc]),
    /כבר משויך/);
  assert.throws(() => makeAdministrativeLink('https://example.test/test.pdf', '', []), /SharePoint/);
});

test('renderDocumentUploader is compact and exposes open/replace/unlink hooks', () => {
  const html = renderDocumentUploader({
    docs: [{
      name: 'תצהיר.pdf',
      url: 'https://example.com/t.pdf',
      uploaded_at: '2026-11-27T10:00:00.000Z',
      source: 'upload'
    }],
    area: 'administrative',
    scopeKey: 'admin:3',
    sectionNumber: 3
  });
  assert.match(html, /gt-upload/);
  assert.match(html, /data-doc-drop="admin:3"/);
  assert.match(html, /data-doc-pick="admin:3"/);
  assert.match(html, /data-doc-replace="admin:3"/);
  assert.match(html, /data-doc-unlink="admin:3"/);
  assert.match(html, /פתיחה/);
  assert.match(html, /הורדה/);
  assert.match(html, /החלפה/);
  assert.match(html, /הסרת שיוך/);
  assert.match(html, /data-doc-link-open="admin:3"/);
  assert.match(html, /accept="\.pdf"/);
  assert.doesNotMatch(html, /הושלם אוטומטית/);
});

test('edge function keeps Graph credentials server-side and maps tender folders', () => {
  const src = readFileSync(join(root, 'supabase/functions/gefen-tender-sharepoint/index.ts'), 'utf8');
  assert.match(src, /MS_TENANT_ID/);
  assert.match(src, /MS_CLIENT_SECRET/);
  assert.match(src, /rpc\/gefen_tender_2027_can_access/);
  assert.match(src, /11 - טופס מנהלי והצהרות/);
  assert.match(src, /05 - המלצות/);
  assert.match(src, /07 - ניסיון בהפעלת תוכניות/);
  assert.match(src, /06 - מפתחים ומפעילים/);
  assert.match(src, /08 - אישורים ואסמכתאות/);
  assert.match(src, /\/items\/\$\{encodeURIComponent\(folder\.id\)\}/);
  assert.equal(/client_secret:\s*["'][^$"']+["']/.test(src), false);
});

test('screen wires upload zones across admin program operator and documents tabs', () => {
  const src = readFileSync(join(root, 'frontend/src/screens/gefen-tender-2027.js'), 'utf8');
  assert.match(src, /renderDocumentUploader/);
  assert.match(src, /scopeKey: `admin:\$\{n\}`/);
  assert.match(src, /experience_documents/);
  assert.match(src, /recommendations_documents/);
  assert.match(src, /scopeKey: `operator:\$\{row\.id\}`/);
  assert.match(src, /data-doc-drop/);
  assert.match(src, /withAdministrativeDocuments\(a\.payload/);
  assert.doesNotMatch(src, /section\.status\s*=\s*['"]הושלם['"]/);
});

test('SharePoint gates the tender and rejects folder paths and deletions outside it', async () => {
  const src = readFileSync(join(root, 'supabase/functions/gefen-tender-sharepoint/index.ts'), 'utf8');
  const { code } = transformSync(src.replace(/^import .*;\n/, ''), { loader: 'ts' });
  let handler;
  let access = false;
  let parentPath = '/drive/root:/ניהול/תיקיה אחרת';
  const graphCalls = [];
  const json = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  runInNewContext(code, {
    Deno: { serve: (fn) => { handler = fn; }, env: { get: () => 'https://supabase.test' } },
    Response,
    URLSearchParams,
    fetch: async (url, options) => {
      if (url.includes('/rpc/')) {
        assert.equal(options.headers.Authorization, 'Bearer fixture');
        return json(access);
      }
      if (url.includes('login.microsoftonline.com')) return json({ access_token: 'fixture-graph' });
      graphCalls.push({ url, options });
      if (options.method === 'DELETE') return new Response(null, { status: 204 });
      return json({ file: {}, eTag: 'fixture-etag', parentReference: { path: parentPath } });
    }
  });
  const call = (body) => handler(new Request('https://edge.test', {
    method: 'POST',
    headers: { Authorization: 'Bearer fixture' },
    body: JSON.stringify(body)
  }));

  assert.equal((await call({ action: 'list_root' })).status, 403);
  access = true;
  for (const path of ['ניהול/תיקיה אחרת', 'ניהול/מכרז גפן 2027/../תיקיה אחרת']) {
    assert.equal((await call({ action: 'list', folder_path: path })).status, 403);
  }
  assert.equal(graphCalls.length, 0);
  assert.equal((await call({ action: 'delete', item_id: 'outside-id' })).status, 403);
  assert.equal(graphCalls.length, 1);
  parentPath = '/drive/root:/ניהול/מכרז גפן 2027/אסמכתאות';
  assert.equal((await call({ action: 'delete', item_id: 'inside-id' })).status, 200);
  assert.equal(graphCalls.at(-1).options.headers['If-Match'], 'fixture-etag');
});
