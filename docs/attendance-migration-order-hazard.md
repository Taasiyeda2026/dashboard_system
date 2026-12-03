# Attendance migration ordering hazard (documented, not yet fixed)

## Finding
`supabase/migrations/20261204000000_fix_activities_manager_attendance_review.sql` is the repository copy of the production migration `20261203092420 fix_activities_manager_attendance_review`. Its filename timestamp is later than the migrations that production applied after it:

- `20261203213610_attendance_v2_canonical_nov_plus.sql`
- `20261203230031_attendance_same_institution_work_sequence.sql`

Production history is the source of truth, so in production the later migrations win. On a clean replay from the repository the file sorts last and re-creates, among others, `av2_review_daily_travel` and `av2_list_daily_travel_for_review` from their older bodies. That would overwrite the canonical and same-institution logic of those two functions. Production is not affected.

## Not changed in this release
The file is not renamed here, to keep the same-institution release focused. `tests/attendance-same-institution-work-sequence.test.mjs` (case 15) allows exactly this file for exactly those two functions and fails if any other later migration redefines a function owned by the same-institution migration.

## Proposed follow-up (separate PR)
1. Rename the file to `20261203092420_fix_activities_manager_attendance_review.sql` so the repository order matches production history.
2. Remove the exception from case 15 of the test above.
3. Verify the other functions in that file against production before the rename, because on a clean replay they are also ordered after the canonical migration today.
