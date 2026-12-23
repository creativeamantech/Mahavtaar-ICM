-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 011_telecalling_3contact_feedback.sql
-- Purpose: 3-Contact master data (Main, REF 1, REF 2), structured telecalling
--          feedback taxonomy, RNR/Non-Contactable REF enforcement, and auto
--          Release Request linkage.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- 1. Add REF 1 / REF 2 contacts and latest structured 3-contact feedback snapshot to cases
ALTER TABLE cases
  ADD COLUMN IF NOT EXISTS ref1_name VARCHAR(120) NULL AFTER mobile_number,
  ADD COLUMN IF NOT EXISTS ref1_mobile VARCHAR(20) NULL AFTER ref1_name,
  ADD COLUMN IF NOT EXISTS ref2_name VARCHAR(120) NULL AFTER ref1_mobile,
  ADD COLUMN IF NOT EXISTS ref2_mobile VARCHAR(20) NULL AFTER ref2_name,
  ADD COLUMN IF NOT EXISTS last_availability VARCHAR(32) NULL AFTER last_feedback_at,
  ADD COLUMN IF NOT EXISTS last_standard_feedback VARCHAR(80) NULL AFTER last_availability,
  ADD COLUMN IF NOT EXISTS last_non_contactable_reason VARCHAR(80) NULL AFTER last_standard_feedback,
  ADD COLUMN IF NOT EXISTS last_feedback_type VARCHAR(24) NULL AFTER last_non_contactable_reason,
  ADD COLUMN IF NOT EXISTS last_ref1_availability VARCHAR(32) NULL AFTER last_feedback_type,
  ADD COLUMN IF NOT EXISTS last_ref1_standard_feedback VARCHAR(80) NULL AFTER last_ref1_availability,
  ADD COLUMN IF NOT EXISTS last_ref1_non_contactable_reason VARCHAR(80) NULL AFTER last_ref1_standard_feedback,
  ADD COLUMN IF NOT EXISTS last_ref1_feedback VARCHAR(255) NULL AFTER last_ref1_non_contactable_reason,
  ADD COLUMN IF NOT EXISTS last_ref2_availability VARCHAR(32) NULL AFTER last_ref1_feedback,
  ADD COLUMN IF NOT EXISTS last_ref2_standard_feedback VARCHAR(80) NULL AFTER last_ref2_availability,
  ADD COLUMN IF NOT EXISTS last_ref2_non_contactable_reason VARCHAR(80) NULL AFTER last_ref2_standard_feedback,
  ADD COLUMN IF NOT EXISTS last_ref2_feedback VARCHAR(255) NULL AFTER last_ref2_non_contactable_reason;

CREATE INDEX idx_cases_org_fb ON cases (organization_id, last_standard_feedback, last_feedback_type);
CREATE INDEX idx_cases_org_nc ON cases (organization_id, last_non_contactable_reason);

-- 2. Add structured 3-contact fields + auto_release_request_id to case_feedback
ALTER TABLE case_feedback
  ADD COLUMN IF NOT EXISTS availability VARCHAR(32) NULL AFTER remarks,
  ADD COLUMN IF NOT EXISTS standard_feedback VARCHAR(80) NULL AFTER availability,
  ADD COLUMN IF NOT EXISTS non_contactable_reason VARCHAR(80) NULL AFTER standard_feedback,
  ADD COLUMN IF NOT EXISTS detailed_feedback TEXT NULL AFTER non_contactable_reason,
  ADD COLUMN IF NOT EXISTS ref1_availability VARCHAR(32) NULL AFTER detailed_feedback,
  ADD COLUMN IF NOT EXISTS ref1_standard_feedback VARCHAR(80) NULL AFTER ref1_availability,
  ADD COLUMN IF NOT EXISTS ref1_non_contactable_reason VARCHAR(80) NULL AFTER ref1_standard_feedback,
  ADD COLUMN IF NOT EXISTS ref1_detailed_feedback TEXT NULL AFTER ref1_non_contactable_reason,
  ADD COLUMN IF NOT EXISTS ref2_availability VARCHAR(32) NULL AFTER ref1_detailed_feedback,
  ADD COLUMN IF NOT EXISTS ref2_standard_feedback VARCHAR(80) NULL AFTER ref2_availability,
  ADD COLUMN IF NOT EXISTS ref2_non_contactable_reason VARCHAR(80) NULL AFTER ref2_standard_feedback,
  ADD COLUMN IF NOT EXISTS ref2_detailed_feedback TEXT NULL AFTER ref2_non_contactable_reason,
  ADD COLUMN IF NOT EXISTS feedback_type VARCHAR(24) NULL AFTER ref2_detailed_feedback,
  ADD COLUMN IF NOT EXISTS auto_release_request_id BIGINT UNSIGNED NULL AFTER feedback_type;

CREATE INDEX idx_cf_std_fb ON case_feedback (organization_id, standard_feedback, feedback_type);

SET FOREIGN_KEY_CHECKS = 1;
