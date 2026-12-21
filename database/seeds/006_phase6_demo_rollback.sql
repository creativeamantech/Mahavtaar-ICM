-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Seed: 006_phase6_demo_rollback.sql
-- Purpose: Synthetic demo rollback cases for clearly labelled Demo Organization
-- Rules:
--   - Original executive, ownership history, and DAC/ECS/SPECIAL credit remain unchanged
--   - Rollback cases are excluded from ordinary active workload
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- Pick an ALREADY_PAID demo case if present (from 005_phase5_demo_payments.sql) or create deterministic rollback audit rows
SET @demo_org_id = 1;
SET @mgmt_id = (SELECT id FROM users WHERE organization_id = @demo_org_id AND role_id = (SELECT id FROM roles WHERE code = 'MANAGEMENT') LIMIT 1);
SET @rahul_id = (SELECT id FROM users WHERE organization_id = @demo_org_id AND employee_code = 'EMP-DEMO-01' LIMIT 1);
SET @priya_id = (SELECT id FROM users WHERE organization_id = @demo_org_id AND employee_code = 'EMP-DEMO-02' LIMIT 1);

SET @settled_case_id = (
  SELECT id FROM cases
  WHERE organization_id = @demo_org_id AND case_status = 'ALREADY_PAID' AND settlement_status = 'CONFIRMED_SETTLED'
  ORDER BY id ASC LIMIT 1
);

SET @orig_oh_id = (
  SELECT id FROM case_ownership_history
  WHERE case_id = @settled_case_id
  ORDER BY assigned_at DESC LIMIT 1
);

SET @orig_owner_id = (
  SELECT owner_id FROM case_ownership_history WHERE id = @orig_oh_id LIMIT 1
);

SET @orig_tx_id = (
  SELECT id FROM payment_transactions
  WHERE case_id = @settled_case_id AND decision_status = 'PAID'
  ORDER BY payment_ts DESC LIMIT 1
);

SET @orig_amt = COALESCE((SELECT SUM(amount) FROM payment_transactions WHERE case_id = @settled_case_id AND decision_status = 'PAID'), 0.00);
SET @orig_type = COALESCE((SELECT payment_type FROM payment_transactions WHERE id = @orig_tx_id LIMIT 1), 'DAC');
SET @settled_client_id = (SELECT client_id FROM cases WHERE id = @settled_case_id LIMIT 1);

INSERT INTO rollback_cases (
  organization_id, client_id, case_id, cycle_no, rollback_code,
  original_owner_id, original_ownership_history_id, original_payment_transaction_id,
  original_payment_amount, original_payment_type, original_credit_snapshot_json,
  rollback_status, current_rollback_executive_id, rollback_assigned_at, rollback_remarks,
  assigned_by, is_active
)
SELECT
  @demo_org_id, @settled_client_id, @settled_case_id, 1, 'RB-DEMO-0001',
  @orig_owner_id, @orig_oh_id, @orig_tx_id,
  @orig_amt, @orig_type,
  JSON_OBJECT(
    'original_owner_id', @orig_owner_id,
    'original_ownership_history_id', @orig_oh_id,
    'original_payment_amount', @orig_amt,
    'original_payment_type', @orig_type,
    'note', 'Original collection credit remains unchanged during rollback'
  ),
  'ROLLBACK_ASSIGNED', COALESCE(@priya_id, @rahul_id), '2026-12-17 06:30:00.000000',
  'Post-settlement NOC verification: verify borrower clearance receipt and cheque realization confirmation.',
  @mgmt_id, 1
WHERE @settled_case_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM rollback_cases WHERE organization_id = @demo_org_id AND rollback_code = 'RB-DEMO-0001');

SET @rb_id = (SELECT id FROM rollback_cases WHERE organization_id = @demo_org_id AND rollback_code = 'RB-DEMO-0001' LIMIT 1);

INSERT INTO rollback_assignments (
  organization_id, client_id, rollback_case_id, case_id, rollback_executive_id,
  assigned_by, assigned_at, remarks, is_active
)
SELECT
  @demo_org_id, @settled_client_id, @rb_id, @settled_case_id, COALESCE(@priya_id, @rahul_id),
  @mgmt_id, '2026-12-17 06:30:00.000000',
  'Assigned for post-settlement document verification without altering original DAC credit.',
  1
WHERE @rb_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM rollback_assignments WHERE rollback_case_id = @rb_id);

INSERT INTO rollback_history (
  organization_id, client_id, rollback_case_id, case_id, event_type,
  from_status, to_status, actor_id, remarks, metadata_json, created_at
)
SELECT
  @demo_org_id, @settled_client_id, @rb_id, @settled_case_id, 'ROLLBACK_ASSIGNED',
  'ALREADY_PAID', 'ROLLBACK_ASSIGNED', @mgmt_id,
  'Post-settlement NOC verification: verify borrower clearance receipt and cheque realization confirmation.',
  JSON_OBJECT('rollback_executive_id', COALESCE(@priya_id, @rahul_id)),
  '2026-12-17 06:30:00.000000'
WHERE @rb_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM rollback_history WHERE rollback_case_id = @rb_id);

UPDATE cases
SET case_status = 'ROLLBACK_ASSIGNED', row_version = row_version + 1
WHERE id = @settled_case_id AND case_status = 'ALREADY_PAID' AND @rb_id IS NOT NULL;
