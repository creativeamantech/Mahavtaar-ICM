-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Seed: 004_phase4_demo_releases_transfers.sql
-- Purpose: Seed default release reasons + synthetic Phase 4 demo release &
--          transfer requests for Demo Organization (id = 1) ONLY.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- 1. Default Release Reasons (Section 10) for Demo Organization (id = 1)
INSERT INTO release_reasons (organization_id, label, is_system_default, is_active, created_by)
VALUES
  (1, 'Customer not contactable', 1, 1, 1),
  (1, 'Wrong contact details', 1, 1, 1),
  (1, 'Customer shifted', 1, 1, 1),
  (1, 'Customer dispute', 1, 1, 1),
  (1, 'Dealer issue', 1, 1, 1),
  (1, 'Fraud concern', 1, 1, 1),
  (1, 'Customer unavailable', 1, 1, 1),
  (1, 'Repeated unsuccessful attempts', 1, 1, 1),
  (1, 'Other', 1, 1, 1)
ON DUPLICATE KEY UPDATE is_active = VALUES(is_active);

-- 2. Historical APPROVED release requests matching seeded READY_TO_ASSIGN demo cases
INSERT INTO release_requests (
  id, organization_id, client_id, case_id, requested_by, current_owner_id,
  release_reason_id, reason_text, remarks, last_action_feedback, status,
  decision_by, decision_reason, submitted_at, decided_at
)
SELECT
  100 + c.id,
  1,
  c.client_id,
  c.id,
  COALESCE(
    (SELECT oh.owner_id FROM case_ownership_history oh WHERE oh.case_id = c.id ORDER BY oh.id DESC LIMIT 1),
    2
  ),
  COALESCE(
    (SELECT oh.owner_id FROM case_ownership_history oh WHERE oh.case_id = c.id ORDER BY oh.id DESC LIMIT 1),
    2
  ),
  1,
  CASE MOD(c.id, 4)
    WHEN 0 THEN 'Customer shifted'
    WHEN 1 THEN 'Customer not contactable'
    WHEN 2 THEN 'Wrong contact details'
    ELSE 'Repeated unsuccessful attempts'
  END,
  'Field visit confirmed customer shifted from recorded address; returning to allocation pool.',
  COALESCE(c.last_feedback_text, 'NOT_REACHABLE: Multiple attempts logged'),
  'APPROVED',
  1,
  'Verified field remarks; moved to Ready-to-Assign pool.',
  '2026-12-07 09:00:00.000000',
  '2026-12-08 08:00:00.000000'
FROM cases c
WHERE c.organization_id = 1
  AND c.case_status = 'READY_TO_ASSIGN'
ON DUPLICATE KEY UPDATE status = VALUES(status);

-- 3. Pending Release Requests matching RELEASE_REQUESTED demo cases
INSERT INTO release_requests (
  organization_id, client_id, case_id, requested_by, current_owner_id,
  release_reason_id, reason_text, remarks, last_action_feedback, status,
  clarification_message, submitted_at
)
SELECT
  1,
  c.client_id,
  c.id,
  c.current_owner_id,
  c.current_owner_id,
  1,
  CASE MOD(c.id, 3)
    WHEN 0 THEN 'Customer shifted'
    WHEN 1 THEN 'Customer dispute'
    ELSE 'Customer not contactable'
  END,
  'Attempted 4 calls and 2 doorstep visits across different time slots with no response.',
  COALESCE(c.last_feedback_text, 'NOT_REACHABLE: Phone switched off'),
  IF(MOD(c.id, 5) = 0, 'NEEDS_CLARIFICATION', 'PENDING'),
  IF(MOD(c.id, 5) = 0, 'Please confirm whether neighbour verification or alternate reference number was checked.', NULL),
  '2026-12-18 10:30:00.000000'
FROM cases c
WHERE c.organization_id = 1
  AND c.case_status = 'RELEASE_REQUESTED'
  AND c.current_owner_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM release_requests rr WHERE rr.case_id = c.id AND rr.status IN ('PENDING', 'NEEDS_CLARIFICATION')
  );
