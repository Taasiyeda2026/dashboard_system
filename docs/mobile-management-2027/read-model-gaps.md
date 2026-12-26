# Isolated read-model gaps — no database change applied

These are findings for a separate server-contract review. The mobile implementation uses the existing authenticated interfaces and preserves production policies. No SQL migration or production permission change is included.

## Missing attendance reports

Previously the payroll RPC omitted bundle membership, so a successful read could not establish which planned meetings were unreported.

The proposed migration `20261226050000_attendance_linked_meetings_projection.sql` extends the existing RPC with a minimal projection of exact activity row ID, numeric ID, meeting number and date, plus a row-ID array for batched filtering. Existing payroll fields and role checks remain unchanged. It neither updates stored reports nor converts attendance to execution approval.

The management reader expands memberships without guessing by school/program/date. It deduplicates repeated source links and counts each exact activity/meeting/date once, even if several instructors report it. Historical reports outside the current timetable remain visible; a moved past slot or ambiguous date-only legacy report is not silently labelled missing. Cancellation and missing-report logic share the same schedule slots. Missing-report counts and filtering become available only to admin/operation_manager with the attendance capability and successful full-scope attendance/cancellation reads; other roles continue to show partial visible evidence. No manager/instructor access expansion is proposed.

Deployment gate: apply the migration only with owner approval; verify the previous RPC fields, grants and scope, both members of the Eldar report, all linked production memberships, cancellation handling, incomplete reads and the browser workflow. If deployment is not complete or reads fail, keep missing-report counts unknown.

## Restricted cancellations/history/coordination

Production cancellation and instructor-history reads permit admin/operation_manager. Coordination context has an admin capability boundary. The frontend does not bypass those restrictions for activities_manager: it displays unavailable, not zero. For a fully useful manager snapshot, owners must decide whether a limited status/date projection for the manager's exact activity rows is authorized. Any server function/view must retain the existing scoped access mechanism and avoid broadening direct table policies. No proposed signature here grants new access.

## Tasks and notifications

`manager_ongoing_tasks.activity_label` is a label, not a proven activity row key. Weekly program updates use activity/program number, not exact group identity. Existing notification targets represent employee/month or personal/proposal report workflows. These cannot reliably be attached to an activity just because names/programs match. Existing screen navigation remains available; per-activity task/notification aggregation stays unimplemented until an exact authoritative relationship exists.

## Local acceptance environment

GoTrue/PostgREST/Postgres worked with real synthetic accounts, but the minimal existing fixture does not reproduce the entire live database. Payroll/history/coordination/automation dependencies and edit-request approvals were not fully installed. This is a technical validation limit, not evidence of a production failure. Complete the remaining workflows against an isolated complete fixture or authorized non-production environment; never test writes on production to close this gap.
