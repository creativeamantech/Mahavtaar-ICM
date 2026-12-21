# API Contract — Phase 6: Rollback Management

All endpoints live under `/api/v1` and obey the standard envelope (`ok`, `data`, `meta`, `error.code`, `error.message`, `error.request_id`).

> **Core Invariants:**
> 1. Only `ALREADY_PAID` + `CONFIRMED_SETTLED` cases without an active non-closed rollback may be assigned into Rollback Management (`ALREADY_PAID -> ROLLBACK_ASSIGNED -> ROLLBACK_CLOSED`).
> 2. Rollback assignment and reassignment **never** overwrite `original_owner_id`, `case_ownership_history`, `payment_attributions`, or `payment_transactions` (`DAC` / `ECS` / `SPECIAL`).
> 3. Rollback cases remain excluded from ordinary executive workload (`cases.current_owner_id = NULL`, `cases.is_locked = 1`), `My Cases`, `active_cases_count`, `active_pos`, Allocation Engine, Ready-to-Assign Pool, Releases, and Transfers.
> 4. Financial reversals are **never** implied by rollback assignment; if required, Management records a separate linked reversal (`POST /rollback/{id}/reverse-payment`) creating `payment_reversals`, `payment_decisions` (`PAID -> REVERSED`), and a `REVERSAL_LINKED` rollback timeline event.

---

## 1. List Rollback Cases
`GET /api/v1/rollback?status=ACTIVE|ROLLBACK_ASSIGNED|IN_PROGRESS|ESCALATED|ROLLBACK_CLOSED|ALL&client_id=&executive_id=&city=&bucket=&q=&page=1&per_page=25`

- **Auth**: `MANAGEMENT` (all org rollback cases; supports `executive_id` and `client_id` filters) or `EMPLOYEE` (strictly own `current_rollback_executive_id = auth.user_id`).

---

## 2. List Eligible Settled Cases (`ALREADY_PAID`)
`GET /api/v1/rollback/eligible-cases?client_id=&q=`

- **Auth**: `MANAGEMENT` only (`403` for `EMPLOYEE`).
- **Response (`200`)**: Returns settled cases (`ALREADY_PAID` + `CONFIRMED_SETTLED`) with no active open rollback, including separated `paid_dac`, `paid_ecs`, `paid_special`, `confirmed_paid_total`, and `original_owner_name`.

---

## 3. Inspect Rollback Detail & Original Credit Panel
`GET /api/v1/rollback/{id}`

- **Auth**: `MANAGEMENT` or assigned `current_rollback_executive_id` (`403` for any other Employee).
- **Response (`200`)**:
  - `rollback_case`: hydrated rollback record
  - `original_credit`: `original_owner_id`, `original_owner_name`, `original_owner_code`, `original_payment_amount`, `original_payment_type`, separated `dac_paid_total`, `ecs_paid_total`, `special_paid_total`, `reversed_total`, immutable `ownership_history`, `payments`, and `settlement`
  - `assignments`: `rollback_assignments` interval history
  - `history`: `rollback_history` audit timeline
  - `reversals`: linked `payment_reversals` rows

---

## 4. Assign Eligible Settled Case(s) for Rollback
`POST /api/v1/rollback/assign` (CSRF + `Idempotency-Key` supported)

- **Auth**: `MANAGEMENT` only (`403` for `EMPLOYEE`).
- **Request**:
```json
{
  "case_ids": [12],
  "rollback_executive_id": 2,
  "remarks": "Post-settlement client audit flagged short interest; verify NDC."
}
```
- **Validation & State Rules**:
  - All `case_ids` must be `ALREADY_PAID` + `CONFIRMED_SETTLED` (`409 INVALID_CASE_STATE` otherwise) with no active rollback (`409 ROLLBACK_ALREADY_ACTIVE`).
  - `rollback_executive_id` must be an `ACTIVE` `EMPLOYEE` authorized for every selected case's `client_id` (`403 FORBIDDEN_CLIENT_SCOPE` otherwise).
  - Transitions `cases.case_status` to `ROLLBACK_ASSIGNED` while keeping `cases.current_owner_id = NULL`, `cases.is_locked = true`, and all original credit records untouched.
- **Response (`201`)**: `{ "assigned_count": 1, "rollback_ids": [2] }`

---

## 5. Reassign Rollback Executive
`POST /api/v1/rollback/{id}/reassign` (CSRF)

- **Auth**: `MANAGEMENT` only.
- **Request**: `{ "rollback_executive_id": 3, "remarks": "Territory coverage handoff." }`
- Closes active `rollback_assignments` row, inserts new active `rollback_assignments` interval, appends `ROLLBACK_REASSIGNED` in `rollback_history`, and leaves `original_owner_id` & `original_credit` untouched.

---

## 6. Update Rollback Progress / Escalate
`POST /api/v1/rollback/{id}/update-status` (CSRF)

- **Auth**: `MANAGEMENT` or currently assigned `rollback_executive_id` (`403` for other employees).
- **Request**: `{ "rollback_status": "IN_PROGRESS" | "ESCALATED" | "ROLLBACK_ASSIGNED", "remarks": "Customer contacted; verifying receipt copy." }`
- **Rejects**: `409 INVALID_STATE_TRANSITION` if already `ROLLBACK_CLOSED`; `422` if `ROLLBACK_CLOSED` is sent here (must use `/close`).

---

## 7. Close Rollback Workflow
`POST /api/v1/rollback/{id}/close` (CSRF + `Idempotency-Key` supported)

- **Auth**: `MANAGEMENT` only.
- **Request**:
```json
{
  "closure_outcome": "RECOVERED",
  "closure_notes": "Customer deposited shortfall and updated NDC was issued."
}
```
- Allowed `closure_outcome`: `RECOVERED | VALIDATED_NO_RECOVERY | REVERSAL_TRIGGERED | CLOSED_OTHER`.
- Transitions `rollback_cases.rollback_status` and `cases.case_status` to `ROLLBACK_CLOSED`, closes open `rollback_assignments` interval, appends `ROLLBACK_CLOSED` in `rollback_history`, and logs audit event.

---

## 8. Record Separate Linked Financial Reversal
`POST /api/v1/rollback/{id}/reverse-payment` (CSRF + `Idempotency-Key` supported)

- **Auth**: `MANAGEMENT` only.
- **Request**: `{ "payment_transaction_id": 45, "reversal_reference": "REV-BNK-991", "reason": "Confirmed bank chargeback on settled receipt." }`
- Validates target transaction belongs to `rollback_case.case_id` and is currently `PAID` (`409` otherwise).
- Inserts `payment_reversals`, appends `payment_decisions` (`PAID -> REVERSED`), updates transaction to `REVERSED`, appends `REVERSAL_LINKED` to `rollback_history`, and preserves historical `case_ownership_history` intervals untouched.
