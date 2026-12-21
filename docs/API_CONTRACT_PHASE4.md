# Phase 4 API Contract — Release Requests, Ready-to-Assign Pool & Transfers

Base URL: `/api/v1`  
Envelope: `{ "ok": true, "data": ..., "meta": ... }` or `{ "ok": false, "error": { "code", "message", "fields"?, "request_id" } }`

---

## 1. Queue Counts & Release Reasons

### `GET /queues/counts`
- **Auth**: Authenticated (Management gets org-wide pending releases, eligible `READY_TO_ASSIGN` pool count, and `PENDING_MANAGEMENT` transfers; Employee gets their own open releases and `PENDING_RECIPIENT` incoming transfers).
- **Response (`200`)**:
```json
{
  "ok": true,
  "data": {
    "pending_releases": 2,
    "ready_to_assign": 3,
    "pending_transfers": 1
  }
}
```

### `GET /release-reasons`
- **Query**: `?include_inactive=1` (Management only).
- **Response (`200`)**: Array of `ReleaseReasonRecord` (`id`, `label`, `is_system_default`, `is_active`, `created_at`).

### `POST /release-reasons` (Management + CSRF)
- **Body**: `{ "label": "Customer Relocated Outside Territory" }`
- **Response (`201`)**: Created `ReleaseReasonRecord`. `409 DUPLICATE_REASON` if duplicate label in org.

### `PATCH /release-reasons/{id}` (Management + CSRF)
- **Body**: `{ "label"?: string, "is_active"?: boolean }`

---

## 2. Release Requests & Approval State Machine

### `GET /releases`
- **Auth**: `MANAGEMENT` (all org requests; filters `client_id`, `executive_id`, `reason`, `status=OPEN|PENDING|NEEDS_CLARIFICATION|APPROVED|REJECTED|WITHDRAWN`, `case_id`, `q`, `page`, `per_page`) or `EMPLOYEE` (own requests only).

### `GET /releases/{id}`
- **Response (`200`)**: `{ request, ownership_history, feedback_history, payment_summary, events }` containing all Section 10 inspection fields.

### `POST /releases` (Authenticated + CSRF + `Idempotency-Key`)
- **Body**:
```json
{
  "case_ids": [101, 102],
  "release_reason_id": 1,
  "remarks": "Verified neighbour confirmation; customer absconding.",
  "last_action_feedback": "Field visit completed; premise locked."
}
```
- **Rules**: Every case must belong to `auth.user.id`, be `ACTIVE`, unlocked, not `CONFIRMED_SETTLED`, and not in a pending transfer. Sets `cases.case_status = 'RELEASE_REQUESTED'` while keeping `current_owner_id` unchanged.

### `POST /releases/{id}/approve` & `POST /releases/bulk-approve` (Management + CSRF + `Idempotency-Key`)
- **Single Body**: `{ "decision_reason"?: string }`
- **Bulk Body**: `{ "request_ids": [1, 2], "decision_reason"?: string }`
- **Rules**:
  - Blocks self-approval (`403 SELF_APPROVAL_FORBIDDEN` if `requested_by === auth.user.id`).
  - Atomically closes open `case_ownership_history` interval (`released_at = UTC_NOW`, `release_reference = rr.id`), sets `cases.current_owner_id = NULL`, `cases.case_status = 'READY_TO_ASSIGN'`, increments `row_version`, and logs `RELEASE_REQUEST_APPROVED`.

### `POST /releases/{id}/reject` (Management + CSRF)
- **Body**: `{ "reason": "Re-verify alternate mobile and office address." }` (mandatory)
- **Effect**: Sets release status `REJECTED`, reverts `cases.case_status = 'ACTIVE'` preserving original `current_owner_id`.

### `POST /releases/{id}/clarify` (Management + CSRF)
- **Body**: `{ "message": "Attach latest neighbour contact check." }` (mandatory)
- **Effect**: Transitions `PENDING -> NEEDS_CLARIFICATION`.

### `POST /releases/{id}/reply` (Requesting Employee + CSRF)
- **Body**: `{ "reply": "Checked alternate mobile; switched off since 12 days." }` (mandatory)
- **Effect**: Transitions `NEEDS_CLARIFICATION -> PENDING`.

### `POST /releases/{id}/withdraw` (Requesting Employee + CSRF)
- **Effect**: Transitions `PENDING | NEEDS_CLARIFICATION -> WITHDRAWN`, reverts `cases.case_status = 'ACTIVE'`.

---

## 3. Ready-to-Assign Pool

### `GET /ready-to-assign` (Management)
- **Query**: `client_id`, `city`, `bucket`, `pos_min`, `pos_max`, `previous_owner_id`, `release_reason`, `released_from`, `released_to`, `q`, `page`, `per_page`.
- **Rules**: Returns strictly eligible `READY_TO_ASSIGN` cases (`is_locked = false`, `current_owner_id IS NULL`, `settlement_status != 'CONFIRMED_SETTLED'`, no open ownership interval, no pending release request), hydrated with `previous_owner_name`, `previous_assigned_at`, `release_reason`, `release_approved_at`, `days_in_pool`, and `meta.total_pos`.

---

## 4. Transfers & Direct Reassignment

### `GET /transfers/recipients` (Authenticated)
- Returns active `EMPLOYEE` colleagues (excluding caller) with `authorized_client_ids`.

### `GET /transfers`
- **Query**: `scope=incoming|outgoing|all` (`all` Management only), `status`, `case_id`, `page`, `per_page`.

### `POST /transfers` (Authenticated + CSRF + `Idempotency-Key`)
- **Body**: `{ "receiving_user_id": 2, "case_ids": [14, 15], "reason": "Pune territory balancing" }`
- **Rules**: Caller must own all selected unlocked `ACTIVE` cases; recipient must be active `EMPLOYEE` authorized for every involved client. Computes `requires_management_approval` from `clients.transfer_requires_management_approval`. Ownership does **not** change on creation (`PENDING_RECIPIENT`).

### `POST /transfers/{id}/accept` (Receiving Employee + CSRF)
- If `requires_management_approval = true`: transitions `PENDING_RECIPIENT -> PENDING_MANAGEMENT`.
- If `requires_management_approval = false`: performs atomic batch validation; if any item is ineligible returns `409 TRANSFER_ITEMS_INELIGIBLE` with `fields.ineligible_agreements`; otherwise closes prior ownership intervals and opens `TRANSFER_ACCEPTED` intervals (`ACCEPTED`).

### `POST /transfers/{id}/approve` (Management + CSRF)
- Validates `PENDING_MANAGEMENT` batch atomically (`409 TRANSFER_ITEMS_INELIGIBLE` if any item changed/locked/settled); moves ownership atomically (`APPROVED`).

### `POST /transfers/{id}/reject` (Recipient on `PENDING_RECIPIENT` or Management + CSRF)
- **Body**: `{ "reason": "..." }` (mandatory) -> `REJECTED` with no ownership change.

### `POST /transfers/{id}/cancel` (Requesting Employee + CSRF)
- Cancels `PENDING_RECIPIENT` or `PENDING_MANAGEMENT` request -> `CANCELLED`.

### `POST /transfers/direct-reassign` (Management + CSRF + `Idempotency-Key`)
- **Body**: `{ "target_user_id": 3, "case_ids": [21], "reason": "Urgent coverage reassignment" }`
- Bypasses employee acceptance, closes any open ownership interval, and creates a `MANAGEMENT_REASSIGN` interval immediately.
