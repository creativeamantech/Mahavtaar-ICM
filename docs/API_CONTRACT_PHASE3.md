# Mahavtaar Intelligent Case Manager — API Contract (Phase 3: Smart Distribution Engine & Bulk Assignment)

All endpoints live under `/api/v1` and strictly require an authenticated `MANAGEMENT` session (plus `X-CSRF-Token` for state-changing `POST`/`DELETE` requests). `EMPLOYEE` callers receive `403 FORBIDDEN_ROLE`.

---

## 1. Preview Smart Distribution Engine
`POST /api/v1/allocations/preview`

Simulates one of the **12 Smart Distribution Engine methods** (`EQUAL`, `ROUND_ROBIN`, `ABC_RATIO`, `LOWER_MIDDLE_UPPER`, `POS_BALANCED`, `WEIGHTED`, `RANDOM_SHUFFLE`, `BUCKET_WISE`, `CITY_WISE`, `CAPACITY_BASED`, `CUSTOM`, `HYBRID`), validates executive capacity & client authorization, computes imbalance metrics (`Spread Max−Min` and `CV %`), persists a `PREVIEWED` batch snapshot with `row_version` values, and returns an HMAC `preview_token`.

### Request
```json
{
  "method_code": "POS_BALANCED",
  "case_ids": [1, 2, 3, 4],
  "executive_ids": [2, 3],
  "client_id": 1,
  "strategy_id": null,
  "config": {
    "include_existing_workload": true,
    "count_tolerance_pct": 25,
    "allow_reassign_existing": false,
    "allow_capacity_override": false
  },
  "filters": {
    "assignment_state": "UNASSIGNED"
  }
}
```

### Method-Specific `config` Fields
| Method | Config Fields | Validation Rules |
|---|---|---|
| `EQUAL`, `ROUND_ROBIN` | `start_executive_id?: number` | Optional rotation start executive |
| `ABC_RATIO` | `ratios: Record<userId, number>` | Sum across selected executives must equal `100.00` (`422 INVALID_RATIO_SUM`) |
| `LOWER_MIDDLE_UPPER` | `lmu_metric`, `lmu_mode` (`QUANTILE` \| `VALUE_RANGE`), `lmu_keep_ties_together`, `lmu_threshold_low`, `lmu_threshold_mid`, `lmu_tier_executives` | For `VALUE_RANGE`, `low < mid` (`422 INVALID_THRESHOLDS`) |
| `POS_BALANCED` | `include_existing_workload: boolean`, `count_tolerance_pct: number` | LPT greedy + up to 2,000 bounded pairwise swaps |
| `WEIGHTED` | `weights: Record<userId, number>` | Hamilton largest-remainder shares |
| `RANDOM_SHUFFLE` | `seed_hex?: string` | 16–64 hex chars (generated via CSPRNG if omitted); SHA-256 counter-mode Fisher-Yates |
| `BUCKET_WISE` | `within_bucket_mode` (`POS_BALANCED` \| `EQUAL`), `bucket_eligibilities` | Independent distribution per bucket |
| `CITY_WISE` | `city_eligibilities: Record<userId, string[]>` | Defaults to each executive's home `city` |
| `CAPACITY_BASED` | — | Selects executive with largest remaining case headroom |
| `CUSTOM` | `custom_mode` (`COUNT` \| `PERCENTAGE`), `custom_counts`, `ratios` | Percentage sum must equal `100.00` |
| `HYBRID` | `hybrid_rules: string[]`, `city_eligibilities`, `bucket_eligibilities` | Ordered pipeline (`GROUP_BY_BUCKET`, `FILTER_BY_CITY`, `FILTER_BY_BUCKET`, `BALANCE_POS`, `ENFORCE_CAPACITY`, `ROUND_ROBIN_FALLBACK`) |

### Response (`201 Created`)
```json
{
  "ok": true,
  "data": {
    "batch_id": 14,
    "preview_token": "8e31d9b7...",
    "seed_hex": "a91f44b2c7109d0e8f21b3a4c5d6e7f8",
    "total_selected_cases": 4,
    "total_selected_pos": "1245000.00",
    "allocated_cases_count": 4,
    "allocated_pos": "1245000.00",
    "executives": [
      {
        "user_id": 2,
        "full_name": "Rahul Verma",
        "employee_code": "EMP-DEMO-01",
        "city": "Indore",
        "current_cases": 5,
        "new_cases": 2,
        "projected_cases": 7,
        "max_cases": 150,
        "current_pos": "1820000.00",
        "new_pos": "622000.00",
        "projected_pos": "2442000.00",
        "max_pos": "50000000.00",
        "capacity_violated": false
      }
    ],
    "excluded": [],
    "unallocated": [],
    "has_capacity_violation": false,
    "imbalance_spread_pos": "1000.00",
    "imbalance_cv_pct": 0.04,
    "bucket_matrix": [{ "bucket": "B3", "count": 4, "pos": "1245000.00" }],
    "city_matrix": [{ "city": "Indore", "count": 4, "pos": "1245000.00" }],
    "lmu_breakdown": [],
    "sample_assignments": []
  }
}
```

---

## 2. Preview Bulk Upload / Bulk Paste Assignment
`POST /api/v1/allocations/bulk/preview`

Validates pasted or CSV/TSV-uploaded Agreement ID rows (optionally with per-row executive name/code/email or a single `default_executive_id`).

### Request
```json
{
  "source_mode": "BULK_PASTE",
  "file_name": null,
  "rows": [
    { "agreement_id": "180100731", "executive_identifier": "Rahul Verma" },
    { "agreement_id": "MISSING-999", "executive_identifier": "EMP-DEMO-02" }
  ],
  "default_executive_id": null,
  "allow_reassign_existing": false,
  "allow_capacity_override": false,
  "exclude_invalid_rows": false
}
```

### Validation Error Codes
- `INVALID_DATA`
- `DUPLICATE_AGREEMENT_ID`
- `AGREEMENT_NOT_FOUND`
- `EXECUTIVE_NOT_FOUND`
- `EXECUTIVE_INACTIVE`
- `EXECUTIVE_UNAUTHORIZED_CLIENT`
- `CASE_LOCKED`
- `CASE_SETTLED`
- `PENDING_RELEASE_REQUEST`
- `CASE_ALREADY_ASSIGNED`
- `CAPACITY_EXCEEDED`

### Response (`201 Created`)
```json
{
  "ok": true,
  "data": {
    "batch_id": 15,
    "preview_token": "54c19a...",
    "total_selected_cases": 2,
    "valid_cases_count": 1,
    "allocated_cases_count": 0,
    "allocated_pos": "0.00",
    "invalid_rows_count": 1,
    "can_commit": false,
    "executives": [],
    "errors": [
      {
        "row_number": 2,
        "agreement_id": "MISSING-999",
        "executive_identifier": "EMP-DEMO-02",
        "error_code": "AGREEMENT_NOT_FOUND",
        "error_message": "Agreement ID MISSING-999 does not exist."
      }
    ],
    "sample_assignments": []
  }
}
```
> When `exclude_invalid_rows: true` and `valid_cases_count > 0`, `allocated_cases_count` equals `valid_cases_count` and `can_commit: true`.

---

## 3. Atomic Commit Allocation Batch
`POST /api/v1/allocations/{batch_id}/commit`  
**Required Headers:** `X-CSRF-Token`, `Idempotency-Key`

Verifies HMAC `preview_token`, locks target rows (`FOR UPDATE` sorted by `case_id`), checks live `row_version` against preview (`409 PREVIEW_STALE` with `fields.changed_agreement_ids` if any drifted), closes prior open `case_ownership_history` intervals, opens new `case_ownership_history` intervals (`released_at = NULL`), updates `cases.current_owner_id` & `row_version`, and logs `allocation_audit` + `audit_logs`.

### Request
```json
{
  "preview_token": "8e31d9b7...",
  "override_capacity_violations": false
}
```

### Response (`200 OK`)
```json
{
  "ok": true,
  "data": {
    "batch_id": 14,
    "status": "COMMITTED",
    "method_code": "POS_BALANCED",
    "source_mode": "ENGINE",
    "allocated_cases_count": 4,
    "allocated_pos": "1245000.00",
    "seed_hex": "a91f44b2c7109d0e8f21b3a4c5d6e7f8"
  }
}
```

---

## 4. History, Detail, CSV Downloads & Strategies
- `GET /api/v1/allocations?page=1&per_page=25` — Paginated allocation batch history.
- `GET /api/v1/allocations/{batch_id}` — Batch detail (`batch`, `executives`, `preview_results`, `errors`, `audit`).
- `GET /api/v1/allocations/{batch_id}/sheet` — Authenticated CSV stream (`allocation_sheet_batch_{id}.csv`).
- `GET /api/v1/allocations/{batch_id}/errors` — Authenticated CSV stream (`allocation_errors_batch_{id}.csv`).
- `GET /api/v1/allocations/bulk/template` — Bulk CSV upload template (`bulk_allocation_template.csv`).
- `GET /api/v1/allocation-strategies` — List saved + demo allocation strategies.
- `POST /api/v1/allocation-strategies` — Save reusable allocation strategy (`ALLOCATION_STRATEGY_SAVED`).
- `DELETE /api/v1/allocation-strategies/{id}` — Delete a saved strategy.
