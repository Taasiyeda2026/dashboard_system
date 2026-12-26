import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('original catalog storage policy preserves private admin access', async () => {
  const sql = await read('../supabase/migrations/20261225010000_makers_lab_catalog_storage.sql');
  assert.match(sql, /'makers-lab-catalog', 'makers-lab-catalog', false/);
  assert.equal((sql.match(/create policy/g) || []).length, 1);
  assert.match(sql, /for select to authenticated/);
  assert.match(sql, /\(select public\.app_current_role\(\)\) = 'admin'/);
});

test('catalog frame is isolated from the dashboard and loaded only on demand', async () => {
  const [screen, home, catalog] = await Promise.all([
    read('../frontend/src/screens/makers-lab-catalog.js'),
    read('../frontend/src/screens/admin-home.js'),
    read('../frontend/src/screens/catalog.js')
  ]);
  const sandbox = screen.match(/setAttribute\('sandbox', '([^']+)'\)/)?.[1] || '';
  assert.ok(sandbox.includes('allow-modals'), 'printing requires allow-modals');
  assert.ok(!sandbox.includes('allow-same-origin'));
  assert.doesNotMatch(home, /import\s+[^(]*makers-lab-catalog/);
  assert.doesNotMatch(home, /data-makers-lab-open|makers-lab-catalog\.js/);
  assert.doesNotMatch(catalog, /import\s+[^(]*makers-lab-catalog/);
  assert.match(catalog, /import\('\.\/makers-lab-catalog\.js'\)/);
});

test('the catalog source document is not tracked in the public repository', () => {
  const root = new URL('..', import.meta.url);
  // git grep exits with 1 when nothing matches.
  assert.throws(
    () => execFileSync('git', ['grep', '-lE', 'data-id=.beresheet(paper|wood)', '--', '*.html', '*.js'], { cwd: root }),
    (error) => error.status === 1
  );
});

test('staff catalog has an explicit read-only permission and uses the original isolated renderer', async () => {
  const [sql, screen, registry] = await Promise.all([
    read('../supabase/migrations/20261226164500_makers_lab_catalog_staff_read.sql'),
    read('../frontend/src/screens/catalog.js'),
    read('../frontend/src/capability-registry.js')
  ]);
  assert.match(sql, /for select to authenticated/);
  assert.match(sql, /bucket_id = 'makers-lab-catalog'/);
  assert.match(sql, /name = 'catalog.html'/);
  for (const key of ['view_operations_management', 'view_catalog', 'view_makers_lab_catalog']) {
    assert.ok(sql.includes("app_has_permission('" + key + "')"));
  }
  assert.doesNotMatch(sql, /for (insert|update|delete|all)/i);
  assert.doesNotMatch(registry, /admin\.makers_lab_catalog/);
  assert.match(registry, /parent: 'operations.catalog'.*permission: 'view_makers_lab_catalog'/);
  assert.match(screen, /hasPermission\(user, 'view_makers_lab_catalog'\)/);
  assert.match(screen, /import\('\.\/makers-lab-catalog\.js'\)/);
  assert.match(screen, /const CATALOG_URL = '\.\/catalog\/summercatalog\/'/);
});
