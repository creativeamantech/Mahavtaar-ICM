# Phase 1 API Contract (`/api/v1`)

All endpoints return the standard Section 31.2 JSON envelope and set an `X-Request-Id` response header.

- **Success Envelope:** `{ "ok": true, "data": <payload>, "meta": { "page": 1, "per_page": 25, "total": 100 } }` (`meta` included on paginated lists).
- **Error Envelope:** `{ "ok": false, "error": { "code": "ERROR_CODE", "message": "Human readable message", "fields": { "field": "message" }, "request_id": "req_..." } }`.
- **Auth & CSRF:** Sessions use `HttpOnly` cookie + optional `Authorization: Bearer <token>`. Mutating requests using cookie auth require `X-CSRF-Token`.
- **Idempotency:** `POST /clients` and `POST /users` accept `Idempotency-Key`.

---

## 1. Auth Endpoints (`/api/v1/auth`)

### `GET /api/v1/auth/setup-status`
Checks whether initial production Management admin claim is still open and whether a Demo organization is seeded.

**Response `200 OK`:**
```json
{
  "ok": true,
  "data": {
    "needs_first_admin": true,
    "demo_available": true
  }
}
```

### `POST /api/v1/auth/setup-admin`
Creates the first production organization and Management administrator (locked once one non-demo Management user exists).

**Request:**
```json
{
  "organization_name": "Mahavtaar Enterprises",
  "organization_code": "MAHAVTAAR_PROD",
  "full_name": "Vikram Jain",
  "email": "vikram@mahavtaar.in",
  "mobile_number": "9893011111",
  "password": "StrongPassword#2026"
}
```

**Response `201 Created`:**
```json
{
  "ok": true,
  "data": {
    "access_token": "8a4f...",
    "csrf_token": "3c91...",
    "expires_in_seconds": 28800,
    "user": {
      "id": 7,
      "employee_code": "MGT-001",
      "full_name": "Vikram Jain",
      "email": "vikram@mahavtaar.in",
      "role": "MANAGEMENT",
      "theme_preference": "system"
    },
    "organization": {
      "id": 2,
      "name": "Mahavtaar Enterprises",
      "code": "MAHAVTAAR_PROD",
      "brand_color": "#3730A3",
      "is_demo": false
    }
  }
}
```

### `POST /api/v1/auth/login`
Authenticates an active user with email and password.

**Request:**
```json
{
  "email": "vikram@mahavtaar.in",
  "password": "StrongPassword#2026"
}
```

**Response `200 OK`** (same structure as `setup-admin` plus `authorized_clients`).  
**Error `401 Unauthorized`:** `INVALID_CREDENTIALS` | **Error `403 Forbidden`:** `ACCOUNT_INACTIVE`.

### `POST /api/v1/auth/demo-login`
Enters the isolated Demo Organization (`is_demo = true`) as `MANAGEMENT` or `EMPLOYEE`.

**Request:** `{ "role": "MANAGEMENT" }` or `{ "role": "EMPLOYEE" }`

### `GET /api/v1/auth/me`
Returns current authenticated user, organization, CSRF token, and authorized clients.

### `POST /api/v1/auth/logout`
Revokes the active session in `user_sessions`, clears cookie, and writes `USER_LOGOUT` audit entry.

### `PATCH /api/v1/auth/preferences`
Persists `theme_preference` (`light` | `dark` | `system`) for the authenticated user.

---

## 2. Clients Endpoints (`/api/v1/clients`)

### `GET /api/v1/clients?page=1&per_page=25&q=&status=`
- **Management:** lists all clients in the organization.
- **Employee:** lists strictly clients present in `user_client_permissions`.

**Response `200 OK`:**
```json
{
  "ok": true,
  "data": [
    {
      "id": 1,
      "organization_id": 1,
      "name": "Demo Bank A",
      "code": "DEMO_BANK_A",
      "contact_name": "Suresh Kulkarni",
      "contact_email": "operations@demobanka.example",
      "contact_phone": "9820011001",
      "status": "ACTIVE",
      "transfer_requires_management_approval": false,
      "confirm_word_case_threshold": 100,
      "total_cases": 120,
      "total_pos": "18450200.00",
      "assigned_users_count": 4,
      "created_at": "2026-12-20T12:00:00.000Z",
      "updated_at": "2026-12-20T12:00:00.000Z"
    }
  ],
  "meta": { "page": 1, "per_page": 25, "total": 3 }
}
```

### `POST /api/v1/clients` (Management only, Idempotent)
**Request:**
```json
{
  "name": "IDFC FIRST Bank",
  "code": "IDFC_FIRST",
  "contact_name": "Anil Kapoor",
  "contact_email": "collections@idfc.example",
  "contact_phone": "9820012345",
  "transfer_requires_management_approval": false
}
```
**Errors:** `403 FORBIDDEN_ROLE`, `409 DUPLICATE_CLIENT_CODE`, `422 VALIDATION_ERROR`.

### `PATCH /api/v1/clients/{id}` (Management only)
Updates client metadata, status (`ACTIVE`/`INACTIVE`), or `transfer_requires_management_approval`. Audited with before/after JSON.

---

## 3. Users / Employees Endpoints (`/api/v1/users`)

All `/api/v1/users*` endpoints require `MANAGEMENT` role (`403 FORBIDDEN_ROLE` otherwise).

### `GET /api/v1/users?page=1&per_page=25&q=&role=&status=&city=`
Returns paginated users with capacity settings (`max_active_cases`, `max_active_pos`, `allocation_weight`), active case/POS counts, and `authorized_clients`.

### `POST /api/v1/users` (Management only, Idempotent)
Creates a `MANAGEMENT` or `EMPLOYEE` account (Team Leader role rejected with `422 VALIDATION_ERROR`), sets capacity settings, and assigns `client_ids` in `user_client_permissions`.

**Request:**
```json
{
  "employee_code": "EMP-105",
  "full_name": "Neha Singh",
  "email": "neha.singh@mahavtaar.in",
  "mobile_number": "9893055555",
  "city": "Indore",
  "role": "EMPLOYEE",
  "password": "TempPassword#2026",
  "max_active_cases": 50,
  "max_active_pos": "15000000.00",
  "allocation_weight": "1.2500",
  "client_ids": [1, 2]
}
```

### `PATCH /api/v1/users/{id}` (Management only)
Updates profile, role (`MANAGEMENT` | `EMPLOYEE`), capacity/weight settings, and client scope permissions inside a transaction.

### `POST /api/v1/users/{id}/deactivate` (Management only)
Safely deactivates a user. If the user holds active cases (`active_cases_count > 0`), requires `active_cases_handling`:
- `"REASSIGN"` + valid active `reassign_to_user_id`
- `"RELEASE_TO_POOL"`

**Request:**
```json
{
  "active_cases_handling": "REASSIGN",
  "reassign_to_user_id": 3
}
```
**Errors:** `409 ACTIVE_CASES_REQUIRE_HANDLING`, `422 CANNOT_DEACTIVATE_SELF`, `422 INVALID_REASSIGN_TARGET`.

### `POST /api/v1/users/{id}/activate` (Management only)
Reactivates an `INACTIVE` user account and logs `USER_ACTIVATED` audit entry.
