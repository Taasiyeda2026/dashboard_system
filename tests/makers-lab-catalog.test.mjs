import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('catalog storage is private and readable by active admins only', async () => {
  const sql = await read('../supabase/migrations/20261225010000_makers_lab_catalog_storage.sql');
  assert.match(sql, /'makers-lab-catalog', 'makers-lab-catalog', false/);
  assert.equal((sql.match(/create policy/g) || []).length, 1);
  assert.match(sql, /for select to authenticated/);
  assert.match(sql, /\(select public\.app_current_role\(\)\) = 'admin'/);
});

test('catalog frame is isolated from the dashboard and loaded only on demand', async () => {
  const [screen, home] = await Promise.all([
    read('../frontend/src/screens/makers-lab-catalog.js'),
    read('../frontend/src/screens/admin-home.js')
  ]);
  const sandbox = screen.match(/setAttribute\('sandbox', '([^']+)'\)/)?.[1] || '';
  assert.ok(sandbox.includes('allow-modals'), 'printing requires allow-modals');
  assert.ok(!sandbox.includes('allow-same-origin'));
  assert.doesNotMatch(home, /import\s+[^(]*makers-lab-catalog/);
  assert.match(home, /import\('\.\/makers-lab-catalog\.js'\)/);
});

test('the catalog source document is not tracked in the public repository', () => {
  const root = new URL('..', import.meta.url);
  // git grep exits with 1 when nothing matches.
  assert.throws(
    () => execFileSync('git', ['grep', '-lE', 'data-id=.beresheet(paper|wood)', '--', '*.html', '*.js'], { cwd: root }),
    (error) => error.status === 1
  );
});
