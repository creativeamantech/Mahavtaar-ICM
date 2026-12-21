-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 004_phase4_releases_and_transfers.sql
-- Target: MySQL 8.0+ / MariaDB 10.6+ (Hostinger Shared Hosting Compatible)
-- Phase 4: Release Requests, Configurable Reasons, Ready-to-Assign Pool,
--          Transfer Requests (Atomic Batch & Approval Workflow)
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------------------------------------------------------
-- 1. Configurable Release Reasons (Org-Scoped)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS release_reasons (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  label VARCHAR(140) NOT NULL,
  is_system_default TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_release_reasons_org_label (organization_id, label),
  KEY idx_release_reasons_active (organization_id, is_active),
  CONSTRAINT fk_rr_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_rr_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 2. Release Requests (Section 10 & State Machine 32.2)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS release_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  requested_by BIGINT UNSIGNED NOT NULL,
  current_owner_id BIGINT UNSIGNED NOT NULL,
  release_reason_id BIGINT UNSIGNED NULL,
  reason_text VARCHAR(160) NOT NULL,
  remarks TEXT NOT NULL,
  last_action_feedback VARCHAR(500) NOT NULL,
  status ENUM(
    'PENDING',
    'NEEDS_CLARIFICATION',
    'APPROVED',
    'REJECTED',
    'WITHDRAWN'
  ) NOT NULL DEFAULT 'PENDING',
  clarification_message TEXT NULL,
  clarification_reply TEXT NULL,
  decision_by BIGINT UNSIGNED NULL,
  decision_reason TEXT NULL,
  submitted_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  decided_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_rel_req_org_status (organization_id, status, submitted_at),
  KEY idx_rel_req_case (case_id, status),
  KEY idx_rel_req_requester (requested_by, status),
  KEY idx_rel_req_client (client_id, status),
  CONSTRAINT fk_rel_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_rel_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rel_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rel_requester FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rel_owner FOREIGN KEY (current_owner_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rel_reason FOREIGN KEY (release_reason_id) REFERENCES release_reasons(id) ON DELETE SET NULL,
  CONSTRAINT fk_rel_decision_by FOREIGN KEY (decision_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 3. Release Request Events (Clarification & Decision Thread)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS release_request_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  release_request_id BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  event_type ENUM(
    'SUBMITTED',
    'CLARIFICATION_REQUESTED',
    'CLARIFICATION_REPLIED',
    'APPROVED',
    'REJECTED',
    'WITHDRAWN'
  ) NOT NULL,
  message TEXT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_rre_request (release_request_id, created_at),
  CONSTRAINT fk_rre_request FOREIGN KEY (release_request_id) REFERENCES release_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_rre_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_rre_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 4. Transfer Requests (Section 14 & State Machine 32.3)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS transfer_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  requesting_user_id BIGINT UNSIGNED NOT NULL,
  receiving_user_id BIGINT UNSIGNED NOT NULL,
  reason TEXT NOT NULL,
  status ENUM(
    'PENDING_RECIPIENT',
    'PENDING_MANAGEMENT',
    'ACCEPTED',
    'APPROVED',
    'REJECTED',
    'CANCELLED'
  ) NOT NULL DEFAULT 'PENDING_RECIPIENT',
  requires_management_approval TINYINT(1) NOT NULL DEFAULT 0,
  recipient_decision_reason TEXT NULL,
  recipient_decided_at DATETIME(6) NULL,
  management_decision_by BIGINT UNSIGNED NULL,
  management_decision_reason TEXT NULL,
  management_decided_at DATETIME(6) NULL,
  final_ownership_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_tr_org_status (organization_id, status, created_at),
  KEY idx_tr_requester (requesting_user_id, status),
  KEY idx_tr_receiver (receiving_user_id, status),
  CONSTRAINT fk_tr_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_tr_requester FOREIGN KEY (requesting_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_tr_receiver FOREIGN KEY (receiving_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_tr_mgmt_decider FOREIGN KEY (management_decision_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 5. Transfer Request Items (Atomic Batch Line Items)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS transfer_request_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  transfer_request_id BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  agreement_id VARCHAR(100) NOT NULL,
  case_row_version INT UNSIGNED NOT NULL,
  item_status ENUM('PENDING', 'TRANSFERRED', 'FAILED_INELIGIBLE', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
  ineligible_reason VARCHAR(255) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_tri_req_case (transfer_request_id, case_id),
  KEY idx_tri_case (case_id, item_status),
  CONSTRAINT fk_tri_req FOREIGN KEY (transfer_request_id) REFERENCES transfer_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_tri_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_tri_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_tri_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
