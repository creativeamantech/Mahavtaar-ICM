-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 009_reassign_paid_cases.sql
-- Purpose: Remove legacy Rollback schema on existing databases & ensure
--          paid_case_reassignments table and clean ENUMs are in place.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- 1. Migrate any legacy rollback case statuses back to ALREADY_PAID
UPDATE cases
SET case_status = 'ALREADY_PAID'
WHERE case_status IN ('ROLLBACK_ASSIGNED', 'ROLLBACK_CLOSED');

UPDATE payment_transactions
SET attribution_status = 'ATTRIBUTED'
WHERE attribution_status = 'ATTRIBUTED_ROLLBACK';

UPDATE payment_attributions
SET attribution_status = 'ATTRIBUTED'
WHERE attribution_status = 'ATTRIBUTED_ROLLBACK';

UPDATE case_ownership_history
SET assignment_type = 'REASSIGN_PAID_CASE'
WHERE assignment_type = 'ROLLBACK_ASSIGN';

-- 2. Clean ENUMs to remove Rollback states completely
ALTER TABLE cases
  MODIFY COLUMN case_status ENUM(
    'UNASSIGNED',
    'ACTIVE',
    'RELEASE_REQUESTED',
    'READY_TO_ASSIGN',
    'ALREADY_PAID',
    'RESTRICTED'
  ) NOT NULL DEFAULT 'UNASSIGNED';

ALTER TABLE case_ownership_history
  MODIFY COLUMN assignment_type ENUM(
    'INITIAL_ASSIGN',
    'MANUAL_ASSIGN',
    'SMART_ALLOCATION',
    'BULK_EXCEL',
    'BULK_PASTE',
    'SHUFFLE_REDISTRIBUTION',
    'TRANSFER_ACCEPTED',
    'MANAGEMENT_REASSIGN',
    'REASSIGN_PAID_CASE'
  ) NOT NULL;

ALTER TABLE payment_transactions
  DROP COLUMN IF EXISTS is_rollback_payment,
  DROP COLUMN IF EXISTS rollback_case_id,
  MODIFY COLUMN attribution_status ENUM(
    'ATTRIBUTED',
    'ALREADY_PAID_NO_OWNER',
    'EXCEPTION_NO_OWNER',
    'EXCEPTION_AMBIGUOUS',
    'EXCEPTION_NO_TIMESTAMP',
    'MANUAL_RESOLVED'
  ) NOT NULL DEFAULT 'EXCEPTION_NO_TIMESTAMP';

ALTER TABLE payment_import_rows
  DROP COLUMN IF EXISTS is_rollback_payment,
  DROP COLUMN IF EXISTS rollback_case_id;

ALTER TABLE payment_attributions
  MODIFY COLUMN attribution_status ENUM(
    'ATTRIBUTED',
    'ALREADY_PAID_NO_OWNER',
    'EXCEPTION_NO_OWNER',
    'EXCEPTION_AMBIGUOUS',
    'EXCEPTION_NO_TIMESTAMP',
    'MANUAL_RESOLVED'
  ) NOT NULL;

-- 3. Drop all Rollback tables if they ever existed
DROP TABLE IF EXISTS rollback_history;
DROP TABLE IF EXISTS rollback_assignments;
DROP TABLE IF EXISTS rollback_cases;

-- 4. Ensure Reassign Paid Cases history table exists
CREATE TABLE IF NOT EXISTS paid_case_reassignments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  reassignment_code VARCHAR(80) NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  agreement_id VARCHAR(100) NOT NULL,
  previous_executive_id BIGINT UNSIGNED NULL,
  new_executive_id BIGINT UNSIGNED NOT NULL,
  reassigned_by BIGINT UNSIGNED NOT NULL,
  reassigned_at DATETIME(6) NOT NULL,
  reason TEXT NOT NULL,
  previous_ownership_history_id BIGINT UNSIGNED NULL,
  new_ownership_history_id BIGINT UNSIGNED NOT NULL,
  settlement_status_snapshot VARCHAR(40) NOT NULL,
  case_status_snapshot VARCHAR(40) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_pcr_org_code (organization_id, reassignment_code),
  KEY idx_pcr_org_time (organization_id, reassigned_at),
  KEY idx_pcr_case_time (case_id, reassigned_at),
  KEY idx_pcr_new_exec (organization_id, new_executive_id, reassigned_at),
  KEY idx_pcr_prev_exec (organization_id, previous_executive_id, reassigned_at),
  CONSTRAINT fk_pcr_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_pcr_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pcr_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pcr_prev_exec FOREIGN KEY (previous_executive_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_pcr_new_exec FOREIGN KEY (new_executive_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pcr_by FOREIGN KEY (reassigned_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pcr_prev_oh FOREIGN KEY (previous_ownership_history_id) REFERENCES case_ownership_history(id) ON DELETE SET NULL,
  CONSTRAINT fk_pcr_new_oh FOREIGN KEY (new_ownership_history_id) REFERENCES case_ownership_history(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
