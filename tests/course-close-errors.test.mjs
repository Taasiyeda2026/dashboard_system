import test from 'node:test';
import assert from 'node:assert/strict';
import { translateApiErrorForUser } from '../frontend/src/screens/shared/ui-hebrew.js';

test('activity closure errors retain their business reason through Supabase wrappers', () => {
  assert.match(translateApiErrorForUser('42501 | use_activity_restore | details'), /לשחזר/);
  assert.match(translateApiErrorForUser('403 | forbidden_save_activity'), /הרשאה/);
  assert.match(translateApiErrorForUser('P0001 | activity_unavailable'), /לרענן/);
});
