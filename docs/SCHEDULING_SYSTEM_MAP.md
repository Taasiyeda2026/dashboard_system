# Scheduling System Map

## Corrected request review (2026-12-21)

Approval and preview use the same evaluation. Only the commit takes request,
planning, funding, agreement and attendance month locks. It reads the activity
again, verifies the correction snapshot and recomputes the decision.

Numbered review collects affected dates and checks evidence before filtering
the effective intervals. Identical date and time intervals cancel in pairs
when a course is renumbered. Changes to instructor, location, eligibility or
status require full validation. For date and clock edits the manual checker
receives only changed effective meetings. It loads all same-day neighbours
for those days once per instructor. No results are shared across requests.
Unchanged history and unrelated future warnings do not gate an edit. Closed
months, reported slots and individual billing reservations are protected.
Full funding protects the scope while permitting date-only moves.

Meeting identity uses activity row_id plus # plus the physical date_N slot.
The attendance reader keeps existing display numbering for legacy single
dates after cancellations, alongside slot and meeting_id. A new pair requires
two explicit clocks. Legacy duplicate days outside the change are left alone.

The numbered review migration retains single-date clocks. For reviewed pairs,
meeting_time_overrides[day].by_slot holds both intervals keyed by physical
date_N position. Slot numbers include gaps and cancellations. Only explicit
non-overlapping times in order can form a pair. Existing attendance, approved
completion, assignment history, cancellations and issued or reserved account
lines protect affected slots. New double dates require an agreement item linked
to the activity and signed or ordered in Gefen. Sent status alone is insufficient.
The count of dated slots must match sessions. The billable
count and duration exclude recorded billing cancellations. A replacement for
a cancelled meeting can therefore keep the existing funded scope.
A missing agreement link blocks a double even if the catalogue lists enough
meetings. Existing travel, availability and scheduling warnings still apply.
Deploy the database migration and the new readers together.

## Manual-only operational workboard (2026-11-26)

The workboard uses saved activity assignments and drafts for status and the
instructor report. An authorized operator opens the existing independent manual
editor or the validated legacy manual picker. Existing previews, warnings,
permissions, activity revision fences, approvals, replacement, cancellation,
substitutions and meeting history still apply.

The cutover migration pauses the scheduling supervisor, retires open optimization
jobs, closes old planning write APIs and keeps saved planning records for history.
The gateway retains authorized explicit manual actions and operational reads.
The historical automatic engine described below remains available for offline
tests. The production workflow no longer starts it.


## Manual operator decisions / fixed agent anchors (staged 2026-10-21)

See [SCHEDULING_MANUAL_CONTROL_CONTRACT.md](SCHEDULING_MANUAL_CONTROL_CONTRACT.md)
for the accepted policy and deployment status. In the new manual editor, active
admin/operation_manager may acknowledge ALL scheduling business limitations in a
warning popup and save with a recorded reason, without agent compute or a second
approver. This includes overlap, availability, profile/language/gender, personal
blocks, holidays/weekend, distance and travel feasibility. These remain strict in
automatic recommendations and existing legacy paths. Canonical identity,
permissions, activity version, valid dates/times and historical integrity remain.

The staged paired API revalidates preview/hash under source/instructor/activity
locks, records a private scoped receipt and audits the save. The calendar/tour/
manual-approval guards recognize only this exact server-created scope. Draft
dates/times stay tentative; a final update writes the schedule atomically.
Locked revalidation preserves acknowledged decisions and reports changed warnings.
The agent refuses changed confirmed anchors and skips route requests for those
anchors themselves; only unassigned proposals are newly validated.

Live SQL contradicts older §7 distance/buffer descriptions: transition caps apply
to every nonnegative gap, and the buffer is 10min up to 10km / 15min otherwise.
This is reported rule drift. No 120-minute shortcut or silent automatic rule
change is introduced here. The manual path reads the cache and exposes limitations
as warnings. No production deployment or worker reactivation is implied by this
staged source; consult the PR/release verification.

## Persistent operational workboard / manual assignment (2026-10-20)

The instructor completion table stays visible while the saved plan is stale,
loading, missing, or refreshing. A currency notice identifies unrefreshed plan
proposals; operational assignments and activity drafts take precedence over stored
planning rows, including removal of obsolete live/draft rows. An empty instructor
table retains its columns and an explicit empty state. This is presentation only:
stale plan choices remain blocked and no calculation is triggered by rendering.

Admin and operation_manager with scheduling permission have a per-activity manual
entry independent of agent recommendations and deferred planning-row details.
Their operational list includes current-year active courses, workshops and tours;
automatic planning and recommendation scope remains **courses only**. Other roles
retain the course-only list. Manual selection still uses the existing versioned
scheduling_dashboard_assignment gateway and domain RPC validations/approval flow.
Existing drafts keep explicit confirm/cancel; assigned activities use audited
replacement and retain historical meetings. A late agent response cannot replace
a newer manual selection or its activity revision. No production assignments,
permissions, schema or planning runs are changed by this UI update.

## Durable server wakeup (PR staging, not activated)

See `docs/SCHEDULING_AGENT_DURABLE_WAKEUP.md` for the infrastructure protocol,
activation gates, GitHub App setup and isolated acceptance evidence. The current
shared engine token is `planning-v38-20261015-transition-30-45`; the older v37 and
browser-orchestration descriptions below are historical and are not cutover proof.
This change does not alter planner/eligibility/scoring logic. The existing queue
gains durable wake reservations, bounded retries, atomic attempt ownership and an
atomic result/completion receipt. Supabase Cron and immediate pg_net notifications
invoke the authenticated wake service; GitHub App Actions write dispatches the
existing main-branch workflow, which continues using GitHub OIDC for DB access.
Migration defaults disable autonomous operation and register the supervisor inactive.
Merging or deploying is not authorization to calculate or confirm assignments.

## Dashboard / agent selection controls (PR staging, 2026-10-15)

The live v38 planner computes recommendations on the server. The UI must load
`get_scheduling_dashboard_candidates` through `course-scheduling-agent-selection.js`,
not re-enable the browser `calculateCourseSchedule` path. Replacement can select
stored agent options or a manual instructor; all mutations delegate through the
allowlisted `scheduling_dashboard_assignment` RPC to the EXISTING domain RPCs.
Activity timestamps and optional source/workspace revisions fence stale submissions.
Manual choices are explicitly unvalidated until server save; manager approval,
language, gender, availability, conflict, training/block and travel checks remain.
Explicit refresh clears stale local recommendations, while load failures do not
retry on every rerender. Both functions and the new frontend must deploy together;
this branch does not depend on or deploy infrastructure PR #2372.
See `docs/SCHEDULING_DASHBOARD_AGENT_CONTROLS.md` for production evidence and tests.

## Private scheduling agent gateway (staged 2026-10-14)

See `docs/SCHEDULING_AGENT_GATEWAY.md` for actual rollout status, Google access,
approval isolation, and validation. The base owner-bound approval schema is installed
with writes disabled; the follow-up human-channel check, MCP/Google integration and
approval page are staged. The gateway wraps existing lock/confirmation RPCs and changes
no scheduling rules. Spreadsheet diffs are review-only. Google cell writing and live
end-to-end acceptance remain prerequisites, not implemented production capabilities.

Living map of the **course scheduling / national planning** system as implemented on `main`.

Related docs (do not treat as overrides of this map):

- `docs/course-scheduling-smart-logic.md` — scoring / block-first / quality bands (business rules that the code aims to implement)
- `docs/specifications/course-scheduling-2027.md` — product specification (may lag code)

If this map and the code disagree, **the code wins**. Update this file after any material scheduling change.

**Engine version verified 2026-10-15:** `ENGINE_VERSION = planning-v38-20261015-transition-30-45` in `frontend/src/screens/scheduling-core/constraints.js` (exported as `PLANNING_ENGINE_VERSION` from `course-scheduling-planning.js`). Live national path is `buildPlan` in `scheduling-core/planner.js` (regional scarcity staging under the current v38 save token).

---

## 1. Screens and tabs

Route: `course-scheduling` (Instructors workspace).

Workspace tabs (`frontend/src/screens/shared/instructors-workspace-nav.js`):

| Tab id | Label | Route / behavior |
|--------|-------|------------------|
| `list` | רשימת מדריכים | `instructors` |
| `scheduling` | שיבוצים | `course-scheduling` (main workboard) |
| `work-schedule` | סידור עבודה | `operations-management` |
| `payroll-control` | בקרת נוכחות | `operations-management` |
| `maintenance` | תחזוקה | `course-scheduling` with `courseSchedulingTab === 'maintenance'` |

Inside `course-scheduling.js`:

- Effective internal tabs via `activeTab(state)`: **`courses`** (default workboard) and **`maintenance`**.
- Legacy values `planning` / `calendar` are forced back to `courses` on render.
- `planningTabHtml` is still imported but **not rendered** on the current path; `calendarTabHtml` helpers exist for legacy calendar UI and are likewise unused by current `render`.
- Capability registry may still list `instructors.planning` — UI remaps it to the workboard. **Needs verification** if any deep-link still expects a separate planning pane.
- UI is a **simple compact workboard** (`data-cs-ui="simple-workboard-20260924-v1"`): list of activities + detail drawer, not a separate planning-only screen.
- Focus mode: arriving from Activities with a selected id shows only that activity (`is-activity-focus`); “הצג את כל הפעילויות” clears focus.
- Stored rows with `needs_recalc=true` are restored as stale context only: the old instructor/date remain visibly marked as old, all proposal/lock/confirm actions are blocked, and the status bar offers an explicit incremental “עדכן” action. Merely entering the screen never starts that run; point-mutation events may still request the existing scoped auto-refresh.
- Inner period controls (not screen tabs): `first` | `second` | `year` via `periodOptions()` / `data-period-key`.
- **Automatic planning scope: course targets only**, including `program`/Hebrew course aliases. Tours/workshops are excluded from national and point planning and planning Excel; admin/operation_manager can see and assign them manually in the operational workboard (2026-10-20). The activity-type selector remains removed. Even a mislabeled course 13990/"התנסות בתעשייה" is excluded from automatic planning. Actual/draft tours remain full-day instructor calendar blockers.

Permissions:

- Workboard / planning: `view_operations_scheduling`
- Maintenance tab: `manage_instructor_maintenance`

---

## 2. Central frontend files

| File | Role |
|------|------|
| `course-scheduling.js` | Screen shell, workboard, detail, draft/confirm UI, planning run orchestration, shared-workspace load/save |
| `course-scheduling-planning.js` | National planner (`buildDynamicCoursePlan`), row kinds, fingerprints, repair/rescue/recruitment packing, overview HTML helpers |
| `course-scheduling-preflight.js` | Authoritative preflight decision, short lease heartbeat, ownership loss and actual wait text |
| `course-scheduling-planning-store.js` | Supabase RPCs for workspace/rows/locks/checkpoints; `sharedPlanningAffectedCourseIds`; fingerprint upgrade |
| `course-scheduling-engine.js` | Multi-course block-first planner; mirrors accepted proposals as in-memory drafts |
| `course-scheduling-engine-core.js` | Per-course evaluation, prepared run context, sector calendar filter, urgency ordering for engine path |
| `course-scheduling-score.js` | `SCORE_WEIGHTS`, day placement / travel / workload / preservation / gaps scoring |
| `course-scheduling-travel.js` | `scheduling_travel_cache` client, route matrix, candidate travel context |
| `course-scheduling-date-adjustments.js` | Stage-2 meeting shifts; Saturday block; sector calendar |
| `course-scheduling-meetings.js` | Meeting load / completed meetings / cancellations |
| `course-scheduling-calendar.js` | Week calendar helpers (legacy/auxiliary) |
| `course-scheduling-periods.js` | Period keys (`year` / `first` / `second`) and date bounds |
| `course-scheduling-distance-build.js` | Distance maintenance loop for travel cache |
| `course-scheduling-planning-export.js` | Excel export; Hebrew labels for row kinds |
| `course-scheduling-reason-labels.js` | Human labels for failure/reason codes |
| `instructor-matching-engine.js` | Hard eligibility: language, gender, availability, exceptions, Friday, distance, transition buffer |
| `instructor-scheduling-data.js` | Loads profiles / rules / exceptions |
| `shared/course-scheduling-manual-picker-access.js` | What manual assign may / may not override |
| `shared/course-scheduling-manager-approval.js` | Manager approval UI + RPCs for distance exceptions |
| `shared/school-calendar-logic.js` | `normalizeCalendarSector`, sector filtering |
| `shared/activity-scheduling-eligibility.js` | Which activity types are schedulable |

---

## 3. Activity lifecycle

```
פעילות (school_2027, open)
  → תכנון ארצי / נקודתי (planning rows in shared workspace)
  → הצעה (proposal / fixed-proposal)
  → בחירה / נעילה בתכנון (planning-locked)
  → טיוטה על הפעילות (draft_emp_id / draft_proposed_meetings)
  → אישור / חריגה (confirm planning draft OR assign RPCs; manager approval when required)
  → שיבוץ סופי (emp_id + official dates)
```

Important separation:

- **Planning rows** live in `scheduling_planning_*` and do **not** mutate `activities` until an explicit confirm/assign action.
- 2026-10-12 scope migration removes unapproved unlocked tour *proposal* rows from the national planning workspace; activity records and assigned courses are untouched. It bumps the workspace revision without invalidating the already-validated course rows. The trusted SQL v37 engine token is unchanged: narrowing the eligible workspace cohort is not a change to instructor hard constraints.
- **Drafts** on `activities` (`draft_emp_id`, `draft_proposed_meetings`) block the instructor calendar but are not final assignment.
- **Approved** (`emp_id`) is a hard anchor for planning context.

---

## 4. Planning row kinds and statuses

Set mainly in `course-scheduling-planning.js` / export labels in `course-scheduling-planning-export.js`.

| Kind | Meaning in code |
|------|-----------------|
| `live` | Activity already has `emp_id` (approved). Taken as-is; not rewritten by planner options. |
| `draft` | Overview of existing activity draft (`draft_emp_id` without `emp_id`) via `liveRow`. |
| `proposal` | Flexible activity: planner proposes instructor + schedule. |
| `fixed-proposal` | Official dates exist; planner proposes instructor for the fixed schedule (does not invent a new calendar). |
| `planning-locked` | User-selected option stored in `locked_option`; other activities replan around it (`applyPlanningLockToRow` / `lockedPlanningRow`). |
| `recruitment` | Exhaustive search found no eligible existing staff; recruitment packing may attach a synthetic profile. |
| `missing` | Needs treatment / incomplete / no feasible option (and not classified as recruitment). |
| `fixed` | Official schedule exists / activity already started — **dates must not auto-move**; often “מועד קיים — לא מזיזים”. |

Workboard also overlays UI buckets (`assigned` / `draft` / warning) from live activity fields + planning row.

---

## 5. Hard constraints vs scoring / preferences

### Hard (eligibility / failures) — mostly `instructor-matching-engine.js` + DB guards

- Instructor `active`
- Instruction language match (profile languages required)
- Gender when activity requires `male`/`female` (`any` = no gender filter, profile gender still required)
- **Blocked authorities** (`instructor_scheduling_profiles.blocked_authorities`): normalized authority **names**; if `activity.authority` is in the list → hard fail `blocked_authority` / DB `scheduling_authority_blocked` (non-overridable; checked before travel/scoring). Empty list = no effect. Existing approved assignments are **not** auto-cancelled when a name is added.
- **Blocked courses** (`course_restriction_mode='block_selected'`, `course_ids`): IDs selected from the official course catalog or current-year activity program numbers; match the target `activity_no`, not `row_id`. Blocks in instructor matcher (`blocked_course`), planning candidate gates and server save validator; manual/direct assignment returns `scheduling_course_blocked`. Empty list or `mode='all'` has no effect. Approved/live assignments remain unchanged. Profile changes invalidate related proposals.
- Weekly availability rules + date exceptions
- Friday when not `friday_allowed`
- Saturday blocked unless `calendar_sector === 'arab'`
- School-calendar blocking days (sector-filtered)
- Overlap with other approved/draft meetings
- **Tours / "התנסות בתעשייה": approved/draft tours remain operational 09:00–14:00 full-day instructor blockers; tours are not newly planned.** Activity 13990 is one 5-hour scheduling meeting regardless of pricing `hours_count`; pricing data is not changed. No other activity may share that instructor date.
- Transition time + buffer between adjacent meetings
- Home→school route: missing/unverified route is **not selectable**; distance > `MAX_HOME_DISTANCE_KM` (40) fails hard
- Manual picker: many of the above are non-overridable (`MANUAL_NON_OVERRIDABLE_REASON` in manual-picker-access), including blocked authority

### Soft (scoring after eligibility) — `course-scheduling-score.js`

```js
SCORE_WEIGHTS = {
  continuityEfficiency: 35,
  travelDistance: 25,
  actualWorkload: 20,
  originalSchedulePreservation: 15,
  gapsAndNewDays: 5
}
```

Quality bands (`schedulingQualityBand`): ≥60 recommended, 40–59 warning, &lt;40 technical. Low score ≠ recruitment; recruitment only when **no eligible** instructor.

Planning also uses `PLANNING_OPTIMIZATION_WEIGHTS` (continuity / capacity / travel / geography / stability) for plan-level objective — separate from per-candidate 100-point score.

---

## 6. Instructor availability

| Concern | Where |
|---------|--------|
| Weekday hours | `instructor_availability_rules` (loaded via `instructor-scheduling-data.js`); weekday map in `evaluateInstructor` |
| Exceptions | `instructor_availability_exceptions`; override weekday rule for that date |
| Friday | **Client matching:** weekday `5` is gated by the weekly availability rule (`available`), not by reading `profile.friday_allowed` inside `evaluateInstructor` (the field exists on `DEFAULT_SCHEDULING_PROFILE` / data load). **Server:** still enforces `friday_allowed` → `scheduling_friday_not_allowed`. Treat client/server Friday semantics as a known split — do not “fix” one side without checking the other. |
| Saturday | Blocked by default; allowed when `normalizeCalendarSector(activity.calendar_sector) === 'arab'` |
| Language | `instruction_languages` vs activity language |
| Gender | `required_instructor_gender` vs profile |
| Blocked authorities | `blocked_authorities text[]` on `instructor_scheduling_profiles` (normalized names). Hard personal constraint for **new** eligibility/assignment; not a soft score. Profile change uses existing instructor invalidation (`mark_scheduling_planning_needs_recalc_for_instructor`) — no full national rebuild. |
| Distance | Cached home→school km; auto hard cap 40 km (`MAX_HOME_DISTANCE_KM`); see manager-approval rules below |
| School calendar sector | `filterSchoolCalendarRowsBySector`: if sector normalizes to empty, **no filter** (all calendar rows returned) — callers must pass activity sector |

Stage-2 date adjustment (`course-scheduling-date-adjustments.js`): when weekly availability fits but a point exception blocks a meeting, propose shifting that meeting (and following) to the next feasible weekly slot, skipping Shabbat/holidays/exceptions. Cap: `MAX_RECOVERABLE_EXCEPTION_MEETINGS = 2` — **3 or more instructor-exception meetings hard-reject that instructor as the permanent instructor for the course**. One or two may be recovered through a one-off substitute or a legal appended meeting. Proposal does not write official activity dates until confirm.

---

## 7. Travel logic

### Travel integrity bundle (staged 2026-11-10, not deployed)

See `ATTENDANCE_TRAVEL_INTEGRITY_BUNDLE.md`. The shared cache validator now
rejects a `google_verified_zero` between different places, matching the deployed
SQL reader; same-place normalization and verified shared campuses retain their
existing meaning. Maintenance reloads both coverage and queue after a manual
calculation and does not present a still-pending pair as repaired. This starts no
automatic Google calculation and changes no distance caps, buffers or scoring.
Attendance save/review/deletion changes are staged together in the single bundle
migration, with no historical backfill and no production execution.

| Concept | Implementation |
|---------|----------------|
| Route cache | Table `scheduling_travel_cache`; client `createRouteClient` / `loadSchedulingTravelCacheRows` in `course-scheduling-travel.js` |
| Transition minutes | Driving duration between consecutive meetings of same instructor |
| Buffer | `transitionBufferMinutes(km)`: **5** min if ≤5 km, else **15** min (`NEARBY_*` / `TRANSITION_BUFFER_MINUTES`); must match DB `scheduling_transition_buffer_minutes` |
| Consecutive / adjacency | `adjacentActivities` + gap check in `evaluateInstructor`; score placement in `analyzeDayPlacement` |
| Unknown route | Hard: unverified home/transition → not eligible for draft/final (workboard comments + failure codes) |
| Hard block vs approval | Auto path: home &gt; 40 km fails eligibility. Manual draft: `scheduling_manual_draft_requires_manager_approval` — pure home-distance exception under 60 km may proceed without admin; **≥60 km** or any non-distance manual exception reason requires manager approval. Missing addresses / null cached km also require approval. |
| Inter-school km cap | Consecutive school-to-school transitions hard-capped at **20 km** only when the between-activity gap is **≤120 minutes** (`MAX_TRANSITION_DISTANCE_KM` / `scheduling_transition_distance_exceeded`). A gap above 120 minutes is a separate trip: route verification and travel+buffer still apply, but the 20 km consecutive-transition cap does not. Restored in `20260930210000_scheduling_transition_buffer_5_15_and_20km_cap.sql` after a temporary removal. |

Distance maintenance UI lives under the **maintenance** tab (`course-scheduling-distance-build.js`).

### Base-route updates (2026-12-28)

The user-facing base-route update calls `scheduling-route` in `build_cache` mode.
It reuses usable cached routes for the same directed entity pair or exact address
key, while preserving quarantined routes and every previously usable selection.
When a usable route exists only under an entity-specific key, processing that
pair copies it to the canonical address key used by scheduling, attendance and
payroll. Replacement preserves approved-key rows and other still-usable routes.
A stored route is not reused when both endpoints have current approved
coordinates, the route was not calculated from those coordinates, the approved
points are under 2 km apart, and the stored distance exceeds that straight-line
distance by more than 10 km. The update then recalculates only that route from
the approved coordinates.

For a missing route, the update reads `scheduling_route_approved_points` without
modifying approvals. It can restore a previously reviewed October 2026 GPS route
from resolved `scheduling_route_missing_queue` evidence when the directed entities
and current canonical addresses match and the evidence is newer than both
approvals. Otherwise it requests a Google route using approved coordinates where
available and removes repeated comma-separated parts from address queries.
If Google returns an unusable zero, schools without approved points may use
high-accuracy Ministry of Education coordinates from data.gov.il, matched by
`schools.semel_mosad`. These are temporary calculation inputs and are not saved
as approved points. `scheduling_route_location_hints` remain planning-only.
If the result is still an unusable zero, the pair is reported as
`unverified_zero_route` and is not written.
The maintenance screen lists each failed route by its origin and destination
names together with the Hebrew failure reason. Verified shared-campus zero routes
retain their existing behavior. Regression coverage:
`tests/scheduling-base-route-approved-update.test.mjs`.

---

## 8. How planning scenarios / candidates are created

### National planner — `buildPlan` (`scheduling-core/planner.js`, current)

`buildDynamicCoursePlan` delegates to the v37 constraint-block planner. Material national behavior:

1. Compile constraints; keep protected/`live` and planning-locked anchors; build one **nationwide** occupancy.
2. Build operational blocks, then stage them **צפון → דרום → מרכז/גבולות** (`orderedRegionalBlocks`). Mixed-district blocks defer to the shared stage.
3. Per stage only: generate route-aware baseline candidate pools, then sort that stage by urgency then instructor scarcity before accepting blocks. Do not precompute every national pool up front.
4. New proposals consider **active** instructors only; inactive profiles remain in context for historic/protected validation. Verified home→school km is a proximity sort, not a hard regional partition.
5. One global final `validatePlanWithRoutes` / `validatePlan`; optional soft optimization and recruitment packing after the regional greedy base.
6. Soft optimization lexicographic objective (`quality.js` / `compareOperationalQuality`):
   `covered ↑ → meetingHours ↑ → schoolActiveDays ↓ → instructorWorkDays ↓ → sameSchoolSequences ↑ → sameAuthoritySequences ↑ → nearbySequences ↑ → splitDays ↓ → waitingMinutes ↓ → unknownRouteLegs ↓ → totalTravelMinutes ↓ → totalTravelKm ↓ → operationalScoreSum ↑`.
   `schoolActiveDays` counts distinct `schoolId|date` pairs and is **not** the same as `sameSchoolSequences` (adjacent same-school continuity). Waiting/continuity gains must not open an extra school activity day or instructor workday when coverage and hours are equal.
7. Soft-opt modes:
   - National / full repair (`targetCourseIds == null` or national resume): bounded neighborhood — augmenting coverage, then `operational-quality`, then opened-window recovery.
   - Scoped point recalculation (`targetCourseIds` set + `allowGlobalRepair:false` + soft-opt not skipped): `scoped-flexible-coverage` — augmenting chains among flexible `proposal` / `fixed-proposal` rows only; approved (`live`) and `planningLocked` rows stay immovable barriers; national quality stage is skipped. Every accepted move is recorded in `optimization.decisions` with `courseId`, `from`/`to`, `reason`, `targetCourseId`, and `role` (`target` | `displaced-blocker`).
8. Final options alignment: for each proposal row, alternatives are legality-filtered against final occupancy and **every displayed option is re-scored** against that occupancy; the chosen assignment is always present at index 0 with a fresh score.
9. Acceptance evidence: `docs/scheduling-regional-stages-20261010/ACCEPTANCE.md`, Stage C report `docs/scheduling-v37-quality-priority-20261012/REPORT.md`.

### Legacy narrative — older `buildDynamicCoursePlan` stages (may lag code)

1. Build target courses for district/period (`planningWorkspaceCourses`).
2. Context activities = approved assignments only for blocking calendar (existing drafts intentionally **not** treated as hard blockers so planner may replace them).
3. For each target:
   - If `emp_id` → `live` row, skip planning.
   - If `locked_option` → `planning-locked` + virtual plan.
   - If incremental and not in `targetCourseIds` → reuse existing planning row + virtualize its meetings.
   - Else split into **fixed-date unassigned** vs **flexible / missing schedule**.
4. Sort queues (fixed by first date; flexible by `comparePlanningDifficulty`).
5. Build scenarios (`generatePlanningScenarios` / steps): fixed dates → `buildFixedDatePlanningMeetings`; flexible → weekday × times × start dates via `buildWeeklyPlanningMeetings`, heuristically sorted (availability coverage + **travel-aware** adjacency + existing-workday preference). Weekdays that already host work for the instructor/context are generated before fresh days. Limits differ for `fast` vs `deep` planning profiles.
6. Evaluate fixed via `evaluateFixedCourse`; flexible via `evaluateScenarioOptions` → preliminary candidates → travel → engine `calculateCourseSchedule`, producing `options[]`.
7. Accept best option → row kind `proposal` / `fixed-proposal` / `recruitment` / `missing`; push `blockingVirtualActivity` into context.
8. **Workday-consolidation pass** (iterative, not a national rebuild): flexible proposals are re-seated onto weekdays the same instructor already works whenever hard gates and travel+buffer allow. The pass rebuilds virtual/prepared/travel context after accepted moves, so later rows see the current plan rather than stale pre-consolidation placements. It repeats to convergence (bounded passes), prioritizes instructors above `preferred_work_days`, and accepts a move when weekly workdays decrease, or when workdays stay equal **and** measured travel km improves (`dayConsolidationAcceptsMove`). Fixed/locked/live/started anchors never move. Scenario generation reserves the best option for each eligible weekday and same-school adjacency before generic availability coverage, so fast-planning limits cannot evict packed-day candidates. After weekday consolidation, a **day-gap compaction pass** re-evaluates flexible proposal times on the already-selected date series and moves them closer to adjacent work whenever hard travel/availability/overlap gates still pass; fixed/locked/live anchors remain immovable. Avoidable non-travel waiting is penalized in 30-minute steps, so a 30–90 minute idle hole cannot disappear through score rounding.
9. Optional global repair pass (full runs only, coverage/recruitment only).
10. Recruitment packing for remaining `recruitment` rows.

### School-first planning rule

**School-day consolidation precedes instructor-day optimization.** Before step 8, `optimizeSchoolDayPackingPass` groups rows strictly by non-empty `school_id`/`schoolId`; a school name is display metadata and is never an identity fallback. Each group separates immovable anchors (`live`, fixed/official/started, and `planning-locked`) from movable flexible proposals.

The pass now treats the **school timetable as the primary optimization object**. For a multi-activity school, each flexible activity first builds its own candidate pool without being blocked by provisional flexible proposals from that same school; live/fixed/locked/started rows remain hard anchors. Proposal rows contribute their validated `packingOptions`; recruitment rows contribute schedule-only `scheduleOptions`, so the absence of a current instructor cannot force an otherwise avoidable extra school day.

The solver enumerates weekday sets from the anchor weekdays outward, smallest set first, evaluates **all feasible sets at the minimum cardinality**, and keeps up to three school alternatives. Only after the school-day footprint is minimized does it rank instructor assignments: first reuse instructors already anchored at the school, then minimize the number of distinct instructors, then prefer repeated same-school assignments, and only after that compare workdays, travel, waiting and model score. A same-day solution may therefore replace several different instructors with one instructor when all hard gates permit it. Recruitment profile packing must honor the school-first timetable selected by this pass rather than moving a recruitment row to another day later.

`required_split` is emitted only when the solver proves a minimum greater than one; otherwise the split is marked unresolved with a reason. Bundle solving is checked against the instructor's full current plan, not only rows from that school: same-day tours, overlaps, and cached cross-school travel+buffer constraints block a candidate before it can be committed. Parallel lanes with different instructors remain allowed when they are genuinely more feasible. Instructor-day consolidation runs afterward and may not increase the school weekday count; in-day gap compaction remains last.

Each group writes `schoolPlanning` diagnostics (`actualWeekdays`, `minimumFeasibleWeekdays`, `avoidableSplitCount`, anchors, `packingStatus`, and up to three `alternatives` with school-day/instructor/recruitment summaries). `planningSchoolDayMetrics` exposes aggregate school counts and avoidable splits, and plan comparison ranks fewer avoidable school splits before weighted secondary objectives once coverage/recruitment tie.

Incremental invalidation is school-aware: `expandPlanningAffectedIdsBySchool` adds only movable siblings with the same real `school_id`, in addition to existing instructor/date dependents. Lock/unlock marks those siblings dirty around the new anchor through the existing batched invalidation RPC; it never expands a point mutation to the national workspace. The v23→v24 upgrade likewise targets only multi-proposal school groups, deriving missing legacy `schoolId` values from current activities.

Engine-version invalidation is capability-specific rather than national. The v27→v28 scope includes multi-row movable school bundles, recruitment rows with a saved schedule that can enter the cheap existing-staff recovery probe, and proposals that currently open a new instructor workday when another existing instructor has an open workday available for a consolidation probe. These are execution scopes, not a base-recalculation queue: ordinary dirty activities alone are regenerated, while v28 reuses the stored snapshot and runs school packing, recruitment rescue, and workday consolidation only for their own scoped IDs. Live/fixed/locked/date-anchored rows — including source-dated activities even if an older stored row lacks the anchor marker — stay fixed. Incremental runs never bulk-preload `scheduling_travel_cache` and never persist server checkpoints; exact route requests use `scheduling-route`, whose durable cache is checked server-side. Bulk route preload and resumable cumulative checkpoints are reserved for the explicit full maintenance action.

### Engine path — `calculateCourseSchedule` / block-first (`course-scheduling-engine.js`)

- Core (`course-scheduling-engine-core.js`) evaluates eligibility; adapter applies the 100-point score contract.
- Evaluate candidates per course, sort by urgency / scarce candidates.
- Build **operational blocks** (same `school_id`, same date series, 0–30 minute gaps extend a lane).
- Prefer one instructor for whole block; else fall back per course.
- Accepted proposal mirrored as in-memory draft for subsequent courses.
- Note: scenario **heuristic** adjacency is travel-aware: same `school_id` may abut exactly; different schools use `previousEnd + travelMinutes + transitionBuffer` (rounded to the planning slot) via cached `routeClient.peek` only — no Google calls during scenario generation. Verified km/transition checks still happen in matching/travel validation.

---

## 9. Candidate scoring (continuity / geography / workload / travel / stability)

Per-candidate (`computeSchedulingScore`):

- **Continuity / day efficiency (35):** same school &gt; same authority &gt; short known route &gt; existing workday.
- **Travel distance (25):** from loaded route stats only (no network during score).
- **Actual workload (20):** half-year hours vs eligible peers (approved, drafts, virtual planning drafts, proposed meetings).
- **Original schedule preservation (15):** penalties for stage-2 moves / half overflow.
- **Gaps & new days (5):** new workdays + non-travel waiting.

Stable sort also prefers continuity before fairness; fairness must not split an efficient same-school block only to spread work (`docs/course-scheduling-smart-logic.md` + engine comments).

Plan-level weights (`PLANNING_OPTIMIZATION_WEIGHTS`): continuity 30, capacity 25, travel 20, geography 15, stability 10.

---

## 10. Virtual plans at runtime

`blockingVirtualActivity(activity, option)` clones the activity as:

- `row_id: planning-block:${id}`
- clears approved `emp_id*`
- sets `draft_emp_id` / `draft_proposed_meetings` from the chosen option

`rememberVirtualPlan` appends it to `currentContextActivities`, travel context, and all prepared run contexts so later courses see conflicts/transitions.

---

## 11. Activity processing order

**Inside `buildDynamicCoursePlan`:**

1. Fixed unassigned sorted by first official meeting date, then `row_id`.
2. Flexible/missing sorted by `comparePlanningDifficulty`: fewer estimated instructors → known dates → has time → more sessions/duration → `row_id`.
3. Repair pass reorders with `_repairPriorityIds` first (recruitment/missing/fixed priorities).

**Inside engine-core multi-course path:**

1. `urgencyBand` (`within_7` → `within_14` → `later` → `none`)
2. Lower `baselineEligibleCandidateCount`
3. Earlier `nextUpcomingMeetingDate`
4. `row_id`

---

## 12. Fixed dates / anchors — what may move

| Situation | May auto-move dates? |
|-----------|----------------------|
| Approved assignment (`emp_id`) | No — hard anchor |
| Official school dates on activity (`date_1`… / meetings) | Prefer keep; fixed path assigns instructor to existing dates |
| Activity already started (`planningActivityHasStarted`) | No auto date move (`kind: 'fixed'`) |
| Flexible undated activity | Yes — planner invents start/time alternatives |
| Stage-2 exception adjustment | Proposes alternate meetings in **candidate/planning**; writes only on confirm |
| Shared planning lock | Treated as anchor until unlock |
| Existing draft instructor | Flexible for national planner (drafts removed from blocking context) but school-agreed times still preferred |

---

## 13. Incremental planning vs full rebuild

Orchestration in `course-scheduling.js` uses a single run plan
(`resolvePlanningRunPlan` in `course-scheduling-run-plan.js`):

| `runType` | When | Base recalc | Durable checkpoints | Travel preload |
|-----------|------|-------------|---------------------|----------------|
| `no-op` | engine matches, no dirty/scoped work | none | no | no |
| `incremental` | dirty/context-affected ids only | those ids | no | no |
| `engine-upgrade` | stored engine ≠ current, scoped capabilities | dirty only (not upgrade opts) | yes | no |
| `full-maintenance` | `forceFull` / missing workspace / unrecoverable context | all course ids | yes | yes |

- `contextChanged` alone must **not** force full run (post granular-recalc fix).
- Legacy plain fingerprint match upgrades storage without recalc (see pitfalls).
- Checkpoints carry a meta envelope (`__planningRunMeta`) with revision, engine from/to, fingerprints, and phase (`running` → `validated` → cleared after commit). A checkpoint never advances the canonical workspace engine version by itself; only a successful validated snapshot save does. A `validated` checkpoint may resume commit without recomputing.
- School packing cooperative path yields **inside** a school group (exact/beam/weekday loops), not only between schools.

### `needs_recalc`

- Column on `scheduling_planning_rows`.
- Set by `mark_scheduling_planning_needs_recalc` / trigger on sensitive activity changes.
- Narrowed (migration `20260930001500_...`): mark **that activity**, not the whole workspace blindly.
- Lock changes ripple only to unlocked non-live rows sharing instructor **and** overlapping dates.
- UI: locked row with `needsRecalc` releases lock presentation and waits for targeted rerun.

### Workspace / rows / checkpoints

| Entity | Table | Role |
|--------|-------|------|
| Workspace | `scheduling_planning_workspaces` | Scope `(period_key, district)`, fingerprints, `engine_version`, `revision` |
| Rows | `scheduling_planning_rows` | Per-activity `row_data`, `locked_option`, `needs_recalc`, `activity_updated_at` |
| Checkpoints | `scheduling_planning_checkpoints` | Silent resume mid-run (`data_fingerprint` + `context_fingerprint` keyed) |

Key RPCs: `get_scheduling_planning_workspace`, `save_scheduling_planning_snapshot`, `set_scheduling_planning_lock`, `confirm_scheduling_planning_draft`, `upgrade_scheduling_planning_context_fingerprint`, checkpoint get/save/clear.

### Invalidation flow

1. Sensitive activity/profile/availability/calendar/travel change → mark `needs_recalc` and/or bump revision.
2. Client loads workspace → `resolvePlanningContextChange` + `sharedPlanningAffectedCourseIds`.
3. User runs update → recalculate only affected ids unless unrecoverable global.
4. Snapshot save upserts rows and deletes missing `activity_id`s from payload (full snapshot semantics — callers must pass complete intended set).

---

## 14. Global repair / rescue / recruitment

- **Global repair:** second full `buildDynamicCoursePlan` with `_repairPass` when first pass still has recruitment/missing/fixed needing coverage; accepted only if `comparePlanningPlanQuality` + `globalOptimizationImprovesPlan` improve (more covered staff, fewer recruitment profiles, fewer real draft changes, etc.). Disabled for incremental/`fast` profile when `runGlobalRepair` is false.
- **Rescue:** on incremental touch of a `recruitment` row, `recruitmentRescueProbe` tries existing staff on rescue schedules before keeping recruitment.
- **Recruitment packing:** after planning, group recruitment rows into non-overlapping synthetic profiles (`recruitmentProfileId` / label) for hiring packages.

---

## 15. Manual assignment / manager approval / exception flow

- Detail drawer: auto candidates + manual search (`data-manual-candidate`).
- Recommended path often uses `save_course_assignment_draft(_with_dates)` then assign; manual path uses `save_course_assignment_manual_draft` (+ reason).
- Final write: `assign_activity_instructor` or `assign_activity_instructor_with_dates` (with `draft_proposed_meetings`).
- Confirm planning choice: `confirm_scheduling_planning_draft` (may create single-meeting substitutions).
- Manager approval panel: `course_assignment_manager_approval_state` / `submit_course_assignment_manager_approval` / `review_course_assignment_manager_approval` — gates confirm when `approval_required` (see distance rules in §7).
- Manual picker cannot bypass hard feasibility patterns listed in `MANUAL_NON_OVERRIDABLE_REASON` (language/gender/blocked authority/overlap/unknown routes/impossible transitions/Fri–Sat policy, etc.). Soft quality / pure 40 km preference may be overrideable under the manual+approval policy — still subject to server hard gates.
- Single-meeting substitute / operational replacement flows use dedicated scheduling RPCs (`scheduling_course_meeting_substitutions`, etc.).
- Cancel paths: `cancel_course_assignment_draft` / `cancel_confirmed_course_assignment` (and related).

---

## 16. Supabase — tables, RPCs, triggers (central)

### Tables

- `scheduling_planning_workspaces`
- `scheduling_planning_rows` (+ `needs_recalc`)
- `scheduling_planning_checkpoints`
- `scheduling_travel_cache`
- `instructor_scheduling_profiles` (includes `friday_allowed`, `blocked_authorities text[]`)
- `instructor_availability_rules`
- `instructor_availability_exceptions`
- `activities` (assignment + draft + `date_1`…`date_35` + scheduling fields)
- Related: `instructor_assignment_audit`, `edit_requests` (manager-approval request type `course_assignment_exception`) — confirm exact columns/RLS when changing approval UX

### RPCs (representative)

Planning: `get_scheduling_planning_workspace`, `save_scheduling_planning_snapshot`, `set_scheduling_planning_lock`, `confirm_scheduling_planning_draft`, `clear_scheduling_planning_workspace`, checkpoint trio, `upgrade_scheduling_planning_context_fingerprint`, `mark_scheduling_planning_needs_recalc`(_many)

Assignment / validation: `assign_activity_instructor`, `assign_activity_instructor_with_dates`, `scheduling_assert_*`, `scheduling_validate_*`, `scheduling_course_instructor_violations`, `scheduling_manual_assignment_hard_violations` (includes `scheduling_authority_blocked`), `scheduling_guard_manual_exception_approval`, revalidation helpers after availability/calendar/travel/instructor changes

Travel / geo: `scheduling_authority_school_locations`, `scheduling_active_instructor_locations`, cached travel helpers

### Triggers / invalidation

- Activity update → `scheduling_planning_sensitive_changed` → `mark_scheduling_planning_needs_recalc` when sensitive fields change
- Broader revalidation chain after profile/availability/cancellation/travel/school address/calendar changes (`scheduling_revalidate_after_*`)

---

## 17. Cache / Service Worker / versions

- Manual SW version: `CACHE_VERSION` in `frontend/sw.js` only (root `sw.js` is an entry shim).
- Deployable frontend changes also append a marker to `HOTFIX_VERSION` in `frontend/src/config.js`.
- Scheduling-related hotfix markers present on main include (non-exhaustive): `granular-planning-recalc-…`, `legacy-fingerprint-compat-…`, `scheduling-exception-recovery-…`.
- Do **not** precache bulky archives / `attached_assets` / test paths in the SW.

---

## 18. Permissions (scheduling-relevant)

| Permission / capability | Use |
|-------------------------|-----|
| `view_operations_scheduling` | View/run scheduling workboard & planning RPCs |
| `manage_instructor_maintenance` | Maintenance / distance tab |
| `instructors.scheduling` / `instructors.maintenance` | Workspace nav capabilities |
| Admin-only paths | Some approval reviews / direct overrides (role checks in UI) |

Exact role→permission matrix: see permissions migrations / `permission-policy.js` — **Needs verification** when changing who can confirm drafts.

---

## 19. Important UX rules (from code)

- Recalculation is **explicit** (button); entering the screen only restores the shared plan.
- Search uses **local DOM filtering** (`applyCourseListSearchInPlace`) — typing must not full-render the workboard, rebuild the detail panel, run planning, or hit the network. Scroll/selection/focus stay put because the input node is not replaced.
- Focus mode from Activities: auto-open detail, scroll selected card to center.
- Desktop workboard: list scrolls independently; selected activity shows one continuous work panel (name → school → authority → schedule → status → instructor → warnings → actions → optional details disclosure).
- Stale reasons:
  - Unrecoverable global: “נתוני ההקשר השתנו באופן רוחבי ולכן נדרש חישוב מלא”
  - Recoverable/incremental: activity/availability/rules changed → update changes only
- Empty affected set → toast “התכנון כבר מעודכן” (may still upgrade fingerprint).
- Unknown home routes never selectable for draft/final.
- Workboard actions differ by planning kind (choose proposal / confirm / unlock / alternatives).

---

## 20. Known pitfalls already found and fixed (landed on main)

| Pitfall | What went wrong | Direction of fix |
|---------|-----------------|------------------|
| Sector-specific school calendar leak | Calendar rows from other sectors affected packing/eligibility; empty sector = **no filter** | Always pass activity sector into `filterSchoolCalendarRowsBySector` / normalize (`jewish`/`arab`/`druze`/`general`) |
| Full rerender on search | List search re-rendered the entire workboard each keystroke | `applyCourseListSearchInPlace` filters mounted cards only; no planning/detail rebuild on `input` |
| Focus/navigation to one activity | Handoff from Activities lost selection | Focus mode + `data-course-scroll-target` + auto detail (`course-scheduling-activity-focus-ux` tests) |
| Day packing / continuity | Blocks/lanes wrong when gaps/schools mis-grouped | Operational blocks require verified `school_id` + same date series; 0–30 min lane extend |
| Travel-aware adjacency | Scenario heuristic rewarded `end === start` across schools; real travel validation later rejected it and lost the true slot (e.g. Netanya 8 km / 19 min → +15 buffer → 13:00) | `travelAwareAdjacentStartMinutes` + heuristic/workday preference + local day-consolidation pass |
| False / overly broad `needs_recalc` | Whole workspace dirtied on point edits | Narrow `mark_scheduling_planning_needs_recalc`; lock ripple only overlapping instructor rows |
| Granular context change → full run | Any fingerprint change forced all courses | Granular fingerprint `parts` + `sharedPlanningAffectedCourseIds`; `contextChanged` ≠ `fullRun` |
| Legacy plain fingerprint → unrecoverable | Stored hash like `1gl1u9a` lacked `parts`; new hash used `text(emp_id)` | `planningLegacyPlainContextFingerprint` + upgrade-in-place RPC; no full run just to migrate format |
| Planning activity_id ambiguity | PL/pgSQL variable clash in snapshot/lock | Dedicated migrations fixing ambiguity |
| Exception recovery / substitutes | Confirm path losing single-meeting substitutes | `confirm_scheduling_planning_draft` updates + recovery hotfix |

If a pitfall is only suspected and not proven in tests/migrations, mark new findings as **Needs verification** before documenting as fixed.

---

## 21. Fingerprints (planning context)

- **Data fingerprint:** activity workspace content (`planningDataFingerprint`).
- **Context fingerprint:** instructors/profiles/rules/exceptions/calendar/catalog (+ period). Current storage is JSON `{ v, hash, parts }` (`serializePlanningContextFingerprint`).
- **Legacy plain hash:** pre-granular FNV string; compared via `planningLegacyPlainContextFingerprint`; upgrade via `upgrade_scheduling_planning_context_fingerprint` without touching rows/locks.

---

## Rules that future changes must preserve

1. **Approved assignments are hard anchors** — never auto-reassign or auto-move their official dates.
2. **School-agreed official dates** are not casually moved; flexible invention is only for undated/unstarted flexible activities (or explicit stage-2 proposals awaiting confirm).
3. **Eligibility before scoring** — soft scores never override hard failures; unknown travel is not “good enough”.
4. **Recruitment means no eligible staff**, not a low score.
5. **Planning rows ≠ activity drafts ≠ final assignment** — persist to `activities` only through explicit confirm/assign RPCs.
6. **Incremental by default** — do not force full national rebuild for recoverable/granular context changes or fingerprint format upgrades.
7. **`needs_recalc` must stay precise** — avoid workspace-wide dirty storms; ripple only when instructor/date overlap requires it.
8. **Sector calendar isolation** — never apply another sector’s holidays/closures to an activity.
9. **Virtual plans must remain in-run only** until the user saves/confirms — but they must block later courses in the same run.
10. **Block-first continuity** — do not break an efficient same-school block solely for fairness/workload spreading.
11. **Transition buffer applied once** — nearby ≤5 km → +5 min; above 5 km (and ≤20 km) → +15 min; do not invent a second hidden buffer. >20 km consecutive is a hard reject.
12. **Home distance:** auto eligibility hard-fails above 40 km; manual pure-distance exceptions require manager approval at **≥60 km** (other manual exception reasons still require approval) — do not silently weaken either threshold.
13. **Saturday default blocked**; Arab sector may allow Saturday — keep sector-aware. Do not assume client `friday_allowed` matching mirrors the server without checking both.
14. **Cache discipline** — bump `CACHE_VERSION` + `HOTFIX_VERSION` for deployable frontend scheduling UI/logic; never stash archives in SW precache.
15. **Permission gate** — scheduling RPCs/UI require `view_operations_scheduling` (maintenance separate).
16. **When changing a business rule**, state the rule change explicitly in the PR; update this map in the same change set.
17. **If code and this map disagree**, stop and report the contradiction before shipping a “fix” that assumes the map.
18. **Blocked instructor authorities are hard non-overridable constraints for new assignments; existing approved assignments are not auto-cancelled.** Stored as normalized names in `instructor_scheduling_profiles.blocked_authorities`; client reason `blocked_authority`, server code `scheduling_authority_blocked`. Empty list must not change behavior.

---

## Needs verification (explicit)

- Full inventory of manager-approval physical tables and RLS policies (RPCs/`edit_requests` usage confirmed; column-level contracts not fully re-listed here).
- Whether every `scheduling_revalidate_after_*` trigger is still attached after later migrations — re-check when touching invalidation.
- Exact production district scoping conventions when `district === ''` (national workspace) vs filtered districts — confirm against current ops usage before changing scope keys.
- `isCourseSchedulingTargetActivity` still limits the automatic engines to courses. Since 2026-10-20, the operational UI separately includes supported active workshop/tour records for admin and operation_manager manual assignment; this does not expand automatic target types.
- Whether any runtime deep-link still renders `planningTabHtml` / calendar pane (current `render` remaps `planning`/`calendar` → `courses`).
- Client Friday gate (weekly rule weekday 5) vs server `friday_allowed` — intentional split or drift; verify before changing either side.
- Exact latest SQL body of overwritten gate functions without replaying the full migration chain on a live DB.

### v26 final-plan coherence
Substitute meetings are indexed by the instructor who actually teaches each meeting (`substituteEmpId` overrides the main instructor for that date). Virtual planning blockers preserve substitute identity, so later candidates and substitute selection cannot double-book that instructor.
After school packing, instructor-day consolidation, and gap compaction, the complete plan is revalidated as one schedule. Availability/exception gates are rechecked and plan-to-plan full-day-tour conflicts, overlaps, and known travel+buffer violations block persistence. Instructor constraint changes invalidate referenced rows plus movable siblings in the same school group, including dependencies stored only in `packingOptions`. The v25→v26 upgrade rebuilds existing flexible proposals instead of reusing them as optimization-only rows.

### Resumable final validation
Global optimization stages persist complete stage snapshots in bounded checkpoint chunks (school packing, instructor-day consolidation, gap compaction, pre-final validation); the parent stores metadata and the child table stores proposals. If final whole-plan validation finds a bounded conflict, the planner expands only to the directly conflicting courses, their school siblings, and same-instructor/same-date dependents, then runs a maximum of two local repair passes. Incremental/local repair also scopes instructor-day consolidation to the affected course ids. A final failure therefore preserves the latest optimized checkpoint instead of forcing a national rebuild.


### Planning runtime currency and ownership (20261006)

`get_scheduling_planning_preflight` returns a single MVCC snapshot of source revision, workspace engine/revision/validated source cursor, dirty count, active lease, and a small checkpoint summary. It never returns planning rows or checkpoint proposal payloads. The screen checks this before workspace/snapshot/fingerprint/route/planner work. A verified current workspace exits through one RPC without acquiring a lease; an active lease stops the run before heavy reads.

The source journal is transactional across activities, instructor inputs, calendar/catalog, joined school/address/authority inputs, cancellations/completion/substitutions and changed route facts. Notes and identical route renewals do not change the source token. New route cache inserts warm derived data and invalidate related missing/recruitment rows. Existing workspaces have a null validated cursor at installation and require one full bootstrap validation before using the new fast path; this is distinct from an engine-version change. After bootstrap, dirty activity/date/instructor dependencies and movable school siblings stay scoped.

Every snapshot/checkpoint/clear write requires a current run UUID, its authenticated owner, current source revision and workspace revision. Canonical saves alone advance the validated cursor and engine marker. Leases renew every 15 seconds (10-second request deadline), expire after 120 seconds, and can be reclaimed after 60 seconds without a heartbeat. Cancellation/reload stops renewal and releases best-effort; suspended pages are fenced by SQL on resumption.

CPU checkpoints use the timer queue: Chromium scheduler.yield continuations were observed starving heartbeat and cancellation timers. Prepared contexts yield within history/meeting and candidate loops; projections reuse instructor load; per-school contexts isolate provisional rows; consolidation/compaction update only changed instructor buckets. Recruitment rescue/profile assignment and final coherence checks also yield within loops. Routing retains PR #2114 batch lookup and uses no bulk planning preload.

Checkpoint proposals are stored separately in scheduling_planning_checkpoint_rows. Progress writes send deltas, with at most 10 activities and a 256 KiB target request size (single large activity allowed up to 1 MiB). Only the last complete chunk can expose validated phase; resume requires matching source cursor, revision, engine, fingerprints, phase and complete scope. Full-stage snapshots are split into these bounded chunks. See [measured evidence and rollout limitations](PLANNING_RUNTIME_PERFORMANCE_20261006.md).

## 2026-11-26: simplified manual assignment and official schedule ownership

After manual-only PR #2807, all assignment entries open the compact manual
instructor dialog directly. All Activities remains the only editor of activity
dates, hours and session data. One action previews then commits a clean selection;
warnings/reasons stop for explicit consent. The server repeats validation under
existing locks and writes assignment fields only. Stale warning hashes and
activity revisions invalidate prior consent and trigger a fresh check.

Migration `20261126142551_manual_scheduling_official_schedule.sql` also fences the
legacy scheduling calendar setter. Official activity dates/hours drive draft
occupancy; mismatched legacy drafts remain intact until explicit revalidation and
are archived in the assignment audit on save. The new UI requires the read-only
schedule capability before allowing manual entry. No automatic engine, polling,
route calculation or additional deployment service is introduced.

See `SCHEDULING_MANUAL_CONTROL_CONTRACT.md` for the updated contract, isolated
checks and migration-first rollout procedure. Independent review is required
before production migration, merge or deployment.

## Reviewer corrections for pending activity edits

Apply `20261221090000_review_meeting_corrections.sql` before deploying the frontend.
It checks the definitions of the review, assignment, attendance and validation
functions and aborts if required anchors are absent. Rehearse against a migrated
staging database first. The original RPC and corrected RPC share
`activity_workflow.review_impl`. Future changes to approval logic belong there.

The designated reviewer can amend a pending edit after the three-way comparison.
The browser sends changed fields, per-slot clock pairs and the displayed
schedule snapshot. Each edit discards previous warnings and schedules a new
preview. Preview stops before writes. Approval locks the request and activity,
checks the snapshot and permissions and recomputes scheduling warnings.
Only the existing acknowledgement of unchanged or reduced conflicts is valid.
The request retains the submission. The private review_corrections row records
reviewer, time, original request, submitted correction and typed activity patch
in the same transaction. Existing requests without corrections use the normal RPC.

Course times remain the default. The approved exceptions are stored by ISO date
in activities.meeting_time_overrides. The correction resolves the slot against
the proposed dates. The effective meetings RPC, manual assignment checks and
instructor resolved attendance read the date-specific hours. The client uses
meeting-clock.js for calendar, attendance comparison and operations. Work
schedule and print rows show dated exceptions alongside the default. Reported
attendance, closed payroll records, instructor availability and billing rates
are not rewritten. Billing cancellation remains tied to the original slot and
date. Test the corrected dates and the original five-warning acknowledgement
in staging with the designated reviewer before rollout.
