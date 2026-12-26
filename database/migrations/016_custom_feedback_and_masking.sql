-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 016_custom_feedback_and_masking.sql
-- Purpose: Management-only custom feedback taxonomy options merged with the
--          locked official defaults for Standard Feedback, Non Contactable
--          Reasons, and Feedback Type.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS custom_feedback_options (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  category ENUM('STANDARD_FEEDBACK','NON_CONTACTABLE_REASON','FEEDBACK_TYPE') NOT NULL,
  label VARCHAR(80) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_cfo_org_cat_label (organization_id, category, label),
  KEY idx_cfo_org_active (organization_id, category, is_active),
  CONSTRAINT fk_cfo_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_cfo_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
