-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 003_phase3_allocation_engine.sql
-- Target: MySQL 8.0+ / MariaDB 10.6+
-- Scope: Phase 3 — Smart Distribution Engine, Bulk Assignment, Preview Integrity,
--        Saved Allocation Strategies & Allocation Audit (Sections 5, 12, 13, 32.6, 33)
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------------------------------------------------------
-- 1. Saved Allocation Strategies & Ordered Hybrid Rules
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS allocation_strategies (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(150) NOT NULL,
  description VARCHAR(255) NULL,
  method_code ENUM(
    'EQUAL',
    'ROUND_ROBIN',
    'ABC_RATIO',
    'LOWER_MIDDLE_UPPER',
    'POS_BALANCED',
    'WEIGHTED',
    'RANDOM_SHUFFLE',
    'BUCKET_WISE',
    'CITY_WISE',
    'CAPACITY_BASED',
    'CUSTOM',
    'HYBRID'
  ) NOT NULL,
  config_json JSON NOT NULL,
  filters_json JSON NULL,
  is_shared TINYINT(1) NOT NULL DEFAULT 1,
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_as_org_method (organization_id, method_code),
  CONSTRAINT fk_as_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_as_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS allocation_strategy_rules (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  strategy_id BIGINT UNSIGNED NOT NULL,
  rule_order INT UNSIGNED NOT NULL,
  rule_type VARCHAR(64) NOT NULL,
  rule_config_json JSON NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_asr_order (strategy_id, rule_order),
  CONSTRAINT fk_asr_strategy FOREIGN KEY (strategy_id) REFERENCES allocation_strategies(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 2. Allocation Batches (Section 32.6 State Machine + Section 33.7 Preview Token)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS allocation_batches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NULL,
  strategy_id BIGINT UNSIGNED NULL,
  source_mode ENUM('ENGINE', 'BULK_UPLOAD', 'BULK_PASTE', 'MANUAL') NOT NULL DEFAULT 'ENGINE',
  method_code VARCHAR(40) NOT NULL,
  original_filename VARCHAR(255) NULL,
  status ENUM(
    'DRAFT',
    'PREVIEWED',
    'CONFIRMED',
    'EXECUTING',
    'COMMITTED',
    'FAILED',
    'INVALIDATED'
  ) NOT NULL DEFAULT 'DRAFT',
  config_json JSON NOT NULL,
  filters_json JSON NULL,
  seed_hex CHAR(32) NULL,
  preview_token CHAR(64) NULL,
  case_versions_json JSON NULL,
  total_selected_cases INT UNSIGNED NOT NULL DEFAULT 0,
  total_selected_pos DECIMAL(16,2) NOT NULL DEFAULT 0.00,
  allocated_cases_count INT UNSIGNED NOT NULL DEFAULT 0,
  allocated_pos DECIMAL(16,2) NOT NULL DEFAULT 0.00,
  unallocated_cases_count INT UNSIGNED NOT NULL DEFAULT 0,
  invalid_rows_count INT UNSIGNED NOT NULL DEFAULT 0,
  override_capacity_violations TINYINT(1) NOT NULL DEFAULT 0,
  allow_reassign_existing TINYINT(1) NOT NULL DEFAULT 0,
  imbalance_spread_pos DECIMAL(16,2) NULL,
  imbalance_cv_pct DECIMAL(7,2) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  committed_by BIGINT UNSIGNED NULL,
  previewed_at DATETIME(6) NULL,
  committed_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_ab_org_status (organization_id, status, created_at),
  CONSTRAINT fk_ab_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ab_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
  CONSTRAINT fk_ab_strategy FOREIGN KEY (strategy_id) REFERENCES allocation_strategies(id) ON DELETE SET NULL,
  CONSTRAINT fk_ab_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_ab_committer FOREIGN KEY (committed_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 3. Allocation Executives Snapshot (Current vs Proposed Workload)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS allocation_executives (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  batch_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  current_cases_count INT UNSIGNED NOT NULL DEFAULT 0,
  current_pos DECIMAL(16,2) NOT NULL DEFAULT 0.00,
  proposed_cases_delta INT UNSIGNED NOT NULL DEFAULT 0,
  proposed_pos_delta DECIMAL(16,2) NOT NULL DEFAULT 0.00,
  capacity_max_cases INT UNSIGNED NOT NULL DEFAULT 100,
  capacity_max_pos DECIMAL(16,2) NOT NULL DEFAULT 50000000.00,
  weight DECIMAL(8,4) NOT NULL DEFAULT 1.0000,
  ratio_pct DECIMAL(7,4) NULL,
  city_eligibilities_json JSON NULL,
  bucket_eligibilities_json JSON NULL,
  capacity_violated TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ae_batch_user (batch_id, user_id),
  CONSTRAINT fk_ae_batch FOREIGN KEY (batch_id) REFERENCES allocation_batches(id) ON DELETE CASCADE,
  CONSTRAINT fk_ae_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 4. Allocation Batch Items & Preview Results (Atomic Equality Check)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS allocation_batch_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  batch_id BIGINT UNSIGNED NOT NULL,
  row_number INT UNSIGNED NOT NULL DEFAULT 1,
  case_id BIGINT UNSIGNED NULL,
  agreement_id VARCHAR(100) NOT NULL,
  previous_owner_id BIGINT UNSIGNED NULL,
  assigned_owner_id BIGINT UNSIGNED NULL,
  bucket VARCHAR(64) NULL,
  city VARCHAR(100) NULL,
  group_label VARCHAR(40) NULL,
  case_pos DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  status ENUM('VALID', 'ASSIGNED', 'UNALLOCATED', 'EXCLUDED', 'ERROR') NOT NULL DEFAULT 'VALID',
  error_code VARCHAR(64) NULL,
  error_message VARCHAR(255) NULL,
  raw_row_json JSON NULL,
  PRIMARY KEY (id),
  KEY idx_abi_batch_status (batch_id, status),
  KEY idx_abi_case (batch_id, case_id),
  CONSTRAINT fk_abi_batch FOREIGN KEY (batch_id) REFERENCES allocation_batches(id) ON DELETE CASCADE,
  CONSTRAINT fk_abi_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS allocation_preview_results (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  batch_id BIGINT UNSIGNED NOT NULL,
  sequence_order INT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  agreement_id VARCHAR(100) NOT NULL,
  executive_id BIGINT UNSIGNED NOT NULL,
  previous_owner_id BIGINT UNSIGNED NULL,
  group_label VARCHAR(40) NULL,
  bucket VARCHAR(64) NOT NULL,
  city VARCHAR(100) NOT NULL,
  principal_outstanding DECIMAL(15,2) NOT NULL,
  case_row_version INT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_apr_batch_case (batch_id, case_id),
  KEY idx_apr_batch_exec (batch_id, executive_id),
  CONSTRAINT fk_apr_batch FOREIGN KEY (batch_id) REFERENCES allocation_batches(id) ON DELETE CASCADE,
  CONSTRAINT fk_apr_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE,
  CONSTRAINT fk_apr_exec FOREIGN KEY (executive_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 5. Allocation Audit Log (Dedicated Batch Audit Trail — Section 13)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS allocation_audit (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  batch_id BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NULL,
  operator_id BIGINT UNSIGNED NOT NULL,
  action VARCHAR(80) NOT NULL,
  method_code VARCHAR(40) NOT NULL,
  source_mode VARCHAR(30) NOT NULL,
  summary_json JSON NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_aa_batch (batch_id, created_at),
  KEY idx_aa_org (organization_id, created_at),
  CONSTRAINT fk_aa_batch FOREIGN KEY (batch_id) REFERENCES allocation_batches(id) ON DELETE CASCADE,
  CONSTRAINT fk_aa_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_aa_operator FOREIGN KEY (operator_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
