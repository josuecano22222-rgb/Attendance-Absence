# HRMS — Employee Management (Electron desktop)

A standalone desktop HR system for one organisation: organisation hierarchy, employees, attendance, leave, reports, and administration. English and Arabic (full right-to-left). Data stays in a local SQLite file.

## First run
On a fresh install the app shows **Set up the system**. Enter a full name, username, and password for the administrator. That account has full access. You can then create other users in **Users**; each one chooses a new password at first sign-in.

## Develop
- `npm install`
- `npm run dev` — renderer and Electron in development (requires Node.js 22 or newer; Node 26 works)
- `npm test` — rebuilds better-sqlite3 for Node, then runs Vitest (unit and integration)
- `npm run test:coverage` — Vitest with coverage
- `npm run e2e` — rebuilds better-sqlite3 for Electron, bundles, and runs Playwright against the built app (on Linux without a display: `xvfb-run -a npm run e2e`)
- `npm run typecheck`

The native module `better-sqlite3` must match the runtime. `npm test` and `npm run e2e` switch it automatically.

## Troubleshooting
- **"Electron failed to install correctly"** — npm skipped Electron's install script. Run `node node_modules/electron/install.js` (set `ELECTRON_MIRROR` if your network blocks GitHub).
- **`NODE_MODULE_VERSION` errors in tests** — `better-sqlite3` was built for Electron. Run `npm run rebuild:node`, or simply `npm test`.
- **Native build fails in `npm run e2e`** — install the Visual Studio C++ build tools (Windows) or `build-essential` (Linux), then retry.

## Build and install
- `npm run build` — typecheck, renderer build, Electron bundle
- `npm run dist` — installer with electron-builder (NSIS for Windows, AppImage for Linux)

## Automatic updates
Updates are off until you give the app an update feed (HTTPS). Set one of:
- the environment variable `HRMS_UPDATE_URL`, or
- `update-config.json` in the app data folder: `{"url": "https://…"}`

Then system administrators can check for and install updates from **Backup and restore**. Publish the electron-builder output (`latest.yml` and installers) to that feed. Sign Windows installers before distribution; no certificate is included.

## Documentation
- `docs/milestone-0-assumptions.md` — scope and locked decisions
- `docs/milestone-1-architecture.md` — layers, folder tree, schema, integrity
- `docs/milestone-2-foundation.md` — secure shell, authentication, roles, audit, app shell
- `docs/milestone-3-organization-people.md` — hierarchy, employees, lifecycle, import/export
- `docs/milestone-4-attendance.md` — check-ins, marking, requests, automatic jobs
- `docs/milestone-5-leave.md` — leave setup, ledger, applications, approvals
- `docs/milestone-6-reports-dashboard.md` — reports, export wizard, dashboard
- `docs/milestone-7-operations.md` — backup and restore, packaging, updates, security checklist

## Milestone status
| # | Milestone | Status |
|---|---|---|
| 0 | Assumptions and scope | Complete |
| 1 | Architecture, schema, migrations, design tokens | Complete |
| 2 | Secure shell, setup, authentication, roles, audit, Ctrl+K, list and form views, Home | Complete; end-to-end tested |
| 3 | Organisation hierarchy, employees (table and cards), lifecycle, import/export | Complete; tested |
| 4 | Attendance, bulk marking, requests, automatic jobs, late and early flags | Complete; tested |
| 5 | Leave types, periods, policies, ledger, applications, approvals, compensatory leave, calendar | Complete; tested, including end-to-end |
| 6 | Absence tracking, alerts, reports, export wizard, dashboard | Complete; exports and dashboard tested |
| 7 | Backup and restore, settings, packaging, automatic updates, documentation | Complete; updates need a feed URL to activate |

## Acceptance criteria
- Employee IDs generated and filterable — acceptance tests
- Leave day math excludes weekends and holidays; half day = 0.5 — unit and acceptance tests
- Balance equals the ledger sum; cancel restores the balance and removes attendance — acceptance tests
- Overlap, balance, block list, and self-approval are rejected — acceptance tests
- Automatic absent-marking job — integration tests
- Monthly sheet matches the records — acceptance and end-to-end tests
- Domain branch coverage ≥ 90% — met
- End-to-end: add employee → allocate → apply → approve → attendance → report — `tests/e2e/acceptance.spec.ts`
- Electron security checklist — `tests/e2e/acceptance.spec.ts`, test 1

## Not implemented (out of scope)
Payroll, salary, expenses, recruitment, onboarding, appraisals, training, shift rostering, timesheets, assets, loans, and other ERP modules. No code was written for these.

Also excluded by decision:
- Data-at-rest encryption, and encryption of backups (plaintext backups with SHA-256 checksums).
- Jurisdiction presets (working days and weekends are configurable data only).
- A PostgreSQL adapter. The repository layer is an interface, so one can be added later; only SQLite is implemented.
- Email notifications. The `notifyEmail` setting is stored, but nothing sends email.
