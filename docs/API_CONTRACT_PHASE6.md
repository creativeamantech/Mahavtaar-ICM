# API Contract — Phase 6: Reassign Paid Cases & Explicit Settled Reopening

All endpoints live under `/api/v1` and obey the standard envelope (`ok`, `data`, `meta`, `error.code`, `error.message`, `error.request_id`).

> **Core Invariants (Management-Only Module):**
> 1. Only **Management** (`role === 'MANAGEMENT'`) may view eligible Paid cases, preview/commit reassignment, inspect reassignment history, or explicitly reopen a confirmed settled case (`403 FORBIDDEN_ROLE` for `EMPLOYEE`).
> 2. Reassignment **never** transfers historical DAC collection credit to the new executive and **never** modifies old payment transactions or closed ownership intervals.
> 3. Every reassignment closes the active open ownership interval (if any) at `ts` and creates a new immutable `REASSIGN_PAID_CASE` interval in `case_ownership_history`.
> 4. Reassignment **never** automatically changes `settlement_status` or automatically reopens confirmed settled cases. If reopening is required, Management must perform an explicit `POST /cases/{id}/reopen-settled` action with a mandatory reason and audit record.
> 5. Future payments are attributed strictly by the actual `payment_ts` against `[assigned_at, released_at)` ownership intervals. Only `PAID` `DAC` counts in employee DAC collection; `ECS` and `SPECIAL` remain isolated.

---

## 1. List Eligible Previously Paid Cases
`GET /api/v1/reassign-paid-cases/eligible?client_id=&owner_id=&city=&bucket=&q=&page=1&per_page=25`

- **Auth**: `MANAGEMENT` only (`403` for `EMPLOYEE`).
- **Eligibility**: Cases where `case_status = 'ALREADY_PAID'` or `settlement_status = 'CONFIRMED_SETTLED'`, excluding `RESTRICTED` or `RELEASE_REQUESTED`.
- **Response (`200`)**: Paginated list with `agreement_id`, `customer_name`, `city`, `bucket`, `principal_outstanding`, `case_status`, `settlement_status`, `current_owner_name`, `previous_executive_name`, `confirmed_paid_total`, separated `paid_dac`, `paid_ecs`, `paid_special`, `reassignment_count`, `last_reassigned_at`, and `meta.total_pos`.

---

## 2. Preview Paid Case Reassignment
`POST /api/v1/reassign-paid-cases/preview` (CSRF)

- **Auth**: `MANAGEMENT` only (`403` for `EMPLOYEE`).
- **Request**:
```json
{
  "case_ids": [12, 15],
  "target_executive_id": 2,
  "reason": "Residual differential fee collection assigned to field executive."
}
```
- **Validation**:
  - `case_ids` must be non-empty eligible Paid cases within authorized client scope (`409 INVALID_CASE_STATE` otherwise).
  - `target_executive_id` must be an `ACTIVE` `EMPLOYEE` authorized for every selected case's `client_id` (`403 FORBIDDEN_CLIENT_SCOPE` otherwise).
  - `reason` minimum 5 characters (`422 VALIDATION_ERROR` otherwise).
- **Response (`200`)**: Target executive details, impact summary (`case_count`, `total_pos`, `already_assigned_count`, `currently_unassigned_count`, `confirmed_settled_count`, separated historical DAC/ECS/SPECIAL totals), per-case items, and financial guarantees.

---

## 3. Commit Paid Case Reassignment
`POST /api/v1/reassign-paid-cases/commit` (CSRF + `Idempotency-Key` supported)

- **Auth**: `MANAGEMENT` only (`403` for `EMPLOYEE`).
- **Request**: Same payload as `/preview`.
- **Atomic Side Effects**:
  - Closes any open interval (`released_at IS NULL`) in `case_ownership_history` at `ts`.
  - Inserts new open interval (`assignment_type = 'REASSIGN_PAID_CASE'`) in `case_ownership_history`.
  - Updates `cases.current_owner_id = target_executive_id` without changing `settlement_status`, `case_status`, `is_locked`, or prior payments.
  - Inserts 10-field immutable history record into `paid_case_reassignments` (`reassignment_code`, `agreement_id`, `previous_executive_id`, `new_executive_id`, `reassigned_by`, `reassigned_date_ist`, `reassigned_time_ist`, `reason`, `previous_ownership_history_id`, `new_ownership_history_id`).
  - Appends `PAID_CASE_REASSIGNED` in `audit_logs` and notifies target executive (`PAID_CASE_REASSIGNED`).
- **Response (`201`)**: `{ "reassigned_count": 1, "target_executive_id": 2, "target_executive_name": "...", "reassignments": [...] }`

---

## 4. Reassignment History & Export
- `GET /api/v1/reassign-paid-cases/history?client_id=&previous_executive_id=&new_executive_id=&date_from=&date_to=&q=&page=1&per_page=25` (`MANAGEMENT` only)
  - Returns all 10 required fields (`Reassignment ID`, `Agreement ID`, `Previous Executive`, `New Executive`, `Reassigned By`, `Reassignment Date (IST)`, `Reassignment Time (IST)`, `Reason`, `Previous Ownership Reference`, `New Ownership Reference`) plus `post_reassignment_dac` collected under the new ownership interval.
- `GET /api/v1/reassign-paid-cases/history/export` (`MANAGEMENT` only)
  - Streams UTF-8 CSV containing all 10 required history fields + `Post-Reassignment DAC` and logs `REASSIGNMENT_HISTORY_EXPORTED`.

---

## 5. Explicit Management Settled Case Reopening
`POST /api/v1/cases/{id}/reopen-settled` (CSRF + `Idempotency-Key` supported)

- **Auth**: `MANAGEMENT` only (`403 FORBIDDEN_ROLE` for `EMPLOYEE`).
- **Request**: `{ "reason": "Additional bounce recovery cycle approved by Management" }` (min 5 chars; `422` otherwise).
- **Behavior**:
  - Allowed only on `ALREADY_PAID` or `CONFIRMED_SETTLED` cases (`409 INVALID_CASE_STATE` otherwise).
  - Deactivates active `case_settlements` row, sets `settlement_status = 'UNSETTLED'`, `is_locked = false`, updates `case_status` (`ACTIVE` if owned, `READY_TO_ASSIGN` if previously owned, else `UNASSIGNED`).
  - Appends `SETTLED_CASE_REOPENED` to `case_status_history` and `audit_logs`.
