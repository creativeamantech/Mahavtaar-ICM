-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 015_phase10_per_slot_ping_audit.sql
-- Purpose: Independent 3-number slot attribution, first-call ownership
--          tracking, zero-credit audit exclusion for NO/NC cases, active case
--          live monitoring columns, and Employee -> Management Ping workflow.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- 1. Zero-credit exclusion + First-call executive attribution on cases
ALTER TABLE cases
  ADD COLUMN IF NOT EXISTS zero_credit_excluded TINYINT(1) NOT NULL DEFAULT 0 AFTER is_locked,
  ADD COLUMN IF NOT EXISTS zero_credit_reason VARCHAR(255) NULL AFTER zero_credit_excluded,
  ADD COLUMN IF NOT EXISTS first_call_owner_id BIGINT UNSIGNED NULL AFTER zero_credit_reason,
  ADD COLUMN IF NOT EXISTS first_called_at DATETIME(6) NULL AFTER first_call_owner_id;

CREATE INDEX idx_cases_org_first_call ON cases (organization_id, first_call_owner_id);
CREATE INDEX idx_cases_org_zero_credit ON cases (organization_id, zero_credit_excluded);

-- 2. Track active case opened by executive inside user_work_sessions
ALTER TABLE user_work_sessions
  ADD COLUMN IF NOT EXISTS active_case_id BIGINT UNSIGNED NULL AFTER reason,
  ADD COLUMN IF NOT EXISTS active_case_opened_at DATETIME(6) NULL AFTER active_case_id;

-- 3. Employee -> Management Ping Escalations (without changing case ownership)
CREATE TABLE IF NOT EXISTS management_pings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  agreement_id VARCHAR(100) NOT NULL,
  from_user_id BIGINT UNSIGNED NOT NULL,
  category ENUM('ATTENTION_NEEDED','PAID_VERIFICATION','ESCALATION','DISPUTE','OTHER') NOT NULL DEFAULT 'ATTENTION_NEEDED',
  note TEXT NOT NULL,
  status ENUM('OPEN','ACKNOWLEDGED','RESOLVED') NOT NULL DEFAULT 'OPEN',
  resolved_by BIGINT UNSIGNED NULL,
  resolution_note VARCHAR(500) NULL,
  resolved_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_mp_org_status (organization_id, status, created_at),
  KEY idx_mp_case (case_id, created_at),
  KEY idx_mp_sender (from_user_id, status),
  CONSTRAINT fk_mp_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_mp_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE,
  CONSTRAINT fk_mp_sender FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_mp_resolver FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
