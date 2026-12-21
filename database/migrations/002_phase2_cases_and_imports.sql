-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 002_phase2_cases_and_imports.sql
-- Target: MySQL 8.0+ / MariaDB 10.6+
-- Scope: Phase 2 — Case Attributes History, Feedback, Notes, Status History,
--        Master Allocation Imports, Export Logs, Saved Views, and Jobs.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------------------------------------------------------
-- 1. Import Batches, Rows & Errors (Sections 5, 22, 32.5, 33.10)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS import_batches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  import_type ENUM('MASTER_ALLOCATION', 'PAYMENT') NOT NULL DEFAULT 'MASTER_ALLOCATION',
  original_filename VARCHAR(255) NOT NULL,
  file_hash CHAR(64) NOT NULL,
  duplicate_override_reason VARCHAR(255) NULL,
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
  new_cases_count INT UNSIGNED NOT NULL DEFAULT 0,
  updated_cases_count INT UNSIGNED NOT NULL DEFAULT 0,
  skipped_unchanged_count INT UNSIGNED NOT NULL DEFAULT 0,
  uploaded_by BIGINT UNSIGNED NOT NULL,
  confirmed_by BIGINT UNSIGNED NULL,
  confirmed_at DATETIME(6) NULL,
  completed_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_import_batches_org_client (organization_id, client_id, created_at),
  KEY idx_import_batches_file_hash (organization_id, client_id, file_hash),
  CONSTRAINT fk_ib_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ib_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ib_uploaded_by FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ib_confirmed_by FOREIGN KEY (confirmed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS import_rows (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  batch_id BIGINT UNSIGNED NOT NULL,
  row_number INT UNSIGNED NOT NULL,
  agreement_id VARCHAR(100) NULL,
  row_hash CHAR(64) NULL,
  action_type ENUM('INSERT', 'UPDATE', 'SKIP_UNCHANGED', 'DUPLICATE', 'ERROR') NOT NULL,
  raw_json JSON NOT NULL,
  diff_json JSON NULL,
  processed TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_import_rows_batch_action (batch_id, action_type),
  KEY idx_import_rows_agreement (batch_id, agreement_id),
  CONSTRAINT fk_ir_batch FOREIGN KEY (batch_id) REFERENCES import_batches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS import_errors (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  batch_id BIGINT UNSIGNED NOT NULL,
  row_number INT UNSIGNED NOT NULL,
  agreement_id VARCHAR(100) NULL,
  field_name VARCHAR(80) NULL,
  error_code VARCHAR(64) NOT NULL,
  error_message VARCHAR(255) NOT NULL,
  raw_row_json JSON NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_import_errors_batch (batch_id, row_number),
  CONSTRAINT fk_ie_batch FOREIGN KEY (batch_id) REFERENCES import_batches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 2. Case Attribute History (Effective-dated attribute changes — Section 6)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS case_attributes_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  import_batch_id BIGINT UNSIGNED NULL,
  field_name VARCHAR(64) NOT NULL,
  old_value VARCHAR(255) NULL,
  new_value VARCHAR(255) NULL,
  changed_by BIGINT UNSIGNED NOT NULL,
  effective_from DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_cah_case_field (case_id, field_name, effective_from),
  KEY idx_cah_org_client (organization_id, client_id, effective_from),
  CONSTRAINT fk_cah_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cah_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cah_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cah_batch FOREIGN KEY (import_batch_id) REFERENCES import_batches(id) ON DELETE SET NULL,
  CONSTRAINT fk_cah_user FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 3. Case Status History, Feedback & Notes (Section 5)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS case_status_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  from_status VARCHAR(40) NULL,
  to_status VARCHAR(40) NOT NULL,
  trigger_event VARCHAR(80) NOT NULL,
  changed_by BIGINT UNSIGNED NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_csh_case_created (case_id, created_at),
  CONSTRAINT fk_csh_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_csh_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_csh_user FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS case_feedback (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  contact_status ENUM('CONTACTED', 'NOT_REACHABLE', 'WRONG_NUMBER', 'PROMISE_TO_PAY', 'DISPUTE', 'REFUSED', 'OTHER') NOT NULL,
  feedback_code VARCHAR(64) NOT NULL,
  remarks TEXT NOT NULL,
  next_follow_up_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_cf_case_created (case_id, created_at),
  KEY idx_cf_org_user (organization_id, user_id, created_at),
  CONSTRAINT fk_cf_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cf_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cf_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS case_notes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  visibility ENUM('ALL_AUTHORIZED', 'MANAGEMENT_ONLY') NOT NULL DEFAULT 'ALL_AUTHORIZED',
  note_text TEXT NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_cn_case_created (case_id, created_at),
  CONSTRAINT fk_cn_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cn_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cn_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 4. Saved Views, Export Logs & Shared-Hosting Chunked Jobs (Sections 20.4, 31.3)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS saved_views (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  entity_type VARCHAR(40) NOT NULL DEFAULT 'cases',
  name VARCHAR(120) NOT NULL,
  is_shared TINYINT(1) NOT NULL DEFAULT 0,
  config_json JSON NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_sv_org_entity (organization_id, entity_type, is_shared),
  CONSTRAINT fk_sv_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_sv_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS export_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  export_type VARCHAR(64) NOT NULL,
  filters_json JSON NULL,
  row_count INT UNSIGNED NOT NULL DEFAULT 0,
  file_name VARCHAR(255) NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_el_org_created (organization_id, created_at),
  CONSTRAINT fk_el_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_el_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jobs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  job_type VARCHAR(64) NOT NULL,
  status ENUM('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED') NOT NULL DEFAULT 'QUEUED',
  total_items INT UNSIGNED NOT NULL DEFAULT 0,
  processed_items INT UNSIGNED NOT NULL DEFAULT 0,
  payload_json JSON NULL,
  result_json JSON NULL,
  error_message VARCHAR(500) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_jobs_org_status (organization_id, status),
  CONSTRAINT fk_jobs_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_jobs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Add latest_feedback_at & latest_feedback_summary columns to cases for fast register display
ALTER TABLE cases
  ADD COLUMN IF NOT EXISTS last_feedback_text VARCHAR(255) NULL AFTER is_locked,
  ADD COLUMN IF NOT EXISTS last_feedback_at DATETIME(6) NULL AFTER last_feedback_text,
  ADD COLUMN IF NOT EXISTS import_batch_id BIGINT UNSIGNED NULL AFTER last_feedback_at;

SET FOREIGN_KEY_CHECKS = 1;
