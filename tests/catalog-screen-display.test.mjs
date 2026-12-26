import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const CATALOG_JS = new URL('../frontend/src/screens/catalog.js', import.meta.url);
const API_JS = new URL('../frontend/src/api.js', import.meta.url);

function setupBrowserGlobals() {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost/' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.sessionStorage = dom.window.sessionStorage;
  globalThis.localStorage = dom.window.localStorage;
  return dom;
}

async function loadCatalogScreen() {
  setupBrowserGlobals();
  const mod = await import('../frontend/src/screens/catalog.js');
  return mod.catalogScreen;
}

test('catalog screen embeds the current summer catalog', async () => {
  const catalogScreen = await loadCatalogScreen();
  const html = catalogScreen.render({}, { state: { user: { role: 'authorized_user' } } });

  assert.match(html, /<h2 id="catalog-embed-title">קטלוג<\/h2>/);
  assert.match(html, /src="\.\/catalog\/summercatalog\/\?embed=dashboard"/);
  assert.match(html, /href="\.\/catalog\/summercatalog\/"/);
  assert.doesNotMatch(html, /קטלוג הקיץ החדש נטען מתוך המערכת/);
  assert.match(html, /פתח בחלון חדש/);
  assert.doesNotMatch(html, /catalog-admin-open-btn/);
});

test('MAKERS access remains permission-driven without admin-specific catalog controls', async () => {
  const src = await readFile(CATALOG_JS, 'utf8');
  assert.match(src, /hasPermission\(user, 'view_makers_lab_catalog'\)/);
  const catalogScreen = await loadCatalogScreen();
  const staff = { role: 'authorized_user', permissions: {
    view_operations_management: 'yes', view_catalog: 'yes',
    view_makers_lab_catalog: 'yes', manage_catalog: 'yes'
  }};
  const render = user => catalogScreen.render({}, { state: { user } });
  const admin = render({ role: 'admin' });
  const authorized = render(staff);
  assert.equal(admin, authorized);
  assert.match(admin, /data-catalog-makers-open/);
  assert.doesNotMatch(admin, /catalog-admin-open-btn|catalog-admin-marketer-select|הפקת קטלוג אדמין|ללא שיווק/);
  assert.doesNotMatch(render({ role: 'authorized_user' }), /data-catalog-makers-open/);
  assert.doesNotMatch(render({ ...staff, is_active: false }), /data-catalog-makers-open/);
});

test('catalog API mapping selects activity_no, audience_level and maps קורס to תוכנית', async () => {
  const src = await readFile(API_JS, 'utf8');
  assert.match(src, /activity_no,gefen_number,catalog_title/);
  assert.match(src, /audience_level,catalog_section/);
  assert.match(src, /catalogGroupToProductType\('programs'/);
  assert.match(src, /itemType === 'קורס'/);
});

test('catalog embed retains the normal iframe contract for administrators', async () => {
  const catalogScreen = await loadCatalogScreen();
  const html = catalogScreen.render({}, { state: { user: { role: 'admin' } } });
  assert.doesNotMatch(html, /catalog-admin-marketer-select|ללא שיווק/);
  assert.match(html, /class="catalog-embed-frame"/);
  assert.match(html, /title="קטלוג תעשיידע לקיץ"/);
  assert.match(html, /פתח בחלון חדש/);
});

test('dashboard selector hides duplicate branding only in embedded mode', async () => {
  const source = await readFile(new URL('../frontend/public/catalog/summercatalog/index.html', import.meta.url), 'utf8');
  const embedded = new JSDOM(source, { url: 'https://example.test/catalog/?embed=dashboard', runScripts: 'dangerously' });
  const standalone = new JSDOM(source, { url: 'https://example.test/catalog/', runScripts: 'dangerously' });
  assert.ok(embedded.window.document.documentElement.classList.contains('catalog-dashboard-embed'));
  assert.ok(!standalone.window.document.documentElement.classList.contains('catalog-dashboard-embed'));
  assert.match(source, /html\.catalog-dashboard-embed \.logo,\s*html\.catalog-dashboard-embed \.site-title,\s*html\.catalog-dashboard-embed \.site-sub\s*\{\s*display: none;/);
  const links = dom => [...dom.window.document.querySelectorAll('.btn-row a')].map(a => a.getAttribute('href'));
  assert.deepEqual(links(embedded), ['workshops.html?catalog=courses', 'workshops.html?catalog=workshops', 'tour.html']);
  assert.deepEqual(links(embedded), links(standalone));
  embedded.window.close();
  standalone.window.close();
});

test('catalog actions use the same style and embedded frame fits its flex container', async () => {
  const src = await readFile(CATALOG_JS, 'utf8');
  assert.match(src, /\.catalog-embed-open,\s*\.catalog-makers-action\s*\{[^}]*height: 34px;[^}]*border-radius: 8px;/);
  assert.match(src, /\.catalog-embed-frame-wrap\s*\{[^}]*flex: 1 1 auto;[^}]*min-height: 0;/);
  assert.match(src, /\.catalog-embed-frame\s*\{[^}]*height: 100%;/);
});
