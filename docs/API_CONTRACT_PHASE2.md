# Phase 2 API Contract (`/api/v1`)

All endpoints share the Phase 1 Section 31.2 JSON envelope, UTC timestamps, `DECIMAL(14,2)` string money values, and server-side RBAC/client-scope checks.

---

## 1. Case Register & 360° Case Drawer (`/api/v1/cases`)

### `GET /api/v1/cases`
Lists canonical loan accounts.
- **Management:** All cases in organization (optional filters: `client_id`, `owner_id`, `assignment_state=ASSIGNED|UNASSIGNED`, `case_status`, `bucket`, `city`, `pos_min`, `pos_max`, `emi_min`, `emi_max`, `q`, `sort`, `order=asc|desc`, `page`, `per_page`).
- **Employee:** Strictly scoped to `current_owner_id = authenticated user.id` and `authorized_client_ids`.

**Response `200 OK`:**
```json
{
  "ok": true,
  "data": [
    {
      "id": 1,
      "client_id": 1,
      "client_name": "HDFC Bank Auto Loans",
      "client_code": "HDFC_AUTO",
      "agreement_id": "187329802",
      "customer_name": "Ravi Kumar 1",
      "mobile_number": "9826011001",
      "city": "Indore",
      "bucket": "B2",
      "emi_amount": "12500.00",
      "principal_outstanding": "348500.00",
      "approximate_foreclosure_amount": "362440.00",
      "current_owner_id": 2,
      "owner_name": "Rahul Verma",
      "owner_code": "EMP-101",
      "assigned_at": "2026-06-05T08:30:00.000Z",
      "case_status": "ACTIVE",
      "settlement_status": "UNSETTLED",
      "is_locked": false,
      "last_feedback_text": "PROMISE_TO_PAY: Will pay before 10th",
      "last_feedback_at": "2026-06-12T10:15:00.000Z",
      "row_version": 1
    }
  ],
  "meta": {
    "page": 1,
    "per_page": 25,
    "total": 180,
    "total_pos": "54230000.00"
  }
}
```
> **Financial Integrity:** `meta.total_pos` is computed strictly over unique matching `cases` rows (never across payment joins).

### `GET /api/v1/cases/facets`
Returns dynamic `buckets`, `cities`, and (for Management) `owners` derived from actual database rows in the user's scope.

### `GET /api/v1/cases/export`
Streams an RFC-4180 CSV export for current filters (and optional comma-separated `ids=1,2,3`), writing to `export_logs` and `audit_logs` (`CASES_EXPORTED`).

### `GET /api/v1/cases/{id}`
Returns full 360° drawer payload (`case`, `ownership_history` half-open intervals `[assigned_at, released_at)`, `attribute_history` for Management, `feedback`, `notes` filtered by `visibility` for Employee, `audit_logs` for Management).
Returns `403 FORBIDDEN_CASE_ACCESS` if an Employee requests a case they do not currently own.

### `POST /api/v1/cases/{id}/feedback`
Records customer contact outcome (`CONTACTED`, `NOT_REACHABLE`, `WRONG_NUMBER`, `PROMISE_TO_PAY`, `DISPUTE`, `REFUSED`, `OTHER`), updates `last_feedback_text` & `last_feedback_at`, and appends `CASE_FEEDBACK_ADDED` audit log.

### `POST /api/v1/cases/{id}/notes`
Adds an internal note (`ALL_AUTHORIZED` or Management-only `MANAGEMENT_ONLY`) and appends `CASE_NOTE_ADDED` audit log.

### `POST /api/v1/cases/{id}/lock` & `POST /api/v1/cases/{id}/unlock`
Management-only endpoints to lock/unlock cases against allocation or release, incrementing `row_version` and writing `CASE_LOCKED` / `CASE_UNLOCKED` audit logs.

---

## 2. Master Allocation Import (`/api/v1/imports`)

All endpoints require `MANAGEMENT` role.

- `GET /api/v1/imports`: Paginated import batch history.
- `GET /api/v1/imports/template`: Downloads sample Master Allocation CSV template.
- `POST /api/v1/imports/master/upload`: Accepts `{ client_id, file_name, rows, allow_duplicate_file?, duplicate_override_reason? }`. Checks SHA-256 `file_hash` per `(organization_id, client_id)` and returns `409 DUPLICATE_FILE_DETECTED` unless override reason is supplied.
- `POST /api/v1/imports/{id}/validate`: Accepts `{ mapping }` column map, validates every row, computes `INSERT` / `UPDATE` (with `diff_json`) / `SKIP_UNCHANGED` / `DUPLICATE` / `ERROR` counts, and returns preview payload.
- `GET /api/v1/imports/{id}`: Returns batch summary, sample changes, and validation errors.
- `GET /api/v1/imports/{id}/errors`: Streams CSV report of invalid/duplicate rows.
- `POST /api/v1/imports/{id}/commit`: Requires `Idempotency-Key`. Accepts `{ skip_invalid_rows }`. Inserts new cases as `UNASSIGNED` and updates existing case attributes + appends `case_attributes_history` **without overwriting `current_owner_id`, `case_status`, or `case_ownership_history`**. Appends `MASTER_IMPORT_COMMITTED` audit log.

---

## 3. Saved Views & Global Search

- `GET /api/v1/saved-views?entity_type=cases`: Returns personal and shared Management views.
- `POST /api/v1/saved-views`: Saves named filter/sort configuration (`is_shared` allowed for Management).
- `DELETE /api/v1/saved-views/{id}`: Deletes saved view (owner or Management).
- `GET /api/v1/search?q=...`: Extended in Phase 2 to return matching `cases` (by `agreement_id`, `customer_name`, or `mobile_number`, strictly scoped by role and ownership) alongside `clients` and `users`.
