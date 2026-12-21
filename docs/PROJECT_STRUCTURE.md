# Mahavtaar Intelligent Case Manager — Project Folder Structure

```text
/
├── public/
│   └── api/                              # Hostinger PHP 8.2 REST API (document root /api)
│       ├── .htaccess                     # Apache rewrite + Authorization pass-through
│       ├── index.php                     # Front controller, PSR-4 loader, router, JSON envelope
│       └── src/
│           ├── Config/
│           │   └── Database.php          # PDO MySQL connection (UTC + strict SQL mode)
│           ├── Middleware/
│           │   └── AuthMiddleware.php    # Session, CSRF, 2-role RBAC & client-scope guard
│           ├── Services/
│           │   ├── AuditService.php      # Append-only audit_logs writer
│           │   └── AllocationEngine.php  # Deterministic 12-method Smart Distribution Engine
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
│               ├── RollbackController.php    # Phase 6: Post-settlement rollback assignment, credit isolation & closure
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
│   │   ├── cases/
│   │   │   └── CaseDrawer.tsx            # 360° Case Drawer (+ Payments, Releases & Transfers tabs)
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
│       ├── RollbackPage.tsx              # Phase 6: Rollback Management & isolated Employee My Rollback Cases
│       ├── ImportsPage.tsx               # Master Allocation 4-step Import Wizard & Import History
│       ├── MyCasesPage.tsx               # Employee mobile-first assigned cases queue (+ batch Release / Transfer)
│       ├── ClientsPage.tsx               # Clients register + CRUD drawer + status confirmation
│       ├── EmployeesPage.tsx             # Employees register + capacity + safe deactivation
│       ├── AuditLogPage.tsx              # Immutable audit log + before/after JSON diff drawer
│       └── DesignSystemPage.tsx          # Hidden Demo-only Section 20 component showcase
│
├── database/
│   ├── migrations/
│   │   ├── 001_phase1_foundation.sql          # Identity, org, clients, users, cases, ownership, audit
│   │   ├── 002_phase2_cases_and_imports.sql   # Imports, attribute history, feedback/notes, saved views
│   │   ├── 003_phase3_allocation_engine.sql   # Strategies, allocation batches, previews & allocation audit
│   │   ├── 004_phase4_releases_and_transfers.sql # Release reasons, release requests/events, batch transfers
│   │   ├── 005_phase5_payments_and_attribution.sql # Payment batches, transactions, attributions, reversals & settlements
│   │   └── 006_phase6_rollback.sql            # Post-settlement rollback cases, assignments & audit history
│   └── seeds/
│       ├── 001_phase1_demo_seed.sql           # Roles, permissions & clearly labelled Demo org
│       ├── 002_phase2_demo_cases.sql          # Demo cases & half-open ownership intervals
│       ├── 003_phase3_demo_strategies.sql     # Clearly labelled Demo allocation strategies
│       ├── 004_phase4_demo_releases_transfers.sql # Demo release reasons, pending releases & pool history
│       ├── 005_phase5_demo_payments.sql       # Demo payments, historical attribution & exception cases
│       └── 006_phase6_demo_rollback.sql       # Clearly labelled Demo post-settlement rollback case
│
├── docs/
│   ├── PROJECT_STRUCTURE.md
│   ├── API_CONTRACT_PHASE1.md
│   ├── API_CONTRACT_PHASE2.md
│   ├── API_CONTRACT_PHASE3.md
│   ├── API_CONTRACT_PHASE4.md
│   ├── API_CONTRACT_PHASE5.md
│   ├── API_CONTRACT_PHASE6.md
│   └── TRACEABILITY.md
│
├── server/
│   ├── store.ts                          # Deterministic in-memory demo & data store with decimal math
│   └── allocationEngine.ts               # Phase 3 Express mirror of all 12 distribution & bulk validation rules
├── server.ts                             # Express contract-mirror API + Vite dev middleware
├── index.html
├── metadata.json
├── package.json
├── tsconfig.json
└── vite.config.ts
```

> **Hostinger deployment mapping:** Compiled Vite static assets (`dist/`) are copied to `public_html/app/` with SPA fallback, while `public/api/` maps to `public_html/api/` and `database/` remains outside `public_html/`.
