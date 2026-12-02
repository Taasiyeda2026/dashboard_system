import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  POSTER_MANAGEMENT_URL,
  SPACETECH_CENTRAL_MANAGEMENT_URL,
  posterNavigationPlacement,
  posterManagementLinks,
} from '../frontend/src/poster-navigation.js';

test('poster navigation is restricted to admin, activities_manager, instructors and explicit poster capability', () => {
  assert.equal(posterNavigationPlacement({ role: 'admin' }), 'admin-management');
  assert.equal(posterNavigationPlacement({ role: 'admin', permissions: {manage_all_posters:'yes', view_israa_management:'yes'} }), 'admin-management');
  assert.equal(posterNavigationPlacement({ role: 'operation_manager' }), 'logo-management');
  assert.equal(posterNavigationPlacement({ role: 'activities_manager' }), 'manager-sidebar');
  assert.equal(posterNavigationPlacement({ role: 'instructor' }), 'instructor-spacetech');
  for (const role of ['manager', 'operations_manager', 'business_development_manager', 'finance', '']) {
    assert.equal(posterNavigationPlacement({ role }), null);
  }
  assert.equal(posterNavigationPlacement({ role: 'admin', is_active: false }), null);
  assert.equal(posterNavigationPlacement({ role: 'activities_manager', is_active: false }), null);
  assert.equal(posterNavigationPlacement({ role: 'instructor', is_active: false }), null);
  assert.equal(posterNavigationPlacement(null), null);
  assert.equal(
    POSTER_MANAGEMENT_URL,
    'https://taasiyeda2026.github.io/poster-prompt-pitch/app/?view=management',
  );
  assert.equal(
    SPACETECH_CENTRAL_MANAGEMENT_URL,
    'https://taasiyeda2026.github.io/poster-prompt-pitch/app/spacetech/?mode=cloud&view=management',
  );
});

test('central poster management links are exposed for instructors and managers', () => {
  const instructorLinks = posterManagementLinks({ role: 'instructor' });
  assert.equal(instructorLinks.length, 1);
  assert.equal(instructorLinks[0].url, POSTER_MANAGEMENT_URL);
  const managerLinks = posterManagementLinks({ role: 'activities_manager' });
  assert.equal(managerLinks.length, 1);
  assert.equal(managerLinks[0].url, POSTER_MANAGEMENT_URL);
});

test('dashboard navigation uses distinct placements and rechecks role on click', () => {
  const main = readFileSync(new URL('../frontend/src/main.js', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../frontend/src/screens/admin-home.js', import.meta.url), 'utf8');
  assert.ok(main.includes("['admin-management', 'manager-sidebar', 'instructor-spacetech', 'logo-management'].includes(posterNavigationPlacement(state.user))"));
  assert.equal(admin.split("posterNavigationPlacement(state.user) === 'admin-management'").length - 1, 1);
  assert.ok(main.includes('data-poster-manager-nav="true"'));
  assert.ok(!main.includes('data-spacetech-central-nav'));
  assert.ok(main.includes('POSTER_MANAGEMENT_URL'));
  assert.ok(!admin.includes("title: 'פוסטרים'"));
  assert.ok(admin.includes("title: 'ניהול קורסים'"));
});

 test('explicit poster capability grants only poster placement and can be revoked', () => {
  const user = {role:'business_development_manager', permissions:{manage_all_posters:'yes'}};
  assert.equal(posterNavigationPlacement(user), 'manager-sidebar');
  assert.equal(posterNavigationPlacement({...user, is_active:false}), null);
  assert.equal(posterNavigationPlacement({...user, permissions:{manage_all_posters:'no'}}), null);
  assert.equal(posterNavigationPlacement({...user, permissions:{manage_all_posters:false}}), null);
  const screen = readFileSync(new URL('../frontend/src/screens/israa-management.js', import.meta.url), 'utf8');
  assert.ok(!screen.includes('data-israa-posters'));
  assert.ok(!screen.includes('POSTER_MANAGEMENT_URL'));
 });

 test('poster capability is registered as a boolean admin editor permission', () => {
  const source = readFileSync(new URL('../frontend/src/screens/permissions.js', import.meta.url),'utf8');
  assert.ok(source.includes("manage_all_posters: 'no'"));
  assert.ok(source.includes("k.startsWith('can_') || k === 'manage_all_posters'"));
 });


test('admin SpaceTech course cards use central module destinations directly', () => {
  const admin = readFileSync(new URL('../frontend/src/screens/admin-home.js', import.meta.url), 'utf8');
  assert.ok(admin.includes("const CENTRAL_POSTER_APP = 'https://taasiyeda2026.github.io/poster-prompt-pitch/app/';"));
  for (const [id, suffix] of Object.entries({ research: 'spacetech/research/', poster: 'spacetech/', prompt: 'spacetech/prompt/', pitch: 'spacetech/pitch/' })) {
    assert.ok(admin.includes(id + ": CENTRAL_POSTER_APP + '" + suffix + "'"));
    assert.ok(admin.includes('data-course-module="' + id + '"'));
  }
  assert.ok(admin.includes('groups: SPACETECH_CENTRAL_MANAGEMENT_URL'));
  assert.ok(admin.includes('data-course-module="groups"'));
  assert.ok(admin.includes("window.open(SPACETECH_ADMIN_MODULES[module], '_blank', 'noopener,noreferrer')"));
  assert.ok(admin.includes("if(selected!=='spacetech'||!Object.hasOwn(SPACETECH_ADMIN_MODULES,module))return;"));
  assert.ok(!admin.includes('פתיחת ניהול הפוסטרים הקיים'));
  assert.ok(!admin.includes('spin-off/poster.html'));
});

test('Gefen 9545 and 53819 dashboard cards expose only the shared poster', () => {
  const admin = readFileSync(new URL('../frontend/src/screens/admin-home.js', import.meta.url), 'utf8');
  assert.ok(admin.includes("new Set(['artificial-intelligence', 'applied-ai'])"));
  assert.ok(admin.includes("isAiPoster ? tile.dataset.courseModule !== 'poster'"));
  assert.ok(admin.includes("AI_POSTER_PROGRAMS.has(selected) && module === 'poster'"));
  assert.ok(admin.includes("window.open(CENTRAL_POSTER_APP + selected + '/?mode=cloud&view=management', '_blank', 'noopener,noreferrer')"));
});
