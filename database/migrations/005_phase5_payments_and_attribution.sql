-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 005_phase5_payments_and_attribution.sql
-- Target: MySQL 8.0+ / MariaDB 10.6+ (Hostinger Shared Hosting Compatible)
-- Phase 5: Payments, Timestamp-Based Attribution, Reversals, Explicit Settlement
-- Rules:
--   - Money strictly DECIMAL(15,2), never float
--   - Payment timestamps stored in UTC DATETIME(6); IST parsed on import
--   - DAC, ECS, SPECIAL strictly separated
--   - Deduplication via payment_idempotency_key + file_hash
--   - Partial payment never auto-settles cases; explicit confirmation required
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------------------------------------------------------
-- 1. Payment Upload Batches
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_upload_batches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  original_filename VARCHAR(255) NOT NULL,
  file_hash CHAR(64) NOT NULL,
  duplicate_override_reason VARCHAR(500) NULL,
  status ENUM(
    'UPLOADED',
    'MAPPED',
    'VALIDATED',
    'PREVIEWED',
    'CONFIRMED',
    'PROCESSING',
    'COMPLETED',
    'COMPLETED_WITH_ERRORS',
    'FAILED',
    'CANCELLED'
  ) NOT NULL DEFAULT 'UPLOADED',
  column_mapping_json JSON NULL,
  total_rows INT UNSIGNED NOT NULL DEFAULT 0,
  valid_rows INT UNSIGNED NOT NULL DEFAULT 0,
  error_rows INT UNSIGNED NOT NULL DEFAULT 0,
  duplicate_rows INT UNSIGNED NOT NULL DEFAULT 0,
  attributed_rows INT UNSIGNED NOT NULL DEFAULT 0,
  exception_rows INT UNSIGNED NOT NULL DEFAULT 0,
  total_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  uploaded_by BIGINT UNSIGNED NOT NULL,
  confirmed_by BIGINT UNSIGNED NULL,
  confirmed_at DATETIME(6) NULL,
  completed_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_pub_org_client (organization_id, client_id, created_at),
  KEY idx_pub_file_hash (organization_id, client_id, file_hash),
  CONSTRAINT fk_pub_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_pub_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pub_uploaded_by FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pub_confirmed_by FOREIGN KEY (confirmed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 2. Payment Transactions (Immutable Financial Ledger; Never Deleted)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_transactions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  agreement_id VARCHAR(100) NOT NULL,
  upload_batch_id BIGINT UNSIGNED NULL,
  transaction_code VARCHAR(80) NOT NULL,
  source_reference VARCHAR(120) NOT NULL,
  payment_idempotency_key CHAR(64) NOT NULL,
  amount DECIMAL(15,2) NOT NULL,
  payment_type ENUM('DAC', 'ECS', 'SPECIAL') NOT NULL,
  raw_payment_date VARCHAR(40) NOT NULL,
  raw_payment_time VARCHAR(40) NULL,
  raw_timestamp_string VARCHAR(80) NOT NULL,
  payment_ts DATETIME(6) NULL,
  decision_status ENUM('PENDING_REVIEW', 'PAID', 'UNPAID', 'REVERSED') NOT NULL DEFAULT 'PENDING_REVIEW',
  decision_by BIGINT UNSIGNED NULL,
  decision_at DATETIME(6) NULL,
  decision_reason VARCHAR(500) NULL,
  attribution_status ENUM(
    'ATTRIBUTED',
    'EXCEPTION_NO_OWNER',
    'EXCEPTION_AMBIGUOUS',
    'EXCEPTION_NO_TIMESTAMP',
    'MANUAL_RESOLVED'
  ) NOT NULL,
  attributed_owner_id BIGINT UNSIGNED NULL,
  ownership_history_id BIGINT UNSIGNED NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_pt_org_idem (organization_id, payment_idempotency_key),
  UNIQUE KEY uq_pt_org_tx_code (organization_id, transaction_code),
  KEY idx_pt_org_decision (organization_id, decision_status, payment_type),
  KEY idx_pt_org_attr (organization_id, attribution_status, decision_status),
  KEY idx_pt_owner_type (attributed_owner_id, decision_status, payment_type, payment_ts),
  KEY idx_pt_case (case_id, payment_ts),
  KEY idx_pt_batch (upload_batch_id),
  CONSTRAINT chk_pt_amount_pos CHECK (amount > 0),
  CONSTRAINT fk_pt_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_pt_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pt_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pt_batch FOREIGN KEY (upload_batch_id) REFERENCES payment_upload_batches(id) ON DELETE SET NULL,
  CONSTRAINT fk_pt_decider FOREIGN KEY (decision_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_pt_owner FOREIGN KEY (attributed_owner_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pt_oh FOREIGN KEY (ownership_history_id) REFERENCES case_ownership_history(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 3. Payment Attributions (Immutable Attribution & Exception Resolution History)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_attributions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  payment_transaction_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  previous_owner_id BIGINT UNSIGNED NULL,
  attributed_owner_id BIGINT UNSIGNED NULL,
  ownership_history_id BIGINT UNSIGNED NULL,
  attribution_status ENUM(
    'ATTRIBUTED',
    'EXCEPTION_NO_OWNER',
    'EXCEPTION_AMBIGUOUS',
    'EXCEPTION_NO_TIMESTAMP',
    'MANUAL_RESOLVED'
  ) NOT NULL,
  resolution_reason VARCHAR(500) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  attributed_by BIGINT UNSIGNED NULL,
  attributed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_pa_tx (payment_transaction_id, is_active),
  KEY idx_pa_owner (attributed_owner_id, is_active),
  CONSTRAINT fk_pa_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_pa_tx FOREIGN KEY (payment_transaction_id) REFERENCES payment_transactions(id) ON DELETE CASCADE,
  CONSTRAINT fk_pa_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pa_prev_owner FOREIGN KEY (previous_owner_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pa_owner FOREIGN KEY (attributed_owner_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pa_oh FOREIGN KEY (ownership_history_id) REFERENCES case_ownership_history(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pa_actor FOREIGN KEY (attributed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 4. Payment Decisions (Paid / Unpaid Audit Trail & Controlled Revisions)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_decisions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  payment_transaction_id BIGINT UNSIGNED NOT NULL,
  previous_decision ENUM('PENDING_REVIEW', 'PAID', 'UNPAID', 'REVERSED') NULL,
  new_decision ENUM('PENDING_REVIEW', 'PAID', 'UNPAID', 'REVERSED') NOT NULL,
  reason VARCHAR(500) NULL,
  decided_by BIGINT UNSIGNED NOT NULL,
  decided_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_pd_tx (payment_transaction_id, decided_at),
  CONSTRAINT fk_pd_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_pd_tx FOREIGN KEY (payment_transaction_id) REFERENCES payment_transactions(id) ON DELETE CASCADE,
  CONSTRAINT fk_pd_actor FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 5. Payment Reversals (Separate Linked Reversal Events; Never Deletes Paid Row)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_reversals (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  payment_transaction_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  reversal_reference VARCHAR(120) NOT NULL,
  reversal_amount DECIMAL(15,2) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  reversed_by BIGINT UNSIGNED NOT NULL,
  reversed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_pr_tx (payment_transaction_id),
  UNIQUE KEY uq_pr_org_ref (organization_id, reversal_reference),
  KEY idx_pr_case (case_id, reversed_at),
  CONSTRAINT fk_pr_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_pr_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pr_tx FOREIGN KEY (payment_transaction_id) REFERENCES payment_transactions(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pr_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pr_actor FOREIGN KEY (reversed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 6. Payment Import Rows & Import Errors (Staging + Error CSV Download)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_import_rows (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  batch_id BIGINT UNSIGNED NOT NULL,
  row_number INT UNSIGNED NOT NULL,
  agreement_id VARCHAR(100) NULL,
  case_id BIGINT UNSIGNED NULL,
  source_reference VARCHAR(120) NULL,
  payment_type ENUM('DAC', 'ECS', 'SPECIAL') NULL,
  amount DECIMAL(15,2) NULL,
  payment_ts DATETIME(6) NULL,
  attribution_status VARCHAR(40) NULL,
  attributed_owner_id BIGINT UNSIGNED NULL,
  ownership_history_id BIGINT UNSIGNED NULL,
  payment_idempotency_key CHAR(64) NULL,
  action_type ENUM('IMPORT', 'DUPLICATE', 'ERROR') NOT NULL DEFAULT 'IMPORT',
  raw_json JSON NOT NULL,
  PRIMARY KEY (id),
  KEY idx_pir_batch (batch_id, action_type, row_number),
  CONSTRAINT fk_pir_batch FOREIGN KEY (batch_id) REFERENCES payment_upload_batches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payment_import_errors (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  batch_id BIGINT UNSIGNED NOT NULL,
  row_number INT UNSIGNED NOT NULL,
  agreement_id VARCHAR(100) NULL,
  source_reference VARCHAR(120) NULL,
  field_name VARCHAR(64) NULL,
  error_code VARCHAR(64) NOT NULL,
  error_message VARCHAR(500) NOT NULL,
  raw_row_json JSON NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_pie_batch (batch_id, row_number),
  CONSTRAINT fk_pie_batch FOREIGN KEY (batch_id) REFERENCES payment_upload_batches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 7. Case Settlements (Explicit Management Full Settlement Confirmations)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS case_settlements (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  confirmed_paid_total DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  foreclosure_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  settlement_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  settlement_notes VARCHAR(500) NOT NULL,
  confirmed_by BIGINT UNSIGNED NOT NULL,
  confirmed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_cs_org_case (organization_id, case_id, is_active),
  CONSTRAINT fk_cs_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_cs_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cs_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cs_actor FOREIGN KEY (confirmed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
