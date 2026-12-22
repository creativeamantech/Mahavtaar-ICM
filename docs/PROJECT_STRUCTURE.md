# Mahavtaar Intelligent Case Manager — Project Folder Structure

```text
/
├── public/
│   └── api/                              # Hostinger PHP 8.2 REST API (document root /api)
│       ├── .htaccess                     # Apache rewrite + Authorization pass-through
│       ├── index.php                     # Front controller, PSR-4 loader, router, JSON envelope & no-store headers
│       ├── install.php                   # Phase 8: CLI / token-guarded SQL migration runner + install.lock
│       ├── cron.php                      # Phase 8: CLI-only session prune, ownership integrity & reconciliation worker
│       └── src/
│           ├── Config/
│           │   └── Database.php          # PDO MySQL connection (UTC + strict SQL mode)
│           ├── Middleware/
│           │   └── AuthMiddleware.php    # Session, CSRF, 2-role RBAC & client-scope guard
│           ├── Services/
│           │   ├── AuditService.php      # Append-only audit_logs writer
│           │   ├── AllocationEngine.php  # Deterministic 12-method Smart Distribution Engine
│           │   └── EmiAnalyticsService.php # POS-capped EMI math, Main/Team Paid & Rollback KPIs, 1-5 EMI shortfall & DRR
│           ├── Support/
│           │   └── Http.php              # Envelope, X-Request-Id, pagination, idempotency
│           └── Controllers/
│               ├── HealthController.php
│               ├── AuthController.php
│               ├── ClientsController.php
│               ├── UsersController.php
│               ├── CasesController.php       # Case Register, 360° drawer, feedback/notes, lock, export
│               ├── ImportsController.php     # Master Allocation upload, mapping, validation, commit
│               ├── AllocationsController.php # Smart Distribution preview, bulk validate, atomic commit, CSVs
│               ├── AllocationStrategiesController.php # Saved & demo allocation strategies
│               ├── ReleasesController.php    # Phase 4: Release reasons, workflow approvals & Ready-to-Assign pool
│               ├── TransfersController.php   # Phase 4: Atomic batch transfers & Management direct reassign
│               ├── PaymentsController.php    # Phase 5: CSV upload, timestamp attribution, Paid/Unpaid, reversals & settle
│               ├── ReassignPaidCasesController.php # Phase 6: Management-only Reassign Paid Cases, 10-field history & reopened settled
│               ├── DashboardController.php   # Phase 7: Management KPI hierarchy, EMI/City-DRR summary, reconcile & employee dashboard
│               ├── IntelligenceController.php # Phase 7: Live fact/indicator/advisory/incomplete insights feed
│               ├── ReportsController.php     # Phase 7: All 28 Collection Reports (incl. EMI, Shortfall, DRR & Reassign reports) & CSV export
│               ├── ClientBucketRulesController.php # Configurable per-client/bucket IDFC EMI & resolution rules
│               ├── TargetsController.php       # Multiple monthly collection targets & City DRR milestones
│               ├── SavedViewsController.php  # Saved filter/sort presets
│               └── SearchController.php      # Global search across cases, clients, and users
│
├── src/                                  # React + TypeScript + Vite + Tailwind Frontend
│   ├── main.tsx                          # Entry point
│   ├── App.tsx                           # Router & role-scoped route guards
│   ├── index.css                         # Section 20 CSS tokens (Light & Dark) + Tailwind v4
│   ├── types/
│   │   └── domain.ts                     # Shared TypeScript API/domain contracts
│   ├── lib/
│   │   ├── api.ts                        # Fetch wrapper, in-memory token/CSRF, authenticated CSV download
│   │   ├── csv.ts                        # RFC-4180 CSV / TSV parser for Master Allocation & Bulk upload
│   │   └── format.ts                     # Indian currency (₹ / Cr / L), counts, IST dates
│   ├── context/
│   │   ├── ThemeContext.tsx              # Light / Dark / System theme state
│   │   └── AuthContext.tsx               # Authenticated session, role & active client scope
│   ├── components/
│   │   ├── ui/
│   │   │   ├── Button.tsx
│   │   │   ├── StatusBadge.tsx
│   │   │   ├── KpiCard.tsx
│   │   │   ├── DataTable.tsx
│   │   │   ├── Drawer.tsx
│   │   │   ├── ConfirmDialog.tsx
│   │   │   ├── Toast.tsx
│   │   │   └── FormFields.tsx
│   │   ├── banking/
│   │   │   ├── BankingPerformanceSection.tsx # Main vs Team POS, City-Priority Matrix, Shortfalls & Multi-Target DRR
│   │   │   ├── ClientBucketRulesDrawer.tsx   # Per-client/bucket IDFC EMI rules configuration drawer
│   │   │   └── MonthlyTargetsDrawer.tsx      # Multiple monthly targets & DRR management drawer
│   │   ├── cases/
│   │   │   └── CaseDrawer.tsx            # 360° Case Drawer (+ BCC/Penal, EMI analytics, Payments, Releases & Transfers)
│   │   └── layout/
│   │       ├── AppShell.tsx              # Collapsible sidebar, live queue badges, sticky top bar, mobile bottom bar
│   │       └── CommandPalette.tsx        # Ctrl/Cmd+K global search (cases, clients, employees)
│   └── pages/
│       ├── LoginPage.tsx                 # Email login, First-Admin setup, Demo workspace entry
│       ├── ManagementOverviewPage.tsx    # Management overview, KPIs, separated collections & readiness checklist
│       ├── EmployeeHomePage.tsx          # Employee overview, separated DAC/ECS/SPECIAL trackers & scope summary
│       ├── CasesPage.tsx               # Management Case Register, Saved Views, CSV export, bulk Lock & Send to Allocation
│       ├── AllocationPage.tsx            # Phase 3: 5-step Distribution Wizard, 12 methods, Bulk Paste/CSV, History
│       ├── ReleasesPage.tsx              # Phase 4: Release Queue, Reasons Config, Ready-to-Assign Pool & Shuffle History
│       ├── TransfersPage.tsx             # Phase 4: Incoming/Outgoing/All Transfers & Direct Reassignment
│       ├── PaymentsPage.tsx              # Phase 5: Payments Workbench, CSV Import, Exceptions, Reversals & Settlement
│       ├── ReportsPage.tsx               # Phase 7: 28 Collection Reports Hub, chart/table views & CSV export
│       ├── ReassignPaidCasesPage.tsx     # Phase 6: Management-only Reassign Paid Cases & 10-field Reassignment History
│       ├── ImportsPage.tsx               # Master Allocation 4-step Import Wizard & Import History
│       ├── MyCasesPage.tsx               # Employee mobile-first assigned cases queue (+ batch Release / Transfer)
│       ├── ClientsPage.tsx               # Clients register + CRUD drawer + status confirmation
│       ├── EmployeesPage.tsx             # Employees register + capacity + safe deactivation
│       ├── AuditLogPage.tsx              # Immutable audit log + before/after JSON diff drawer
│       ├── EmployeeProfilePage.tsx       # Employee Profile tab: scope, client permissions & notification inbox
│       └── DesignSystemPage.tsx          # Hidden Demo-only Section 20 component showcase
│
├── database/
│   ├── migrations/
│   │   ├── 001_phase1_foundation.sql          # Identity, org, clients, users, cases, ownership, audit
│   │   ├── 002_phase2_cases_and_imports.sql   # Imports, attribute history, feedback/notes, saved views
│   │   ├── 003_phase3_allocation_engine.sql   # Strategies, allocation batches, previews & allocation audit
│   │   ├── 004_phase4_releases_and_transfers.sql # Release reasons, release requests/events, batch transfers
│   │   ├── 005_phase5_payments_and_attribution.sql # Payment batches, transactions, attributions, reversals & settlements
│   │   ├── 006_phase6_reassign_paid_cases.sql # Reassign Paid Cases ledger, immutable ownership interval type & indexes
│   │   ├── 007_phase7_intelligence_and_reports.sql # Reconciliation logs, report bookmarks & analytics indexes
│   │   ├── 008_phase8_corrections.sql         # Canonical status history & notification inbox
│   │   ├── 009_reassign_paid_cases.sql        # Idempotent schema upgrade removing legacy rollback objects & adding paid_case_reassignments
│   │   └── 010_banking_emi_targets_rules.sql  # BCC/Penal columns, client_bucket_rules & monthly_collection_targets
│   └── seeds/
│       ├── 001_phase1_demo_seed.sql           # Roles, permissions & clearly labelled Demo org
│       ├── 002_phase2_demo_cases.sql          # Demo cases & half-open ownership intervals
│       ├── 003_phase3_demo_strategies.sql     # Clearly labelled Demo allocation strategies
│       ├── 004_phase4_demo_releases_transfers.sql # Demo release reasons, pending releases & pool history
│       ├── 005_phase5_demo_payments.sql       # Demo payments, historical attribution & exception cases
│       ├── 006_phase6_demo_reassign_paid.sql  # Clearly labelled Demo Paid case reassignment + post-reassignment DAC receipt
│       ├── 007_phase7_demo_views.sql          # Clearly labelled Demo report bookmarks
│       └── 008_demo_emi_targets_rules.sql     # Demo BCC/Penal values, IDFC bucket rules & sample monthly targets
│
├── docs/
│   ├── PROJECT_STRUCTURE.md
│   ├── API_CONTRACT_PHASE1.md
│   ├── API_CONTRACT_PHASE2.md
│   ├── API_CONTRACT_PHASE3.md
│   ├── API_CONTRACT_PHASE4.md
│   ├── API_CONTRACT_PHASE5.md
│   ├── API_CONTRACT_PHASE6.md
│   ├── API_CONTRACT_PHASE7.md
│   ├── DEPLOYMENT_HOSTINGER.md           # Hostinger upload layout, cron, backup/restore & onboarding
│   ├── USER_MANUAL.md                    # Management & Employee guides + Section 36.6 UAT script
│   ├── CANONICAL_SCHEMA.md               # M4 unified canonical MySQL table/column reference
│   ├── TEST_REPORT.md                    # Phase 8 Section 27 suite & security verification report
│   └── TRACEABILITY.md                   # Complete Phase 1–8 feature traceability matrix
│
├── scripts/
│   ├── deploy-hostinger.sh               # Builds dist/ and packages ./deploy_bundle/ for Hostinger
│   ├── backup-db.sh                      # Compressed MySQL backup + SHA-256 verification file
│   └── restore-db.sh                     # Checksum-verified MySQL restore + integrity check prompt
│
├── tests/
│   └── run-all.mjs                       # Section 27 automated QA suite across all 6 categories
│
├── server/
│   ├── store.ts                          # Deterministic in-memory demo & data store with decimal math
│   ├── allocationEngine.ts               # Phase 3 Express mirror of all 12 distribution & bulk validation rules
│   └── analyticsEngine.ts                # Phase 7 Express mirror of dashboard hierarchy, EMI/DRR engine, intelligence & 28 reports
├── server.ts                             # Express contract-mirror API + Vite dev middleware
├── index.html
├── metadata.json
├── package.json
├── tsconfig.json
└── vite.config.ts
```

> **Hostinger deployment mapping:** Compiled Vite static assets (`dist/`) are copied to `public_html/app/` with SPA fallback, while `public/api/` maps to `public_html/api/` and `database/` remains outside `public_html/`.
