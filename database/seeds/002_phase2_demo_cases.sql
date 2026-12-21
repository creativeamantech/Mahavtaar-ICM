-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Seed: 002_phase2_demo_cases.sql
-- Purpose: Sample synthetic cases & ownership history for the Demo Organization
--          (organization_id = 1, is_demo = 1). Never used in production.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- Demo users are assumed seeded with IDs 1 (Management) and 2..5 (Employees)
INSERT INTO cases
  (id, organization_id, client_id, agreement_id, customer_name, mobile_number, city, bucket,
   emi_amount, principal_outstanding, approximate_foreclosure_amount, current_owner_id,
   case_status, settlement_status, is_locked, last_feedback_text, last_feedback_at, row_version)
VALUES
  (1, 1, 1, '187329802', 'Ravi Kumar 1', '9826011001', 'Indore', 'B2', 12500.00, 348500.00, 362440.00, 2, 'ACTIVE', 'UNSETTLED', 0, 'Promise to pay by 25th', '2026-12-18 10:15:00.000000', 2),
  (2, 1, 1, '178868190', 'Sunita Devi 2', '9826011002', 'Bhopal', 'B3', 18400.00, 512000.00, 532480.00, 3, 'ACTIVE', 'UNSETTLED', 0, 'Customer requested callback', '2026-12-17 09:00:00.000000', 1),
  (3, 1, 2, '184963696', 'Mohan Lal 3', '9826011003', 'Surat', 'B1', 8900.00, 145000.00, 150800.00, 4, 'ACTIVE', 'UNSETTLED', 0, 'Met at residence', '2026-12-16 14:20:00.000000', 1),
  (4, 1, 1, '191004512', 'Kavita Rao 4', '9826011004', 'Indore', 'B4', 24100.00, 782400.00, 813696.00, NULL, 'UNASSIGNED', 'UNSETTLED', 0, NULL, NULL, 1),
  (5, 1, 3, '192440881', 'Imran Khan 5', '9826011005', 'Anand', 'B5', 15200.00, 620000.00, 644800.00, NULL, 'READY_TO_ASSIGN', 'UNSETTLED', 0, 'Previous executive reported shifted', '2026-12-10 06:45:00.000000', 3)
ON DUPLICATE KEY UPDATE
  customer_name = VALUES(customer_name);

-- Half-open ownership history intervals [assigned_at, released_at)
INSERT IGNORE INTO case_ownership_history
  (id, organization_id, client_id, case_id, owner_id, assigned_at, released_at, assignment_type, assigned_by)
VALUES
  (1, 1, 1, 1, 3, '2026-10-01 04:30:00.000000', '2026-11-15 06:00:00.000000', 'INITIAL_ASSIGN', 1),
  (2, 1, 1, 1, 2, '2026-11-15 06:00:00.000000', NULL, 'MANAGEMENT_REASSIGN', 1),
  (3, 1, 1, 2, 3, '2026-11-01 05:00:00.000000', NULL, 'INITIAL_ASSIGN', 1),
  (4, 1, 2, 3, 4, '2026-11-20 07:30:00.000000', NULL, 'INITIAL_ASSIGN', 1),
  (5, 1, 3, 5, 5, '2026-10-12 04:00:00.000000', '2026-12-10 06:45:00.000000', 'INITIAL_ASSIGN', 1);
