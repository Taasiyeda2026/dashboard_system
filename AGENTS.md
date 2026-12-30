# Agent Work Scope and Testing Policy

## Work-scope policy

Keep the working context small. For every task, inspect and edit only the files directly relevant to the requested change.

- Do not scan `attached_assets/` unless the task explicitly asks about attached/pasted assets, screenshots, or imported user files.
- Do not scan `dist/` unless the task is specifically about build output, deploy output, generated assets, or Service Worker deployment verification.
- Do not perform broad refactors. Avoid aesthetic-only rewrites, unrelated cleanup, or cross-project restructuring unless explicitly requested.
- Do not read archive, generated, pasted, or bulk asset folders during normal feature/bug tasks. Prefer `docs/PROJECT_MAP.md`, `rg --files`, and targeted file opens.
- Treat `node_modules/`, `dist/`, `attached_assets/`, `artifacts/`, large public catalogs, and generated files as out-of-scope by default.
- Every deployable frontend update must also refresh both cache layers: append a new release marker to `HOTFIX_VERSION` in `frontend/src/config.js` and increment `CACHE_VERSION` in `frontend/sw.js`.
- When a changed CSS or JavaScript entry is loaded directly from `index.html`, also update its query-string version so the browser requests the new asset immediately.
- When touching Service Worker or cache logic, verify that bulky/static archives are not added to cache/precache lists.
- The only manual cache version source is `CACHE_VERSION` in `frontend/sw.js`; root `sw.js` must remain an entry shim only and must not define `SW_ENTRY_VERSION` or any separate manual version.
- Do not restore local Service Worker registrations in catalog pages; the root `sw.js` entry controls the deployed scope.
- Never add PDF, CSV, XLSX, `attached_assets/`, `dist/`, `tests/`, `docs/prompts/`, archive, mock, or debug paths to Service Worker cache/precache lists.

## פיתוח ובדיקות בסביבה מבודדת

- יש לבצע שינויי מאגר בענף נפרד ולהגיש אותם באמצעות Pull Request. מיזוג ל־`main`, פריסה ושינוי נתונים או הגדרות בייצור דורשים אישור מפורש מהבעלים.
- לפני הפעלת הדשבורד לפיתוח או לבדיקות, יש להגדיר במפורש `VITE_SUPABASE_URL` ו־`VITE_SUPABASE_ANON_KEY` של סביבה מקומית או סביבת בדיקות מאושרת. ברירת המחדל של הדשבורד פונה לייצור. לאפליקציית הנוכחות יש לקוח Supabase נפרד המצביע על ייצור. לבדיקות שלה יש להשתמש בתרחישים המקומיים המבודדים או בנתוני דוגמה עם חסימת פניות חיצוניות.
- `npm run test:e2e:smoke` פונה לאתר הייצור כברירת מחדל. בהרצה מבודדת יש להגדיר `E2E_BASE_URL` במפורש ולהשתמש בחשבון בדיקות ייעודי. אפשר לבדוק את Auth, בסיס הנתונים ו־RPC עם תרחיש Supabase המקומי ב־`.github/workflows/attendance-travel-local-supabase-e2e.yml`.
- יש לשמור פרטי גישה בהגדרות המאובטחות של סביבת הבדיקה ולוודא שערכים, סשנים ונתונים רגישים אינם מופיעים בפלט, בתוצרי בדיקות שמשתפים או ב־Git.

## דרישות ממשק ותפעול

הדרישות מחייבות בכל אפיון, שינוי ותיקון של ממשק השיבוצים ושל יתר ממשקי הדשבורד.

- הצג בממשק רק מידע ופעולות הנדרשים לעבודה. שמור על תוויות תפעוליות, מידע נגישות והודעות הרשאה נחוצות. נסח בקצרה שגיאות, אזהרות ואישורים חיוניים, לרבות אזהרות לפני פעולות בלתי הפיכות. הערות, דעות, המלצות, מסקנות והסברים על הממשק או על פיתוחו שייכים לתיעוד הטכני ול־PR בלבד. הימנע מכותרות משנה, באנרים, תגיות ורכיבים דקורטיביים שאינם נדרשים.
- הפחת לחיצות, שלבי ביניים, מעברים בין מסכים וגלילה שאינה נדרשת. הצג כל פעולה פעם אחת והנגש פעולות שכיחות באופן מיידי. שמור על הסינונים ועל מיקום המשתמש ברשימה לאחר פעולה ככל שניתן.
- הצג מידע ממקור הנתונים הקיים והשתמש במונחים קצרים ועקביים. שמור על אחידות בתאריכים, שעות, סטטוסים, כפתורים וטבלאות. הימנע מהצגה כפולה של מידע וממזהים טכניים כשיש חלופה ברורה. הצג רק פעולות המותרות לפי ההרשאות הקיימות.
- שמור על השפה העיצובית הקיימת, על היררכיה ברורה ועל שימוש יעיל בשטח המסך. הבחן בין מידע לצפייה, שדות לעריכה ופעולות לביצוע. תמוך בעברית וב־RTL ובדוק שינויי ממשק בפועל ב־100% זום במחשב ובמובייל.
- השתמש במנגנונים קיימים והימנע ממורכבות מיותרת. בסס שינויים על ראיות ובדוק את השפעתם על הממשקים הקשורים. שינוי עיצובי אינו משנה לוגיקה עסקית ללא אישור. שמור על ההרשאות הקיימות.
- לפני סיום, בדוק בפועל שהשינוי ברור, מדויק ופשוט לתפעול, שהממשק נקי ממלל ומשלבים מיותרים ושהתהליכים הקיימים ממשיכים לעבוד. בחר את הבדיקות לפי מדיניות הבדיקות שבהמשך.

## Supabase resource and token budget

- Start with the smallest reproducible scenario. Reuse previous measurements, inspect only the relevant functions and report compact aggregates. Never print tokens, personal records, full traces or large response bodies.
- Prefer local fixtures and offline tests. For production availability, start with a bounded read-only probe (Auth settings or a zero-row REST projection). No production load tests. Do not use log searches as routine health checks.
- For an unexplained failure, use one filtered aggregate for the affected service with explicit UTC bounds, starting at five minutes or less. Reuse results. Widen only for a documented unanswered question. A LIMIT alone does not bound log scan cost. Avoid overlapping scans, polling log APIs and repeated full-day searches.
- Measure calls, elapsed time and transferred bytes before and after each resource fix on the same fixture. Label synthetic measurements, HTTP payloads and real billed usage separately. Retain security, audit and failure evidence.
- Keep refreshes scoped to the visible feature and current identity. Coalesce concurrent reads, preserve invalidations on writes and permission changes, and bound failure retries. Verify reopening, user switches, stale results and missed updates before reducing polling. Do not cache privileged data across identities.
- Keep review diffs focused. Document remaining uncertainty and approval requirements in the PR. Follow the validation policy below and avoid repeating passed checks.

## Agent Testing Policy

**Minimum relevant validation only.** Before every command, ask whether it adds coverage that has not already passed since the last relevant code change. It is valid to run no automated test when none meaningfully covers the change.

Mandatory execution rules:

- Do not run the full legacy suite or Full Regression during an ordinary task. Use them only when explicitly requested or when repairing that suite/workflow itself.
- **Do not rerun an already-passing test or suite unless relevant code changed after that run.** This applies to syntax checks, builds, PWA, DB, E2E, Quick PR checks, and every subset of a previously passing command.
- Do not rerun four or five files in slightly different combinations for extra assurance. If `a`, `b`, and `c` passed together, do not rerun `a` and `b` unless relevant code changed afterward.
- **Prefer test-name-pattern over entire large test files when only specific scenarios changed.** When one to three cases changed, use `node --test --test-name-pattern="<relevant cases>" tests/<file>.test.mjs` rather than the whole file.
- Do not select a test merely because its filename or domain resembles the changed file. Select it only when its assertions exercise the changed behavior.
- Do not run a build unless the change needs build validation. Do not run business tests for CSS-only, text-only, or cache-marker-only changes.
- **No test is required when the change has no meaningful automated test coverage.** Documentation-only changes may need no further validation; otherwise `node --check`, `git diff --check`, or a focused manual/visual check may be sufficient.

Validation by change type:

- **Text only:** use syntax or a pinpoint check only when the edited context requires it; otherwise no automated test.
- **CSS only:** use a build or focused UI/manual check only when needed; never run business-logic tests for CSS.
- **Cache/version only:** use only the relevant PWA/cache check when needed.
- **Single function:** run only test cases for that function or behavior, preferably with `--test-name-pattern`.
- **Focused UI behavior:** run only cases that assert the changed interaction or rendering behavior.
- **Business logic:** run only the cases for the specific rule or behavior changed.
- **DB/RPC/migration:** run only the directly relevant DB contract or migration checks.
- **Broad change or genuine shared dependency:** expand coverage only according to dependencies actually affected, not merely because a shared filename changed.

Local workflow and final CI:

- During development, run only the smallest checks needed for feedback and debugging.
- After changes are complete, `npm run ci:quick` may be run once, and only when relevant. Do not first run everything it will cover manually unless that was necessary for debugging.
- Before any rerun, determine whether relevant code changed since the passing run and record the reason if a rerun is genuinely necessary.
- For every deployable frontend update, verify both the `HOTFIX_VERSION` release marker and the incremented `CACHE_VERSION` before opening or merging the pull request.
- When Service Worker files change, bump/verify `CACHE_VERSION` in `frontend/sw.js` only; root `sw.js` has no manual version.

Legacy full suite:

- `npm run test:all:legacy` runs all `tests/*.test.mjs`.
- Do not run `npm run test:all:legacy` unless the user explicitly asks for a full suite or the task is specifically about repairing the legacy suite.
- This suite may include known failing or historical tests that are not part of regular task verification.

Reporting:

- Report what was checked, why each check was selected, and how many test cases actually ran.
- Report any repeated command and why the rerun was necessary; omit duplicate entries when there was no separate run.
- State whether a build was required and run, and whether SW/cache was updated, only when applicable.
- Do not run checks merely to make the final report longer.
- If a relevant focused check fails, fix it or report it.
- If an unrelated legacy check fails, mention it briefly and do not spend time debugging it unless requested.

## CI Workflow Policy

- Do not create a new workflow that runs Playwright, installs a browser (e.g. Chromium), or runs E2E tests automatically on `pull_request` without an explicit user request.
- Browser/E2E tests are manual-only. Keep them runnable via `npm run test:e2e` and friends, but do not wire them into an automatic `pull_request` trigger.
- Every PR should trigger exactly one automatic lightweight workflow: `.github/workflows/basic-pr-check.yml`. Do not add a second automatic PR workflow next to it.
- The automatic PR workflow should stay lightweight: changed-file sanity checks and syntax/JSON validation only. Do not add builds, browser installs, Playwright, performance suites, stress suites, or broad regression tests to it unless the user explicitly requests that policy change.
- Do not expand automatic CI just because a shared file changed, e.g. `frontend/src/feature-loaders.js`, `frontend/src/config.js`, or `frontend/sw.js`. Do not reintroduce per-feature/path-triggered heavy workflows.
- Do not run tests that are not directly related to the task at hand.

## Production Supabase OAuth configuration safety

- Production project: `szinlhjuwyiyszdpsdop`. Auth Site URL must be
  `https://taasiyeda2026.github.io/dashboard_system`.
  OAuth consent path must be `/scheduling-agent-approval.html`.
- NEVER use `supabase config push` against production, including with piped
  confirmation or from a coding agent: it can overwrite unrelated live Auth settings.
  Treat Auth Site URL, Redirect URLs, OAuth Server and sign-in settings as
  production-sensitive changes requiring explicit owner approval.
- Keep the production-specific values in `[remotes.main.auth]` in
  `supabase/config.toml`, not in default local development `[auth]`.
  Do not introduce production loopback Site URLs or remove existing redirects silently.
- Before any reviewed configuration change, run
  `node scripts/ci/guard-supabase-production-auth.mjs` and
  `node --test tests/supabase-production-auth-guard.test.mjs`.
  Passing this check is NOT live verification and cannot prevent a manual
  out-of-band Dashboard/API or CLI change.
- Do not deploy or merge Auth-config changes without separate owner approval.

## Supabase resource and logging budget

- Start diagnostics with narrow SQL statistics and metadata; do not scan logs broadly or repeatedly. Use the smallest relevant time window and service filter; no continuous log API polling.
- Do not introduce per-minute cron jobs or idle frontend network polling by default. Document frequency, business need, estimated daily requests, and timezone; require explicit owner approval for high-frequency jobs.
- Prefer event-driven refresh, single-flight requests, bounded retries, and visibility-aware fallback polling. Preserve authentication, lease heartbeats and delivery idempotency; do not disable necessary security or reliability checks to save requests.
- Keep expired campaigns accessible for historical reporting without automatic polling. Verify production cron schedules and cache releases after deployment.

## CI efficiency and safety (2026-12-11)

- Follow the existing minimum relevant validation policy. Batch related edits before requesting CI; do not push a new commit just to rerun a passing check.
- Existing required check names, branch protection and security guards must remain intact. Treat workflow, dependency, shared code, authentication, RLS, migration, finance, attendance and scheduling changes as non-cosmetic unless proven otherwise.
- The database job may omit its business/DB regression commands only for verified modifications to existing allowlisted CSS or documentation files; unknown ancestry, mixed changes, renamed/new/deleted files and executable changes retain full coverage. Keep the required job itself and its audit output.
- Never claim measured speed gains without comparing real runs. Report the final commit's CI status and any unexecuted checks; do not bypass a failing or pending required check.
