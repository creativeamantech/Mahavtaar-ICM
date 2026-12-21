# Phase 5 API Contract — Payments, Timestamp Attribution, Reversals & Explicit Settlement

Base URL: `/api/v1`  
Envelope: `{ "ok": true, "data": ..., "meta": ... }` or `{ "ok": false, "error": { "code", "message", "fields"?, "request_id" } }`

---

## 1. Separated Collections Summary & Settlement Candidates

### `GET /collections/summary`
- **Auth**: Authenticated (`MANAGEMENT` gets org-wide or filtered scope; `EMPLOYEE` gets strictly `attributed_owner_id = auth.user.id`).
- **Query**: `client_id`, `executive_id` (Management only), `month` (`YYYY-MM` in IST).
- **Rules**: Returns `dac`, `ecs`, and `special` buckets completely separated. Never combines DAC + ECS + SPECIAL into a single executive metric. Excludes `UNPAID` and `REVERSED` rows from `paid_total`.
- **Response (`200`)**:
```json
{
  "ok": true,
  "data": {
    "dac": { "paid_total": "14200.00", "paid_count": 1, "pending_total": "0.00", "pending_count": 0, "unpaid_total": "0.00", "reversed_total": "0.00" },
    "ecs": { "paid_total": "8950.00", "paid_count": 1, "pending_total": "0.00", "pending_count": 0, "unpaid_total": "0.00", "reversed_total": "0.00" },
    "special": { "paid_total": "0.00", "paid_count": 0, "pending_total": "0.00", "pending_count": 0, "unpaid_total": "0.00", "reversed_total": "0.00" },
    "pending_review_count": 1,
    "exceptions_count": 1
  }
}
```

### `GET /settlements/candidates` (Management)
- **Query**: `client_id`, `status` (`UNSETTLED | PARTIAL_PAID | PENDING_CONFIRMATION | CONFIRMED_SETTLED`), `q`.
- **Response (`200`)**: Cases with payment activity or `CONFIRMED_SETTLED` state, showing separated `paid_dac`, `paid_ecs`, `paid_special`, `total_paid_all_types`, `approximate_foreclosure_amount`, `case_status`, and `settlement_status`.

---

## 2. Payment CSV Upload, Timestamp Parsing & Idempotent Commit

### `GET /payments/template` (Management)
- Downloads standard CSV template (`agreement_id,source_reference,amount,payment_type,payment_date,payment_time`).

### `GET /payments/batches` (Management)
- Lists uploaded `payment_upload_batches` with valid/error/duplicate/attributed/exception counts and decimal `total_amount`.

### `POST /payments/import/upload` (Management + CSRF)
- **Body**: `{ "client_id": 1, "file_name": "hdfc_payments.csv", "rows": [...], "allow_duplicate_file": false, "duplicate_override_reason"?: string }`
- **Rules**: Checks SHA-256 checksum for duplicate completed file (`409 DUPLICATE_FILE_DETECTED` unless `allow_duplicate_file=true` with `duplicate_override_reason`). Returns `{ batch_id, detected_headers, total_rows }`.

### `POST /payments/import/{batchId}/validate` (Management + CSRF)
- **Body**: `{ "mapping": { "agreement_id": "...", "source_reference": "...", "amount": "...", "payment_type": "...", "payment_date": "...", "payment_time"?: "..." } }`
- **Rules**:
  - Parses IST (`Asia/Kolkata`, `+05:30`) date/time into UTC `payment_ts`. Invalid or missing timestamps produce non-fatal row attribution status `EXCEPTION_NO_TIMESTAMP` (never substituted with upload timestamp).
  - Resolves historical interval `[assigned_at, released_at)` on `case_ownership_history`:
    - `1` match -> `ATTRIBUTED` (`attributed_owner_id`, `ownership_history_id`)
    - `0` matches -> `EXCEPTION_NO_OWNER`
    - `>1` matches -> `EXCEPTION_AMBIGUOUS`
  - Checks duplicate `(organization_id, client_id, payment_idempotency_key)` and intra-file duplicates.

### `GET /payments/import/{batchId}` & `GET /payments/import/{batchId}/errors` (Management)
- Returns preview summary + row-level attribution preview, or downloadable validation error CSV.

### `POST /payments/import/{batchId}/commit` (Management + CSRF + `Idempotency-Key`)
- **Body**: `{ "skip_invalid_rows"?: boolean }`
- **Rules**: Atomically inserts valid rows as `decision_status = 'PENDING_REVIEW'`, records `payment_attributions` (`is_active = true`), logs `PAYMENT_IMPORT_COMMITTED`, and returns `{ batch_id, status, inserted_transactions }`.

---

## 3. Payment Decisions, Attribution Exceptions, Reversals & Explicit Settlement

### `GET /payments`
- **Auth**: `MANAGEMENT` (all org transactions) or `EMPLOYEE` (`attributed_owner_id = auth.user.id`, read-only).
- **Query**: `queue=PENDING_REVIEW|EXCEPTIONS|PAID|UNPAID|REVERSED`, `payment_type=DAC|ECS|SPECIAL`, `client_id`, `executive_id`, `month`, `case_id`, `q`, `page`, `per_page`.
- **Meta**: Includes separated `dac`, `ecs`, `special` totals (never summed together).

### `GET /payments/{id}`
- Returns `{ transaction, ownership_history, decisions, attributions, reversal }`. Employees may only inspect payments attributed to themselves.

### `POST /payments/{id}/decide` (Management + CSRF)
- **Body**: `{ "decision": "PAID" | "UNPAID", "reason"?: string }`
- **Rules**:
  - Employees receive `403 FORBIDDEN`.
  - Changing an existing decision (`PAID -> UNPAID` or `UNPAID -> PAID`) requires non-empty `reason` (`422 VALIDATION_ERROR`).
  - Re-evaluates non-settled case `settlement_status`: if verified `PAID` total `>= approximate_foreclosure_amount` sets `PENDING_CONFIRMATION`, else if `> 0` sets `PARTIAL_PAID`, else `UNSETTLED`. **Never automatically marks `ALREADY_PAID`.**

### `POST /payments/bulk-decide` (Management + CSRF + `Idempotency-Key`)
- **Body**: `{ "transaction_ids": [1, 2], "decision": "PAID" | "UNPAID", "reason"?: string }`
- Requires explicit `reason` when revising already decided rows.

### `POST /payments/{id}/resolve-attribution` (Management + CSRF)
- **Body**: `{ "attributed_owner_id": 2, "ownership_history_id"?: 14, "reason": "Verified field receipt during gap window" }`
- Deactivates previous `payment_attributions` (`is_active = false`), inserts new `MANUAL_RESOLVED` attribution (`is_active = true`), updates transaction attribution, and audits `PAYMENT_ATTRIBUTION_RESOLVED`.

### `POST /payments/{id}/reverse` (Management + CSRF + `Idempotency-Key`)
- **Body**: `{ "reversal_reference": "REV-HDFC-991", "reason": "Cheque bounced / bank reversal" }`
- Only valid on `PAID` transactions (`409` otherwise). Inserts immutable `payment_reversals` linked record, logs `payment_decisions` `PAID -> REVERSED`, sets `decision_status = 'REVERSED'`, recalculates `settlement_status` (even reverting `CONFIRMED_SETTLED` back to partial/unsettled if paid falls short and unlocking if needed), and audits `PAYMENT_REVERSED`.

### `POST /cases/{id}/settle` (Management + CSRF + `Idempotency-Key`)
- **Body**: `{ "settlement_amount"?: "54000.00", "settlement_notes": "Foreclosure NOC verified" }` (notes mandatory)
- **Rules**:
  - Requires `> 0` verified `PAID` total (`409 NO_VERIFIED_PAYMENTS`).
  - Transitions `cases.case_status = 'ALREADY_PAID'`, `settlement_status = 'CONFIRMED_SETTLED'`, `is_locked = true`, increments `row_version`.
  - Closes any open `case_ownership_history` interval at `settled_at` with `release_reference = 'CONFIRMED_SETTLED'` while leaving all historical `payment_attributions` untouched.
  - Records `case_settlements` and audits `CASE_SETTLED`.
