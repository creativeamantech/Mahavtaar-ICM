# Canonical Database Schema (M4 Unified Reference)

All tables use `InnoDB`, `utf8mb4_unicode_ci`, UTC `DATETIME(6)` timestamps, and `DECIMAL(15,2)` for all monetary figures.

| Domain | Canonical Table | Notes / Alias Equivalence | Purpose |
|---|---|---|---|
| **Identity & Org** | `organizations` | — | Tenant root (`Mahavtaar Enterprises` and clearly isolated Demo workspace). |
| | `roles` | — | Strictly two roles: `MANAGEMENT` and `EMPLOYEE`. |
| | `permissions` | — | Granular backend permission keys enforced server-side. |
| | `role_permissions` | — | Role-to-permission mapping. |
| | `users` | — | Management & Employee accounts, hashed passwords, theme preferences. |
| | `user_sessions` | — | Hashed bearer tokens + bound CSRF tokens with expiry and revocation. |
| | `executive_capacity_settings` | — | Per-executive `max_active_cases`, `max_active_pos`, allocation weight, city/bucket caps. |
| | `user_client_permissions` | — | Client authorization boundary per employee. |
| **Clients & Rules** | `clients` | — | Financial institution lenders (`HDFC`, `BAJAJ`, `ICICI`, etc.). |
| | `client_settings` | — | `transfer_requires_management_approval`, `confirm_word_case_threshold`. |
| | `system_settings` | — | Organization operational defaults and reconciliation controls. |
| **Cases & Lifecycle** | `cases` | — | Canonical unique loan cases (`principal_outstanding` summed ONLY here). |
| | `case_ownership_history` | — | Half-open `[assigned_at, released_at)` intervals with Section 33.8 triggers. |
| | `case_status_history` | *M4 addition* | Immutable log of case lifecycle & settlement status changes (`from_status` -> `to_status`). |
| | `case_attributes_history` | — | Master import diff trail preserving active ownership. |
| | `case_feedback` | — | Field disposition, contact status, PTP date, remarks. |
| | `case_notes` | — | Internal case notes (`ALL_AUTHORIZED` / `MANAGEMENT_ONLY`). |
| | `saved_views` | — | Saved Case Register filters and sort presets. |
| **Imports** | `import_batches` | — | Master Allocation CSV import batches + SHA-256 duplicate protection. |
| | `import_rows` | — | Staged raw rows and field diffs prior to atomic commit. |
| | `import_errors` | — | Row-level validation & duplicate diagnostics. |
| **Smart Allocation** | `allocation_strategies` | Covers `allocation_templates` (M4) | Reusable algorithm templates/configurations (no duplicate template table). |
| | `allocation_strategy_rules` | — | Bucket/city/weight rule rows tied to `allocation_strategies`. |
| | `allocation_batches` | — | Preview/commit batches with `seed_hex`, HMAC `preview_token`, spread metrics. |
| | `allocation_executives` | — | Executive workload snapshot at preview/commit time. |
| | `allocation_preview_results` | — | Deterministic preview assignment table matched 1:1 on commit. |
| | `allocation_batch_items` | Confirmed in `003` (M4) | Committed case-to-executive allocation line items. |
| | `allocation_audit` | — | Allocation lifecycle & override audit entries. |
| **Releases & Transfers** | `release_reasons` | — | Default and custom organization release reasons. |
| | `release_requests` | — | Employee release requests (`PENDING`, `NEEDS_CLARIFICATION`, `APPROVED`, `REJECTED`, `WITHDRAWN`). |
| | `release_request_cases` | *M4 addition* | Junction table linking batch release submissions to cases. |
| | `release_request_events` | — | Clarification and decision event timeline on release requests. |
| | `transfer_requests` | — | Peer-to-peer and direct reassignment batch header. |
| | `transfer_request_items` | Covers `transfer_request_cases` (M4) | Case line items + `case_row_version` optimistic check per transfer batch. |
| **Payments & Settlement** | `payment_upload_batches` | — | Payment CSV/TSV batches + duplicate hash guard. |
| | `payment_import_rows` | — | Parsed payment rows including optional `raw_decision` (`C2`) and rollback attribution (`R3`). |
| | `payment_import_errors` | — | Row-level timestamp/amount/duplicate payment errors. |
| | `payment_transactions` | — | Ledger transactions separated by `DAC`, `ECS`, `SPECIAL` + `is_rollback_payment` (`R3–R5`). |
| | `payment_attributions` | — | Timestamp-matched owner records (`ATTRIBUTED`, `ATTRIBUTED_ROLLBACK`, `ALREADY_PAID_NO_OWNER`, `EXCEPTION_*`, `MANUAL_RESOLVED`). |
| | `payment_decisions` | — | Audit log of `PAID` / `UNPAID` / `REVERSED` decisions (upload-time or workbench). |
| | `payment_reversals` | — | Linked reversal events (`PAID -> REVERSED`). |
| | `case_settlements` | — | Explicit Management settlement confirmations (`ALREADY_PAID` + `is_locked = 1`). |
| **Rollback** | `rollback_cases` | — | Isolated post-settlement rollback workflow preserving original credit snapshot. |
| | `rollback_assignments` | — | Rollback executive assignment intervals `[assigned_at, released_at)` (`R3`). |
| | `rollback_history` | — | Rollback state transitions and remarks audit. |
| **Reporting & Ops** | `dashboard_reconciliation_logs` | — | Periodic & manual invariant check results (`cron.php` + `/dashboard/reconcile`). |
| | `report_bookmarks` | — | Saved collection report filters. |
| | `export_logs` | — | Audited CSV export history. |
| | `notifications` | *M4 addition* | Role-scoped workflow alerts (releases, transfers, attributions, rollbacks). |
| | `idempotency_keys` | — | Replay-safe mutation store keyed by org, route, and `Idempotency-Key`. |
| | `audit_logs` | — | Append-only immutable audit trail across every domain mutation. |
| | `schema_migrations` | — | Tracks applied SQL migration filenames (`001`..`008`). |
