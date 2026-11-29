# גשר הדשבורד למערכת הפוסטרים

הגשר נוסף בקומיט `df6a2916` בענף `prototype/central-poster-bridge`. תוצאות בדיקת ההמשך וה־build המבודד זמינות ב[יומן הבדיקות](evidence/dashboard.log) וב[יומן הבנייה](evidence/dashboard-build.log).

התיעוד המלא של הפעלת סטייג׳ינג, הרשאות וחזרה לאחור נמצא במאגר הפוסטרים. [דוח שלב 3](https://github.com/Taasiyeda2026/poster-prompt-pitch/blob/prototype/central-poster/docs/integration/phase-3.md)

## Phase 4 note

Central engine completion and preflight live evidence are documented in poster-prompt-pitch `docs/phase-4/FINAL-REPORT.md` and `docs/integration/evidence/phase-4/`. Launch-ops evidence for SpaceTech/Premium (season maps, migration compat, SSO handshake, rollback kill-switch) is in poster-prompt-pitch `docs/integration/evidence/launch/`. No production migration applied. Bridge branch `prototype/central-poster-bridge` remains the SSO handoff path.

## Staging configuration

- Example env: [staging.env.example](staging.env.example)
- Permissions matrix: [permissions-matrix.md](permissions-matrix.md)
- Vite already bundles `central-poster-bridge.html` as a separate Rollup input (same pattern as `spin-off-bridge.html`).
- SpaceTech bridge paths remain unchanged and independent.

**Do not enable production `VITE_CENTRAL_POSTER_*` until centralized cutover approval.**
