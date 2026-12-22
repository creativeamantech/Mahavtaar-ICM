-- ============================================================================
-- Mahavtaar Intelligent Case Manager — Phase 8 Corrective Migration (M4 / C2 / R2-R5)
-- Applies canonical schema additions and payment credit/decision columns.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- 1. Support optional Paid/Unpaid decision column & rollback attribution at payment CSV upload (C2 / R3)
ALTER TABLE payment_import_rows
  ADD COLUMN IF NOT EXISTS raw_decision VARCHAR(24) NULL AFTER amount,
  ADD COLUMN IF NOT EXISTS is_rollback_payment TINYINT(1) NOT NULL DEFAULT 0 AFTER ownership_history_id,
  ADD COLUMN IF NOT EXISTS rollback_case_id BIGINT UNSIGNED NULL AFTER is_rollback_payment;

-- 2. Tag rollback payments & extend attribution statuses for R2/R3/R4
ALTER TABLE payment_transactions
  ADD COLUMN IF NOT EXISTS is_rollback_payment TINYINT(1) NOT NULL DEFAULT 0 AFTER ownership_history_id,
  ADD COLUMN IF NOT EXISTS rollback_case_id BIGINT UNSIGNED NULL AFTER is_rollback_payment,
  MODIFY COLUMN attribution_status ENUM(
    'ATTRIBUTED',
    'ATTRIBUTED_ROLLBACK',
    'ALREADY_PAID_NO_OWNER',
    'EXCEPTION_NO_OWNER',
    'EXCEPTION_AMBIGUOUS',
    'EXCEPTION_NO_TIMESTAMP',
    'MANUAL_RESOLVED'
  ) NOT NULL DEFAULT 'EXCEPTION_NO_TIMESTAMP',
  ADD INDEX IF NOT EXISTS idx_pay_tx_rollback (organization_id, is_rollback_payment, rollback_case_id);

ALTER TABLE payment_import_rows
  MODIFY COLUMN attribution_status VARCHAR(40) NULL;

ALTER TABLE payment_attributions
  MODIFY COLUMN attribution_status ENUM(
    'ATTRIBUTED',
    'ATTRIBUTED_ROLLBACK',
    'ALREADY_PAID_NO_OWNER',
    'EXCEPTION_NO_OWNER',
    'EXCEPTION_AMBIGUOUS',
    'EXCEPTION_NO_TIMESTAMP',
    'MANUAL_RESOLVED'
  ) NOT NULL;

-- 3. M4: release_request_cases junction table (mirrors transfer_request_items)
CREATE TABLE IF NOT EXISTS release_request_cases (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  release_request_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY uq_rel_req_case (release_request_id, case_id),
  KEY idx_rel_cases_org (organization_id, case_id),
  CONSTRAINT fk_rrc_req FOREIGN KEY (release_request_id) REFERENCES release_requests (id),
  CONSTRAINT fk_rrc_case FOREIGN KEY (case_id) REFERENCES cases (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. M4: case_status_history immutable lifecycle & settlement audit trail
CREATE TABLE IF NOT EXISTS case_status_history (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  from_case_status VARCHAR(40) NULL,
  to_case_status VARCHAR(40) NOT NULL,
  from_settlement_status VARCHAR(40) NULL,
  to_settlement_status VARCHAR(40) NOT NULL,
  changed_by BIGINT UNSIGNED NULL,
  reason VARCHAR(500) NULL,
  source_event VARCHAR(80) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY idx_csh_case_time (case_id, created_at),
  KEY idx_csh_org_time (organization_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. M4: notifications table for workflow alerts
CREATE TABLE IF NOT EXISTS notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  category VARCHAR(50) NOT NULL,
  title VARCHAR(180) NOT NULL,
  body VARCHAR(500) NOT NULL,
  link_route VARCHAR(255) NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  read_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY idx_notif_user_unread (user_id, is_read, created_at),
  KEY idx_notif_org (organization_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
