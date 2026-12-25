-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 014_enrichment_small_rules_call_tracking.sql
-- Purpose: Extended Bank/NBFC master fields, schema-aware re-uploads,
--          VLOOKUP supplementary enrichment, configurable Small Case rules,
--          Reveal-to-Dial call session tracking, Feedback gap analytics,
--          Working/Break/Idle mode logs, and Direct Reassign transfer records.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- 1. Client Small Case Thresholds & Master Header Schema Memory
ALTER TABLE client_settings
  ADD COLUMN IF NOT EXISTS small_case_pos_limit DECIMAL(15,2) NOT NULL DEFAULT 25000.00 AFTER confirm_word_case_threshold,
  ADD COLUMN IF NOT EXISTS small_case_emi_limit DECIMAL(15,2) NOT NULL DEFAULT 5000.00 AFTER small_case_pos_limit,
  ADD COLUMN IF NOT EXISTS small_case_rule_mode ENUM('AND','OR') NOT NULL DEFAULT 'AND' AFTER small_case_emi_limit,
  ADD COLUMN IF NOT EXISTS expected_master_headers_json JSON NULL AFTER small_case_rule_mode;

-- 2. Extended Bank/NBFC Borrower, Loan & Asset Fields + Dynamic Attributes & Missing Tracking on cases
ALTER TABLE cases
  ADD COLUMN IF NOT EXISTS father_or_spouse_name VARCHAR(140) NULL AFTER customer_name,
  ADD COLUMN IF NOT EXISTS alternate_mobile VARCHAR(20) NULL AFTER mobile_number,
  ADD COLUMN IF NOT EXISTS email VARCHAR(140) NULL AFTER alternate_mobile,
  ADD COLUMN IF NOT EXISTS current_address TEXT NULL AFTER state,
  ADD COLUMN IF NOT EXISTS permanent_address TEXT NULL AFTER current_address,
  ADD COLUMN IF NOT EXISTS office_address TEXT NULL AFTER permanent_address,
  ADD COLUMN IF NOT EXISTS pincode VARCHAR(16) NULL AFTER office_address,
  ADD COLUMN IF NOT EXISTS landmark VARCHAR(160) NULL AFTER pincode,
  ADD COLUMN IF NOT EXISTS employer_name VARCHAR(160) NULL AFTER landmark,
  ADD COLUMN IF NOT EXISTS co_borrower_name VARCHAR(140) NULL AFTER ref2_mobile,
  ADD COLUMN IF NOT EXISTS co_borrower_mobile VARCHAR(20) NULL AFTER co_borrower_name,
  ADD COLUMN IF NOT EXISTS guarantor_name VARCHAR(140) NULL AFTER co_borrower_mobile,
  ADD COLUMN IF NOT EXISTS guarantor_mobile VARCHAR(20) NULL AFTER guarantor_name,
  ADD COLUMN IF NOT EXISTS product_type VARCHAR(80) NULL AFTER bucket,
  ADD COLUMN IF NOT EXISTS branch_name VARCHAR(120) NULL AFTER product_type,
  ADD COLUMN IF NOT EXISTS sanctioned_loan_amount DECIMAL(15,2) NULL AFTER branch_name,
  ADD COLUMN IF NOT EXISTS tenure_months INT UNSIGNED NULL AFTER sanctioned_loan_amount,
  ADD COLUMN IF NOT EXISTS emi_paid_count INT UNSIGNED NULL AFTER tenure_months,
  ADD COLUMN IF NOT EXISTS emi_pending_count INT UNSIGNED NULL AFTER emi_paid_count,
  ADD COLUMN IF NOT EXISTS dpd_days INT NULL AFTER emi_pending_count,
  ADD COLUMN IF NOT EXISTS emi_due_day TINYINT UNSIGNED NULL AFTER dpd_days,
  ADD COLUMN IF NOT EXISTS overdue_amount DECIMAL(15,2) NULL AFTER emi_due_day,
  ADD COLUMN IF NOT EXISTS disbursal_date DATE NULL AFTER overdue_amount,
  ADD COLUMN IF NOT EXISTS first_emi_date DATE NULL AFTER disbursal_date,
  ADD COLUMN IF NOT EXISTS maturity_date DATE NULL AFTER first_emi_date,
  ADD COLUMN IF NOT EXISTS nach_status VARCHAR(64) NULL AFTER maturity_date,
  ADD COLUMN IF NOT EXISTS last_bank_payment_date DATE NULL AFTER nach_status,
  ADD COLUMN IF NOT EXISTS last_bank_payment_amount DECIMAL(15,2) NULL AFTER last_bank_payment_date,
  ADD COLUMN IF NOT EXISTS allocation_month VARCHAR(32) NULL AFTER last_bank_payment_amount,
  ADD COLUMN IF NOT EXISTS asset_description VARCHAR(180) NULL AFTER allocation_month,
  ADD COLUMN IF NOT EXISTS registration_number VARCHAR(64) NULL AFTER asset_description,
  ADD COLUMN IF NOT EXISTS engine_number VARCHAR(80) NULL AFTER registration_number,
  ADD COLUMN IF NOT EXISTS chassis_number VARCHAR(80) NULL AFTER engine_number,
  ADD COLUMN IF NOT EXISTS extra_attributes_json JSON NULL AFTER chassis_number,
  ADD COLUMN IF NOT EXISTS missing_columns_json JSON NULL AFTER extra_attributes_json,
  ADD COLUMN IF NOT EXISTS last_enriched_at DATETIME(6) NULL AFTER missing_columns_json;

CREATE INDEX idx_cases_org_dpd_product ON cases (organization_id, product_type, dpd_days);
CREATE INDEX idx_cases_org_pos_emi ON cases (organization_id, principal_outstanding, emi_amount);

-- 3. Schema-aware Repeat Upload & VLOOKUP Enrichment metadata on import_batches
ALTER TABLE import_batches
  ADD COLUMN IF NOT EXISTS import_mode ENUM('MASTER_ALLOCATION','VLOOKUP_ENRICH') NOT NULL DEFAULT 'MASTER_ALLOCATION' AFTER import_type,
  ADD COLUMN IF NOT EXISTS source_headers_json JSON NULL AFTER column_mapping,
  ADD COLUMN IF NOT EXISTS missing_expected_columns_json JSON NULL AFTER source_headers_json,
  ADD COLUMN IF NOT EXISTS enriched_cases_count INT UNSIGNED NOT NULL DEFAULT 0 AFTER skipped_unchanged_count,
  ADD COLUMN IF NOT EXISTS unmatched_rows_count INT UNSIGNED NOT NULL DEFAULT 0 AFTER enriched_cases_count;

-- 4. Call Duration & Feedback Gap Tracking on case_feedback
ALTER TABLE case_feedback
  ADD COLUMN IF NOT EXISTS call_session_id BIGINT UNSIGNED NULL AFTER auto_release_request_id,
  ADD COLUMN IF NOT EXISTS call_duration_seconds INT UNSIGNED NULL AFTER call_session_id,
  ADD COLUMN IF NOT EXISTS feedback_gap_seconds INT UNSIGNED NULL AFTER call_duration_seconds,
  ADD COLUMN IF NOT EXISTS dialed_slot ENUM('MAIN','REF1','REF2','ALT') NULL AFTER feedback_gap_seconds;

-- 5. Track Management Direct Reassignment in transfer_requests ledger
ALTER TABLE transfer_requests
  ADD COLUMN IF NOT EXISTS request_kind ENUM('PEER_TRANSFER','MANAGEMENT_DIRECT_REASSIGN') NOT NULL DEFAULT 'PEER_TRANSFER' AFTER transfer_code;

-- 6. Reveal-to-Dial Call Sessions (Masking & Active Call Timing)
CREATE TABLE IF NOT EXISTS case_call_sessions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  phone_slot ENUM('MAIN','REF1','REF2','ALT') NOT NULL DEFAULT 'MAIN',
  masked_number VARCHAR(32) NOT NULL,
  started_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  ended_at DATETIME(6) NULL,
  duration_seconds INT UNSIGNED NULL,
  feedback_id BIGINT UNSIGNED NULL,
  status ENUM('OPEN','COMPLETED','ABANDONED') NOT NULL DEFAULT 'OPEN',
  PRIMARY KEY (id),
  KEY idx_ccs_org_user_open (organization_id, user_id, status, started_at),
  KEY idx_ccs_case (case_id, started_at),
  CONSTRAINT fk_ccs_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_ccs_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE,
  CONSTRAINT fk_ccs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Executive Working / Break / Idle Mode Sessions
CREATE TABLE IF NOT EXISTS user_work_sessions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  state ENUM('WORKING','ON_BREAK','IDLE') NOT NULL DEFAULT 'WORKING',
  reason VARCHAR(160) NULL,
  started_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  ended_at DATETIME(6) NULL,
  duration_seconds INT UNSIGNED NULL,
  last_heartbeat_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_uws_org_user_state (organization_id, user_id, ended_at, started_at),
  CONSTRAINT fk_uws_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_uws_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
