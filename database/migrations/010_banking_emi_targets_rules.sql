-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 010_banking_emi_targets_rules.sql
-- Purpose: Add BCC Pending, Penal Pending, Approx Foreclosure sync,
--          configurable Client Bucket EMI Rules (with IDFC defaults),
--          and Multiple Monthly Collection Targets for Needed POS & DRR.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- 1. Add banking charge columns to cases & import_rows
ALTER TABLE cases
  ADD COLUMN IF NOT EXISTS bcc_pending DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER principal_outstanding,
  ADD COLUMN IF NOT EXISTS penal_pending DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER bcc_pending;

ALTER TABLE import_rows
  ADD COLUMN IF NOT EXISTS bcc_pending DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER principal_outstanding,
  ADD COLUMN IF NOT EXISTS penal_pending DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER bcc_pending;

-- 2. Configurable per-Client & Bucket EMI Resolution Rules (pre-seeded with IDFC defaults)
CREATE TABLE IF NOT EXISTS client_bucket_rules (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  bucket_code VARCHAR(40) NOT NULL,
  display_label VARCHAR(80) NOT NULL,
  required_emis TINYINT UNSIGNED NOT NULL DEFAULT 1,
  main_min_emis TINYINT UNSIGNED NOT NULL DEFAULT 1,
  team_min_emis TINYINT UNSIGNED NOT NULL DEFAULT 1,
  rollback_min_emis TINYINT UNSIGNED NOT NULL DEFAULT 2,
  main_allows_pos_clear TINYINT(1) NOT NULL DEFAULT 1,
  team_allows_pos_clear TINYINT(1) NOT NULL DEFAULT 0,
  main_rollback_allows_pos_clear TINYINT(1) NOT NULL DEFAULT 1,
  team_rollback_allows_pos_clear TINYINT(1) NOT NULL DEFAULT 0,
  settlement_counts_for_main TINYINT(1) NOT NULL DEFAULT 1,
  settlement_counts_for_team TINYINT(1) NOT NULL DEFAULT 1,
  rollback_excludes_settlement TINYINT(1) NOT NULL DEFAULT 1,
  foreclosure_counts_for_main TINYINT(1) NOT NULL DEFAULT 1,
  foreclosure_counts_for_team TINYINT(1) NOT NULL DEFAULT 1,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_cbr_org_client_bucket (organization_id, client_id, bucket_code),
  KEY idx_cbr_client (client_id, is_active),
  CONSTRAINT fk_cbr_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_cbr_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Multiple Monthly Collection Targets for Needed POS & DRR tracking
CREATE TABLE IF NOT EXISTS monthly_collection_targets (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NULL,
  bucket_code VARCHAR(40) NULL,
  target_name VARCHAR(120) NOT NULL,
  target_month CHAR(7) NOT NULL,
  target_percentage DECIMAL(6,2) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  target_scope ENUM('MAIN','TEAM','BOTH') NOT NULL DEFAULT 'BOTH',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_mct_org_month (organization_id, target_month, is_active),
  KEY idx_mct_client_bucket (client_id, bucket_code),
  CONSTRAINT fk_mct_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_mct_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
  CONSTRAINT fk_mct_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
