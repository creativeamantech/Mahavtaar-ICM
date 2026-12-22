-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Seed: 008_demo_emi_targets_rules.sql
-- Purpose: Clearly labelled Demo seed data for BCC Pending, Penal Pending,
--          IDFC Client Bucket EMI rules, and December Monthly Targets.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- 1. Populate realistic BCC Pending & Penal Pending on Demo cases and sync Approx Foreclosure
UPDATE cases
SET
  bcc_pending = ROUND(emi_amount * 0.12, 2),
  penal_pending = ROUND(principal_outstanding * 0.025, 2),
  approximate_foreclosure_amount = ROUND(principal_outstanding + ROUND(emi_amount * 0.12, 2) + ROUND(principal_outstanding * 0.025, 2), 2)
WHERE organization_id = 1 AND bcc_pending = 0.00 AND penal_pending = 0.00;

-- 2. Seed IDFC default bucket rules across active Demo clients
INSERT INTO client_bucket_rules (
  organization_id, client_id, bucket_code, display_label, required_emis,
  main_min_emis, team_min_emis, rollback_min_emis,
  main_allows_pos_clear, team_allows_pos_clear,
  main_rollback_allows_pos_clear, team_rollback_allows_pos_clear,
  settlement_counts_for_main, settlement_counts_for_team, rollback_excludes_settlement,
  foreclosure_counts_for_main, foreclosure_counts_for_team, is_active
)
SELECT
  c.organization_id,
  c.id,
  b.bucket_code,
  b.display_label,
  b.required_emis,
  1, 1, 2,
  1, 0,
  1, 0,
  1, 1, 1,
  1, 1, 1
FROM clients c
CROSS JOIN (
  SELECT 'B0' AS bucket_code, 'Bucket X / 0' AS display_label, 1 AS required_emis
  UNION ALL SELECT 'B1', 'Bucket 1', 2
  UNION ALL SELECT 'B2', 'Bucket 2', 3
  UNION ALL SELECT 'B3', 'Bucket 3', 4
  UNION ALL SELECT 'B4', 'Bucket 4', 5
  UNION ALL SELECT 'B5', 'Bucket 5', 6
  UNION ALL SELECT 'B6+', 'Bucket 6+', 6
  UNION ALL SELECT 'RECOVERY', 'Recovery Pool', 1
  UNION ALL SELECT 'CROSS_SELL', 'Cross-Sell Pool', 1
) b
WHERE c.organization_id = 1
ON DUPLICATE KEY UPDATE
  display_label = VALUES(display_label),
  required_emis = VALUES(required_emis);

-- 3. Seed 3 Demo Monthly Targets for December 2026
INSERT INTO monthly_collection_targets (
  organization_id, client_id, bucket_code, target_name, target_month,
  target_percentage, start_date, end_date, target_scope, is_active, created_by
)
VALUES
  (1, NULL, NULL, 'Mid-Month (10-15 Dec)', '2026-12', 40.00, '2026-12-01', '2026-12-15', 'BOTH', 1, 1),
  (1, NULL, NULL, '21 Dec Milestone', '2026-12', 60.00, '2026-12-01', '2026-12-21', 'BOTH', 1, 1),
  (1, NULL, NULL, 'Dec Month-End Target', '2026-12', 75.00, '2026-12-01', '2026-12-31', 'BOTH', 1, 1);
