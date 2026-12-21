-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 006_phase6_rollback.sql
-- Target: MySQL 8.0+ / MariaDB 10.6+ (Hostinger Shared Hosting Compatible)
-- Phase 6: Rollback Management (Dedicated Post-Settlement Exception Workflow)
-- Rules:
--   - Rollback applies strictly to ALREADY_PAID (CONFIRMED_SETTLED) cases
--   - Original executive, ownership history, payment attribution, amount,
--     and payment type are snapshotted & NEVER overwritten by rollback
--   - Rollback cases stay excluded from ordinary active executive workload
--   - Financial reversals remain separate linked transactions (payment_reversals)
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------------------------------------------------------
-- 1. Rollback Cases (Canonical Rollback Exception Workflow Record)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rollback_cases (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  cycle_no INT UNSIGNED NOT NULL DEFAULT 1,
  rollback_code VARCHAR(80) NOT NULL,
  -- Immutable Original Credit Snapshot (Never modified by rollback actions)
  original_owner_id BIGINT UNSIGNED NULL,
  original_ownership_history_id BIGINT UNSIGNED NULL,
  original_payment_transaction_id BIGINT UNSIGNED NULL,
  original_payment_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  original_payment_type VARCHAR(20) NOT NULL DEFAULT 'DAC',
  original_credit_snapshot_json JSON NOT NULL,
  -- Active Rollback Assignment & Lifecycle
  rollback_status ENUM(
    'ROLLBACK_ASSIGNED',
    'IN_PROGRESS',
    'ESCALATED',
    'ROLLBACK_CLOSED'
  ) NOT NULL DEFAULT 'ROLLBACK_ASSIGNED',
  current_rollback_executive_id BIGINT UNSIGNED NULL,
  rollback_assigned_at DATETIME(6) NOT NULL,
  rollback_closed_at DATETIME(6) NULL,
  rollback_remarks TEXT NOT NULL,
  closure_outcome ENUM(
    'RECOVERED',
    'VALIDATED_NO_RECOVERY',
    'REVERSAL_TRIGGERED',
    'CLOSED_OTHER'
  ) NULL,
  closure_notes TEXT NULL,
  assigned_by BIGINT UNSIGNED NOT NULL,
  closed_by BIGINT UNSIGNED NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_rb_org_code (organization_id, rollback_code),
  KEY idx_rb_org_status (organization_id, rollback_status, is_active),
  KEY idx_rb_exec (organization_id, current_rollback_executive_id, rollback_status),
  KEY idx_rb_case (case_id, cycle_no),
  CONSTRAINT fk_rb_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_rb_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rb_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rb_orig_owner FOREIGN KEY (original_owner_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_rb_orig_oh FOREIGN KEY (original_ownership_history_id) REFERENCES case_ownership_history(id) ON DELETE SET NULL,
  CONSTRAINT fk_rb_orig_pt FOREIGN KEY (original_payment_transaction_id) REFERENCES payment_transactions(id) ON DELETE SET NULL,
  CONSTRAINT fk_rb_exec FOREIGN KEY (current_rollback_executive_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_rb_assigned_by FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rb_closed_by FOREIGN KEY (closed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 2. Rollback Assignments (Dedicated Executive Intervals; Isolated from Active Workload)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rollback_assignments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  rollback_case_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  rollback_executive_id BIGINT UNSIGNED NOT NULL,
  assigned_by BIGINT UNSIGNED NOT NULL,
  assigned_at DATETIME(6) NOT NULL,
  released_at DATETIME(6) NULL,
  remarks VARCHAR(500) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_rba_rb_active (rollback_case_id, is_active),
  KEY idx_rba_exec (organization_id, rollback_executive_id, is_active),
  CONSTRAINT chk_rba_interval CHECK (released_at IS NULL OR released_at >= assigned_at),
  CONSTRAINT fk_rba_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_rba_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rba_rb FOREIGN KEY (rollback_case_id) REFERENCES rollback_cases(id) ON DELETE CASCADE,
  CONSTRAINT fk_rba_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rba_exec FOREIGN KEY (rollback_executive_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rba_by FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 3. Rollback History (Append-Only Event Timeline)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rollback_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  rollback_case_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  event_type ENUM(
    'ROLLBACK_ASSIGNED',
    'ROLLBACK_REASSIGNED',
    'STATUS_UPDATED',
    'REMARK_ADDED',
    'REVERSAL_LINKED',
    'ROLLBACK_CLOSED'
  ) NOT NULL,
  from_status VARCHAR(40) NULL,
  to_status VARCHAR(40) NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  remarks TEXT NOT NULL,
  metadata_json JSON NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_rbh_rb_time (rollback_case_id, created_at),
  KEY idx_rbh_org (organization_id, created_at),
  CONSTRAINT fk_rbh_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_rbh_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rbh_rb FOREIGN KEY (rollback_case_id) REFERENCES rollback_cases(id) ON DELETE CASCADE,
  CONSTRAINT fk_rbh_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rbh_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
