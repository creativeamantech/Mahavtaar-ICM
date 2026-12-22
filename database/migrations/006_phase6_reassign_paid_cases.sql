-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 006_phase6_reassign_paid_cases.sql
-- Target: MySQL 8.0+ / MariaDB 10.6+ (Hostinger Shared Hosting Compatible)
-- Module: Management-only Reassign Paid Cases (Replaces Rollback)
-- Rules:
--   - Reassignment never alters historical DAC/ECS/SPECIAL transactions or credits
--   - Reassignment never auto-reopens a CONFIRMED_SETTLED case or alters settlement_status
--   - Existing open ownership interval is closed & a new [assigned_at, released_at) interval opens
--   - Stores complete immutable Reassignment History with ownership references
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS paid_case_reassignments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  reassignment_code VARCHAR(80) NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  agreement_id VARCHAR(100) NOT NULL,
  previous_executive_id BIGINT UNSIGNED NULL,
  new_executive_id BIGINT UNSIGNED NOT NULL,
  reassigned_by BIGINT UNSIGNED NOT NULL,
  reassigned_at DATETIME(6) NOT NULL,
  reason TEXT NOT NULL,
  previous_ownership_history_id BIGINT UNSIGNED NULL,
  new_ownership_history_id BIGINT UNSIGNED NOT NULL,
  settlement_status_snapshot VARCHAR(40) NOT NULL,
  case_status_snapshot VARCHAR(40) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_pcr_org_code (organization_id, reassignment_code),
  KEY idx_pcr_org_time (organization_id, reassigned_at),
  KEY idx_pcr_case_time (case_id, reassigned_at),
  KEY idx_pcr_new_exec (organization_id, new_executive_id, reassigned_at),
  KEY idx_pcr_prev_exec (organization_id, previous_executive_id, reassigned_at),
  CONSTRAINT fk_pcr_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_pcr_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pcr_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pcr_prev_exec FOREIGN KEY (previous_executive_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_pcr_new_exec FOREIGN KEY (new_executive_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pcr_by FOREIGN KEY (reassigned_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_pcr_prev_oh FOREIGN KEY (previous_ownership_history_id) REFERENCES case_ownership_history(id) ON DELETE SET NULL,
  CONSTRAINT fk_pcr_new_oh FOREIGN KEY (new_ownership_history_id) REFERENCES case_ownership_history(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
