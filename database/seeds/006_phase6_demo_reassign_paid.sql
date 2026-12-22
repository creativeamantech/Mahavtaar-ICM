-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Seed: 006_phase6_demo_reassign_paid.sql
-- Purpose: Synthetic demo Paid-case reassignment for clearly labelled Demo Organization
-- Rules:
--   - Original executive, ownership interval, and DAC/ECS/SPECIAL credit remain unchanged
--   - Reassignment closes prior interval (if open) and opens a new REASSIGN_PAID_CASE interval
--   - Future DAC payment after reassigned_at attributes to the new owner via timestamp interval
--   - Does NOT automatically change settlement_status or reopen CONFIRMED_SETTLED cases
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

SET @demo_org_id = 1;
SET @mgmt_id = (SELECT id FROM users WHERE organization_id = @demo_org_id AND role_id = (SELECT id FROM roles WHERE code = 'MANAGEMENT') LIMIT 1);
SET @rahul_id = (SELECT id FROM users WHERE organization_id = @demo_org_id AND employee_code = 'EMP-DEMO-01' LIMIT 1);

SET @settled_case_id = (
  SELECT id FROM cases
  WHERE organization_id = @demo_org_id AND case_status = 'ALREADY_PAID' AND settlement_status = 'CONFIRMED_SETTLED'
  ORDER BY id ASC LIMIT 1
);

SET @settled_client_id = (SELECT client_id FROM cases WHERE id = @settled_case_id LIMIT 1);
SET @settled_agreement_id = (SELECT agreement_id FROM cases WHERE id = @settled_case_id LIMIT 1);

SET @prev_oh_id = (
  SELECT id FROM case_ownership_history
  WHERE case_id = @settled_case_id
  ORDER BY assigned_at DESC LIMIT 1
);
SET @prev_owner_id = (SELECT owner_id FROM case_ownership_history WHERE id = @prev_oh_id LIMIT 1);
SET @target_exec_id = COALESCE(@rahul_id, @prev_owner_id);

-- Close open ownership interval if still open
UPDATE case_ownership_history
SET released_at = '2026-12-18 10:30:00.000000'
WHERE case_id = @settled_case_id AND released_at IS NULL;

-- Create new REASSIGN_PAID_CASE interval without altering settlement_status or case_status
INSERT INTO case_ownership_history (
  organization_id, client_id, case_id, owner_id, assigned_at, released_at,
  assignment_type, assigned_by
)
SELECT
  @demo_org_id, @settled_client_id, @settled_case_id, @target_exec_id,
  '2026-12-18 10:30:00.000000', NULL, 'REASSIGN_PAID_CASE', @mgmt_id
WHERE @settled_case_id IS NOT NULL
  AND @target_exec_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM paid_case_reassignments WHERE organization_id = @demo_org_id AND reassignment_code = 'REAS-DEMO-0001'
  );

SET @new_oh_id = (
  SELECT id FROM case_ownership_history
  WHERE case_id = @settled_case_id AND released_at IS NULL
  ORDER BY assigned_at DESC LIMIT 1
);

INSERT INTO paid_case_reassignments (
  reassignment_code, organization_id, client_id, case_id, agreement_id,
  previous_executive_id, new_executive_id, reassigned_by, reassigned_at,
  reason, previous_ownership_history_id, new_ownership_history_id,
  settlement_status_snapshot, case_status_snapshot
)
SELECT
  'REAS-DEMO-0001', @demo_org_id, @settled_client_id, @settled_case_id, @settled_agreement_id,
  @prev_owner_id, @target_exec_id, @mgmt_id, '2026-12-18 10:30:00.000000',
  'Post-settlement short interest & fee recovery assigned while preserving original DAC credit.',
  @prev_oh_id, @new_oh_id, 'CONFIRMED_SETTLED', 'ALREADY_PAID'
WHERE @settled_case_id IS NOT NULL
  AND @new_oh_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM paid_case_reassignments WHERE organization_id = @demo_org_id AND reassignment_code = 'REAS-DEMO-0001'
  );

UPDATE cases
SET current_owner_id = @target_exec_id, row_version = row_version + 1
WHERE id = @settled_case_id AND @new_oh_id IS NOT NULL;
