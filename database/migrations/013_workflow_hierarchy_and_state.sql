-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 013_workflow_hierarchy_and_state.sql
-- Target: MySQL 8.0+ / MariaDB 10.6+ (Hostinger Shared Hosting Compatible)
-- Purpose: Operational Workflow Hierarchy, Case State Support, 3-Contact
--          Reachability Indexes, Notification Bell Indexes, Release Hub
--          Indexes, and IST Date-Wise Allocation Ledger Indexes.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------------------------------------------------------
-- 1. Add nullable `state` column to `cases` (MySQL 8.0 & MariaDB safe guard)
-- ----------------------------------------------------------------------------
SET @col_case_state_exists := (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'cases'
    AND COLUMN_NAME = 'state'
);

SET @sql_col_case_state := IF(
  @col_case_state_exists = 0,
  'ALTER TABLE cases ADD COLUMN state VARCHAR(80) NULL AFTER city',
  'SELECT 1'
);
PREPARE stmt_col_case_state FROM @sql_col_case_state;
EXECUTE stmt_col_case_state;
DEALLOCATE PREPARE stmt_col_case_state;

-- ----------------------------------------------------------------------------
-- 2. Index: Bucket + City + State Matrix & Case Filtering
-- ----------------------------------------------------------------------------
SET @idx_cases_bcs_exists := (
  SELECT COUNT(*)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'cases'
    AND INDEX_NAME = 'idx_cases_org_bucket_city_state'
);

SET @sql_idx_cases_bcs := IF(
  @idx_cases_bcs_exists = 0,
  'CREATE INDEX idx_cases_org_bucket_city_state ON cases (organization_id, bucket, city, state)',
  'SELECT 1'
);
PREPARE stmt_idx_cases_bcs FROM @sql_idx_cases_bcs;
EXECUTE stmt_idx_cases_bcs;
DEALLOCATE PREPARE stmt_idx_cases_bcs;

-- ----------------------------------------------------------------------------
-- 3. Index: Unified 3-Contact Reachability Analytics & Triage
-- ----------------------------------------------------------------------------
SET @idx_cases_reach_exists := (
  SELECT COUNT(*)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'cases'
    AND INDEX_NAME = 'idx_cases_org_reachability'
);

SET @sql_idx_cases_reach := IF(
  @idx_cases_reach_exists = 0,
  'CREATE INDEX idx_cases_org_reachability ON cases (organization_id, last_standard_feedback, last_ref1_standard_feedback, last_ref2_standard_feedback)',
  'SELECT 1'
);
PREPARE stmt_idx_cases_reach FROM @sql_idx_cases_reach;
EXECUTE stmt_idx_cases_reach;
DEALLOCATE PREPARE stmt_idx_cases_reach;

-- ----------------------------------------------------------------------------
-- 4. Index: Management & Employee Notification Center Polling
-- ----------------------------------------------------------------------------
SET @idx_notif_org_user_exists := (
  SELECT COUNT(*)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'notifications'
    AND INDEX_NAME = 'idx_notifications_org_user_read'
);

SET @sql_idx_notif := IF(
  @idx_notif_org_user_exists = 0,
  'CREATE INDEX idx_notifications_org_user_read ON notifications (organization_id, user_id, is_read, created_at)',
  'SELECT 1'
);
PREPARE stmt_idx_notif FROM @sql_idx_notif;
EXECUTE stmt_idx_notif;
DEALLOCATE PREPARE stmt_idx_notif;

-- ----------------------------------------------------------------------------
-- 5. Index: IST Date-Wise Allocation Ledger
-- ----------------------------------------------------------------------------
SET @idx_ab_committed_exists := (
  SELECT COUNT(*)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'allocation_batches'
    AND INDEX_NAME = 'idx_ab_org_status_committed'
);

SET @sql_idx_ab_committed := IF(
  @idx_ab_committed_exists = 0,
  'CREATE INDEX idx_ab_org_status_committed ON allocation_batches (organization_id, status, committed_at, id)',
  'SELECT 1'
);
PREPARE stmt_idx_ab_committed FROM @sql_idx_ab_committed;
EXECUTE stmt_idx_ab_committed;
DEALLOCATE PREPARE stmt_idx_ab_committed;

-- ----------------------------------------------------------------------------
-- 6. Index: Release & Disposition Hub Reason/Status Filtering
-- ----------------------------------------------------------------------------
SET @idx_rr_status_reason_exists := (
  SELECT COUNT(*)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'release_requests'
    AND INDEX_NAME = 'idx_rr_org_status_reason'
);

SET @sql_idx_rr_status_reason := IF(
  @idx_rr_status_reason_exists = 0,
  'CREATE INDEX idx_rr_org_status_reason ON release_requests (organization_id, status, reason_text)',
  'SELECT 1'
);
PREPARE stmt_idx_rr_status_reason FROM @sql_idx_rr_status_reason;
EXECUTE stmt_idx_rr_status_reason;
DEALLOCATE PREPARE stmt_idx_rr_status_reason;

-- ----------------------------------------------------------------------------
-- 7. Deterministic State Backfill for Indian Collection Cities Where Blank
-- ----------------------------------------------------------------------------
UPDATE cases
SET state = CASE UPPER(TRIM(city))
  WHEN 'BHOPAL' THEN 'Madhya Pradesh'
  WHEN 'INDORE' THEN 'Madhya Pradesh'
  WHEN 'JABALPUR' THEN 'Madhya Pradesh'
  WHEN 'GWALIOR' THEN 'Madhya Pradesh'
  WHEN 'UJJAIN' THEN 'Madhya Pradesh'
  WHEN 'SURAT' THEN 'Gujarat'
  WHEN 'AHMEDABAD' THEN 'Gujarat'
  WHEN 'VADODARA' THEN 'Gujarat'
  WHEN 'ANAND' THEN 'Gujarat'
  WHEN 'RAJKOT' THEN 'Gujarat'
  WHEN 'NAGPUR' THEN 'Maharashtra'
  WHEN 'MUMBAI' THEN 'Maharashtra'
  WHEN 'PUNE' THEN 'Maharashtra'
  WHEN 'NASHIK' THEN 'Maharashtra'
  WHEN 'THANE' THEN 'Maharashtra'
  WHEN 'RAIPUR' THEN 'Chhattisgarh'
  WHEN 'BILASPUR' THEN 'Chhattisgarh'
  WHEN 'JAIPUR' THEN 'Rajasthan'
  WHEN 'UDAIPUR' THEN 'Rajasthan'
  WHEN 'KOTA' THEN 'Rajasthan'
  WHEN 'DELHI' THEN 'Delhi NCR'
  WHEN 'NEW DELHI' THEN 'Delhi NCR'
  WHEN 'GURUGRAM' THEN 'Haryana'
  WHEN 'FARIDABAD' THEN 'Haryana'
  WHEN 'NOIDA' THEN 'Uttar Pradesh'
  WHEN 'LUCKNOW' THEN 'Uttar Pradesh'
  WHEN 'KANPUR' THEN 'Uttar Pradesh'
  WHEN 'BENGALURU' THEN 'Karnataka'
  WHEN 'BANGALORE' THEN 'Karnataka'
  WHEN 'HYDERABAD' THEN 'Telangana'
  WHEN 'CHENNAI' THEN 'Tamil Nadu'
  WHEN 'KOLKATA' THEN 'West Bengal'
  WHEN 'CHANDIGARH' THEN 'Chandigarh'
  WHEN 'PATNA' THEN 'Bihar'
  ELSE state
END
WHERE state IS NULL OR TRIM(state) = '';

SET FOREIGN_KEY_CHECKS = 1;
