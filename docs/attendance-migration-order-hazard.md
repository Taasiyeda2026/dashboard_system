# Attendance migration ordering hazard

## Finding
Production applied `20261203092420 fix_activities_manager_attendance_review` before:

- `20261203213610_attendance_v2_canonical_nov_plus.sql`
- `20261203230031_attendance_same_institution_work_sequence.sql`

The repository copy is now `supabase/migrations/20261203092420_fix_activities_manager_attendance_review.sql`, matching that production version. A clean replay therefore applies the later canonical and same-institution definitions after this file, instead of letting an older body overwrite them.

## Preserved functions
`tests/attendance-same-institution-work-sequence.test.mjs` (case 15) fails if a later migration redefines a function owned by the same-institution migration. The previous filename exception is no longer required.
