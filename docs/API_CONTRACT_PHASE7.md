# Phase 7 API Contract — Management Dashboard, Intelligence & 25 Collection Reports

All endpoints are prefixed with `/api/v1` and return the standard JSON envelope:

```json
{
  "ok": true,
  "data": {},
  "meta": {},
  "request_id": "req_..."
}
```

Decimal money values are serialized as exact fixed-precision strings (`"123456.78"`). Timestamps are stored in UTC (`YYYY-MM-DDTHH:MM:SSZ`) and formatted in `Asia/Kolkata` (IST) on the UI. `DAC`, `ECS`, and `SPECIAL` metrics are always returned as separate fields and never summed together.

---

## 1. `GET /api/v1/dashboard/management`
- **Role**: `MANAGEMENT` (`403 FORBIDDEN_ROLE` for `EMPLOYEE`)
- **Query Params**:
  - `client_id` (optional, must be in `authorizedClientIds`)
  - `assignment_state`: `ALL | ASSIGNED | UNASSIGNED`
  - `bucket` (optional)
  - `city` (optional)
  - `executive_id` (optional — honored **only** when `assignment_state=ASSIGNED`)
  - `payment_state`: `ALL | PAID | UNPAID | PENDING_UNKNOWN`
  - `date_from`, `date_to` (`YYYY-MM-DD` IST window for payment totals)
  - `drill_level`: `AUTO | ASSIGNMENT | BUCKET | CITY | EXECUTIVE | PAYMENT_STATE | AGREEMENTS`
  - `target_month`: `YYYY-MM` (IST month for active monthly target evaluations & DRR)
- **Response `data`**:
  - `kpis`: Portfolio & Collection KPI metrics (`total_cases`, `total_pos`, `assigned_cases`, `assigned_pos`, `unassigned_cases`, `unassigned_pos`, `paid_cases`, `paid_pos`, `unpaid_cases`, `unpaid_pos`, `pending_unknown_cases`, `pending_settlement_review_cases`, `pending_settlement_review_pos`, `pending_payment_decisions_count`, `ready_to_assign_cases`, `ready_to_assign_pos`, `release_requests_count`, `release_requested_cases`, `release_requested_pos`, `reassigned_paid_cases`, `reassigned_paid_pos`, `post_reassign_dac_collection`, `total_dac_collection`, `dac_paid_count`, `total_ecs_collection`, `ecs_paid_count`, `total_special_collection`, `special_paid_count`).
  - `facets`: `{ buckets, cities, executives, executive_selector_visible }` (`executive_selector_visible` is `false` unless `assignment_state=ASSIGNED`).
  - `hierarchy`: `{ level, rows }` matching the strict drill path `ASSIGNMENT -> BUCKET -> CITY -> EXECUTIVE -> PAYMENT_STATE -> AGREEMENTS`.
  - `charts`: `{ workload_by_executive, unpaid_pos_by_city, allocation_gap_by_bucket, ready_to_assign_ageing }`.
  - `reconciliation`: Section 33.11 verification summary (`is_reconciled`, `pos_unique_verified`, `dac_ecs_special_isolated`, `discrepancies`).
  - `banking_summary`, `active_targets`, `city_performance` (sorted DESC by loan count), `team_performance`, `bucket_performance`, `shortfall_cases`.
  - `generated_at_utc`.

---

## 2. `POST /api/v1/dashboard/reconcile`
- **Role**: `MANAGEMENT` (`403 FORBIDDEN_ROLE` for `EMPLOYEE`)
- **Headers**: `X-CSRF-Token`, optional `Idempotency-Key`
- **Body**: `{ "client_id"?: number }`
- **Behavior**: Runs Section 33.11 portfolio & financial invariants across unique cases and payment ledgers, writes `dashboard_reconciliation_logs` + `audit_logs` (`DASHBOARD_RECONCILED`), and returns `ReconciliationSummary`.

---

## 3. `GET /api/v1/dashboard/employee`
- **Role**: Authenticated (`EMPLOYEE` or `MANAGEMENT` viewing own executive queue)
- **Response `data`**:
  - `active_cases`, `active_pos`, `zero_feedback_cases`
  - `dac_collection`, `dac_count`
  - `ecs_collection`, `ecs_count`
  - `special_collection`, `special_count`
  - `pending_release_requests`, `incoming_transfer_requests`, `reassigned_paid_cases`, `reassigned_paid_pos`
  - `bucket_breakdown`: `Array<{ bucket, case_count, total_pos }>`

---

## 4. `GET /api/v1/intelligence`
- **Role**: `MANAGEMENT` (`403 FORBIDDEN_ROLE` for `EMPLOYEE`)
- **Query Params**: `client_id` (optional)
- **Response `data`**: `{ insights: IntelligenceInsight[], generated_at_utc: string }`
  - Categories: `VERIFIED_FACT | CALCULATED_INDICATOR | SUGGESTED_ACTION | INCOMPLETE_DATA`
  - Each insight contains live `supporting_count`, `supporting_pos`, `supporting_cases` (with `case_id`, `agreement_id`, `metric_detail`), `methodology_note`, `drill_to`, and explicit `suggested_action_note` for advisory items.

---

## 5. Collection Reports Hub (`28` Reports — Section 18 + Reassign Paid Cases + EMI & DRR)

### `GET /api/v1/reports/catalog`
- **Role**: `MANAGEMENT`
- **Response `data`**: 28 `ReportCatalogItem` definitions grouped across `Portfolio & Allocation`, `Collections & Attribution`, `Workflows, Ageing & Exceptions`, and `Governance & Exports`.

### `GET /api/v1/reports/{reportKey}`
- **Role**: `MANAGEMENT`
- **Query Params**: `client_id`, `bucket`, `city`, `date_from`, `date_to`, `q`, `page`, `per_page`
- **Response `data`**: `{ report, columns, rows, summary, chart }` with pagination `meta: { page, per_page, total }`.
- **Supported `reportKey` values (28)**:
  1. `city_case_allocation`
  2. `bucket_case_allocation`
  3. `executive_case_allocation`
  4. `city_dac_collection`
  5. `bucket_dac_collection`
  6. `executive_dac_collection`
  7. `employee_city_collection`
  8. `employee_bucket_collection`
  9. `city_bucket_collection`
  10. `ecs_city_bucket`
  11. `special_city_bucket`
  12. `unpaid_city_bucket`
  13. `paid_city_bucket`
  14. `reassigned_paid_cases`
  15. `reassignment_history`
  16. `new_dac_after_reassignment`
  17. `executive_historical_attribution`
  18. `released_by_executive`
  19. `ready_to_assign_ageing`
  20. `ownership_duration`
  21. `transfer_history`
  22. `payment_attribution_history`
  23. `allocation_performance`
  24. `executive_workload_comparison`
  25. `allocation_gap_analysis`
  26. `city_emi_performance`
  27. `emi_shortfall_analysis`
  28. `target_drr_tracker`

### `GET /api/v1/reports/{reportKey}/export`
- **Role**: `MANAGEMENT`
- **Behavior**: Streams UTF-8 CSV matching current report columns & filters, and writes `export_logs` + `audit_logs` (`REPORT_EXPORTED`).

---

## 6. Per-Client Bucket Rules & Monthly Targets CRUD
- `GET /api/v1/clients/{id}/bucket-rules` (`MANAGEMENT`): Returns ordered `client_bucket_rules` seeded with IDFC defaults (`B0=1..B5=6, B6+=6, RECOVERY=1, CROSS_SELL=1`).
- `PUT /api/v1/clients/{id}/bucket-rules` (`MANAGEMENT`, CSRF): Updates rules and writes `CLIENT_BUCKET_RULES_UPDATED` audit record.
- `GET /api/v1/targets` (`MANAGEMENT`): Lists monthly collection targets with IST `remaining_days`.
- `POST /api/v1/targets`, `PATCH /api/v1/targets/{id}`, `DELETE /api/v1/targets/{id}` (`MANAGEMENT`, CSRF): Manages multiple monthly target milestones (`target_percentage`, `start_date`, `end_date`, `target_scope`) and audits every change.
