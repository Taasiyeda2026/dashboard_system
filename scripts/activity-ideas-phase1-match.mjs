#!/usr/bin/env node
/**
 * Phase-1 assignment helper for the idea approval module (school_2027).
 *
 *   node scripts/activity-ideas-phase1-match.mjs --rows phase1.xlsx --activities activities.csv [--sql out.sql] [--pin "<sheet line>=<row_id>;..."]
 *
 * --rows        the 30-row file (xlsx / csv / json array). Every row is one independent activity;
 *               identical rows are never merged or dropped.
 * --activities  read-only export of the school_2027 activities (csv/xlsx) with columns
 *               row_id, school, authority, activity_name, grade, class_group, instructor_name, funding.
 * Matching is strict: a row is assigned only when the number of identical rows equals the number of
 * activities with the same identity. Anything else is listed as a mismatch for review. Nothing is guessed.
 * --pin        owner-confirmed assignment for a row whose only difference is funding. The funding on the
 *               activity is never changed; every other identity field must still match.
 * The optional SQL calls activity_workflow.apply_idea_settings and must be reviewed and run by the owner.
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as XLSX from 'xlsx';

const ALIASES = {
  school: ['בית ספר', 'בית הספר', 'school'],
  authority: ['רשות', 'authority'],
  course: ['קורס', 'שם קורס', 'שם פעילות', 'activity_name', 'תוכנית'],
  grade: ['כיתה', 'שכבה', 'grade'],
  instructor: ['מדריך', 'שם מדריך', 'instructor_name'],
  funding: ['מימון', 'גורם מממן', 'funding'],
  due: ['תאריך אחרון', 'מועד הגשה', 'due_date'],
  topic: ['נושא מחייב', 'required_topic']
};
export const PHASE1_EXPECTED = Object.freeze({ 'ביומימיקרי': 22, 'ביומימיקרי לחטיבה': 2, 'בינה מלאכותית': 6 });

export const norm = (value) => String(value ?? '').toLowerCase().replace(/[\s"'`״׳\-–.,]+/g, '');

export function readTable(file) {
  const book = XLSX.read(fs.readFileSync(file), { type: 'buffer', cellDates: true, raw: false });
  return XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { defval: '', raw: false });
}

function pick(row, key) {
  const names = ALIASES[key].map((name) => norm(name));
  for (const [header, value] of Object.entries(row)) if (names.includes(norm(header)) && String(value).trim()) return String(value).trim();
  return '';
}

export function parseRows(table) {
  return table.map((row, index) => ({ line: index + 2, ...Object.fromEntries(Object.keys(ALIASES).map((key) => [key, pick(row, key)])) }));
}

// Rows outside the three phase-1 courses (e.g. other programs present in the same sheet) are set aside, never matched.
export function splitPhase1Rows(rows, expected = PHASE1_EXPECTED) {
  const names = new Set(Object.keys(expected).map(norm));
  return { inScope: rows.filter((row) => names.has(norm(row.course))), outOfScope: rows.filter((row) => !names.has(norm(row.course))) };
}

const gradeValues = (activity) => [activity.grade, activity.class_group, `${activity.grade || ''}${activity.class_group || ''}`].map(norm).filter(Boolean);

function identityMatches(row, activity, { ignoreFunding = false } = {}) {
  if (row.school && norm(row.school) !== norm(activity.school)) return false;
  if (row.course && norm(row.course) !== norm(activity.activity_name)) return false;
  if (row.authority && norm(row.authority) !== norm(activity.authority)) return false;
  if (row.instructor && norm(row.instructor) !== norm(activity.instructor_name)) return false;
  if (!ignoreFunding && row.funding && !norm(activity.funding).includes(norm(row.funding))) return false;
  if (row.grade && !gradeValues(activity).includes(norm(row.grade))) return false;
  return true;
}

const identityKey = (row) => ['school', 'course', 'authority', 'instructor', 'funding', 'grade'].map((key) => norm(row[key])).join('|');

export function matchRows(rows, activities, { expected = PHASE1_EXPECTED, pins = {} } = {}) {
  const groups = new Map();
  const matched = [];
  const mismatches = [];
  const used = new Set();
  const pinned = new Set();
  for (const row of rows) {
    const target = pins[row.line];
    if (!target) continue;
    const activity = activities.find((item) => item.row_id === target);
    if (!activity || used.has(target) || !identityMatches(row, activity, { ignoreFunding: true })) {
      mismatches.push({ line: row.line, row, reason: `השיוך הידני ל-${target} אינו תקף` });
    } else {
      used.add(target);
      matched.push({ row, activity });
    }
    pinned.add(row.line);
  }
  rows.filter((row) => !pinned.has(row.line)).forEach((row) => groups.set(identityKey(row), [...(groups.get(identityKey(row)) || []), row]));
  for (const group of groups.values()) {
    const candidates = activities.filter((activity) => !used.has(activity.row_id) && identityMatches(group[0], activity));
    if (candidates.length !== group.length) {
      for (const row of group) {
        mismatches.push({ line: row.line, row, reason: candidates.length === 0 ? 'לא נמצאה פעילות' : `נמצאו ${candidates.length} פעילויות עבור ${group.length} שורות` });
      }
      continue;
    }
    // Same identity and equal counts: every candidate receives the same settings, so order is irrelevant.
    candidates.forEach((activity) => used.add(activity.row_id));
    group.forEach((row, index) => matched.push({ row, activity: candidates[index] }));
  }
  const byCourse = {};
  matched.forEach(({ row }) => { byCourse[row.course || '(ללא קורס)'] = (byCourse[row.course || '(ללא קורס)'] || 0) + 1; });
  const countsOk = Object.entries(expected).every(([course, count]) => byCourse[course] === count)
    && Object.keys(byCourse).every((course) => course in expected) && rows.length === Object.values(expected).reduce((a, b) => a + b, 0);
  return { matched, mismatches, byCourse, countsOk, total: rows.length };
}

// Read-only check after the assignment: who reviews each obligated activity (the activity manager, or the fallback when the
// manager is also staffed on it), and how many activities carry an obligation in total.
export const VERIFY_SQL = `select a.row_id, a.school, a.activity_name, a.activity_manager, a.funding,
  public.activity_idea_approver_names(a.id) as approver, s.template_key
from public.activity_idea_settings s join public.activities a on a.id = s.activity_id
where s.is_required order by a.school, a.activity_name, a.row_id;
`;

export function buildSql(matched) {
  const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
  const groups = new Map();
  for (const { row, activity } of matched) {
    // Only the obligation is set; the approver is the activity manager and the due date is set later in the UI.
    const changes = { is_required: true, ...(row.due ? { due_date: row.due } : {}), ...(row.topic ? { required_topic: row.topic } : {}) };
    const key = JSON.stringify(changes);
    groups.set(key, [...(groups.get(key) || []), activity.row_id]);
  }
  const statements = [...groups].map(([changes, ids]) =>
    `select activity_workflow.apply_idea_settings(array[${ids.map(quote).join(', ')}], ${quote(changes)}::jsonb);`);
  return `-- Review before running as the database owner. The assignment runs in one transaction.\nbegin;\n${statements.join('\n')}\ncommit;\n\n${VERIFY_SQL}`;
}

export function formatReport(result) {
  const lines = [`שורות בקובץ: ${result.total} · משויכות: ${result.matched.length} · אי־התאמות: ${result.mismatches.length}`];
  lines.push(...Object.entries(result.byCourse).map(([course, count]) => `  ${course}: ${count}`));
  lines.push(result.countsOk ? 'הספירה תואמת לשלב הראשון (22 / 2 / 6 = 30)' : 'הספירה אינה תואמת לשלב הראשון — אין להפעיל לפני בדיקה');
  result.mismatches.forEach(({ line, row, reason }) => lines.push(`  שורה ${line}: ${reason} — ${[row.school, row.course, row.grade, row.instructor].filter(Boolean).join(' / ')}`));
  return lines.join('\n');
}

function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((acc, arg, i, all) => (arg.startsWith('--') ? [...acc, [arg.slice(2), all[i + 1]]] : acc), []));
  if (!args.rows || !args.activities) { console.error('usage: --rows <file> --activities <file> [--sql out.sql] [--pin "line=row_id;..."]'); process.exit(2); }
  const { inScope, outOfScope } = splitPhase1Rows(parseRows(readTable(args.rows)));
  if (outOfScope.length) console.log(`הוצאו מהטווח (קורס שאינו בשלב הראשון): ${outOfScope.length} שורות — ${[...new Set(outOfScope.map((row) => row.course))].join(', ')}`);
  const pins = Object.fromEntries(String(args.pin || '').split(';').filter(Boolean).map((pair) => pair.split('=')));
  const result = matchRows(inScope, readTable(args.activities), { pins });
  console.log(formatReport(result));
  if (args.sql) {
    if (result.mismatches.length || !result.countsOk) { console.error('SQL not written: resolve the mismatches first.'); process.exit(1); }
    fs.writeFileSync(args.sql, buildSql(result.matched));
    console.log(`SQL written to ${args.sql}`);
  }
  process.exit(result.mismatches.length ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
