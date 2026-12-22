-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 007_phase7_intelligence_and_reports.sql
-- Target: MySQL 8.0+ / MariaDB 10.6+ (Hostinger Shared Hosting Compatible)
-- Phase 7: Management Dashboard Hierarchy, Executive Intelligence,
--          Collection Reports (22 Reports), and Live Reconciliation Logs
-- Rules:
--   - All monetary fields use DECIMAL(15,2), never FLOAT/DOUBLE.
--   - All timestamps stored in UTC DATETIME(6).
--   - POS aggregations strictly use unique canonical `cases` rows.
--   - DAC, ECS, and SPECIAL remain strictly separate in all views & reports.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------------------------------------------------------
-- 1. Dashboard Reconciliation Verification Logs (Section 33.11)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dashboard_reconciliation_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NULL,
  executed_by BIGINT UNSIGNED NOT NULL,
  portfolio_total_cases INT UNSIGNED NOT NULL DEFAULT 0,
  portfolio_total_pos DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  assigned_cases INT UNSIGNED NOT NULL DEFAULT 0,
  unassigned_cases INT UNSIGNED NOT NULL DEFAULT 0,
  ready_to_assign_cases INT UNSIGNED NOT NULL DEFAULT 0,
  restricted_cases INT UNSIGNED NOT NULL DEFAULT 0,
  settled_cases INT UNSIGNED NOT NULL DEFAULT 0,
  reassigned_paid_cases INT UNSIGNED NOT NULL DEFAULT 0,
  dac_paid_total DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  ecs_paid_total DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  special_paid_total DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  is_reconciled TINYINT(1) NOT NULL DEFAULT 1,
  discrepancies_json JSON NULL,
  request_id VARCHAR(64) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_drl_org_created (organization_id, created_at),
  CONSTRAINT fk_drl_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_drl_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
  CONSTRAINT fk_drl_user FOREIGN KEY (executed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 2. Saved Report Presets (Management Report Bookmarks)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS report_bookmarks (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  report_key VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  filters_json JSON NOT NULL,
  is_shared TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_rbm_org_key (organization_id, report_key),
  CONSTRAINT fk_rbm_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_rbm_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 3. Composite Analytics & Reporting Indexes (100k+ Case Scale < 1.5s)
-- ----------------------------------------------------------------------------
ALTER TABLE cases
  ADD INDEX IF NOT EXISTS idx_cases_org_client_bucket_city (organization_id, client_id, bucket, city, case_status),
  ADD INDEX IF NOT EXISTS idx_cases_org_settlement (organization_id, settlement_status, case_status),
  ADD INDEX IF NOT EXISTS idx_cases_org_feedback_at (organization_id, last_feedback_at, case_status);

ALTER TABLE payment_transactions
  ADD INDEX IF NOT EXISTS idx_pt_org_type_decision_ts (organization_id, payment_type, decision_status, payment_ts),
  ADD INDEX IF NOT EXISTS idx_pt_org_client_ts (organization_id, client_id, decision_status, payment_ts);

ALTER TABLE case_ownership_history
  ADD INDEX IF NOT EXISTS idx_coh_org_owner_dates (organization_id, owner_id, assigned_at, released_at);

SET FOREIGN_KEY_CHECKS = 1;
