-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Migration: 001_phase1_foundation.sql
-- Target: MySQL 8.0+ / MariaDB 10.6+ (Hostinger Shared Hosting Compatible)
-- Rules:
--   - All monetary fields use DECIMAL(15,2), never FLOAT/DOUBLE.
--   - All timestamps stored in UTC using DATETIME(6).
--   - Exactly two roles: MANAGEMENT and EMPLOYEE.
--   - Ownership intervals use half-open [assigned_at, released_at) with
--     MySQL active_flag generated column + triggers per Section 33.8.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------------------------------------------------------
-- 1. Organizations
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organizations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(160) NOT NULL,
  code VARCHAR(64) NOT NULL,
  brand_color VARCHAR(7) NOT NULL DEFAULT '#3730A3',
  logo_url VARCHAR(512) NULL,
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('ACTIVE', 'SUSPENDED') NOT NULL DEFAULT 'ACTIVE',
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_organizations_code (code),
  KEY idx_organizations_demo (is_demo, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 2. Clients (Financial Institutions per Organization)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS clients (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(160) NOT NULL,
  code VARCHAR(64) NOT NULL,
  contact_name VARCHAR(160) NULL,
  contact_email VARCHAR(191) NULL,
  contact_phone VARCHAR(20) NULL,
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_clients_org_code (organization_id, code),
  KEY idx_clients_org_status (organization_id, status),
  CONSTRAINT fk_clients_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 3. Roles & Permissions (Strictly Two Roles: MANAGEMENT and EMPLOYEE)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
  id TINYINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code ENUM('MANAGEMENT', 'EMPLOYEE') NOT NULL,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(255) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_roles_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS permissions (
  id SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(100) NOT NULL,
  module VARCHAR(64) NOT NULL,
  description VARCHAR(255) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_permissions_code (code),
  KEY idx_permissions_module (module)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id TINYINT UNSIGNED NOT NULL,
  permission_id SMALLINT UNSIGNED NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (role_id, permission_id),
  CONSTRAINT fk_rp_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
  CONSTRAINT fk_rp_perm FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 4. Users & Sessions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  role_id TINYINT UNSIGNED NOT NULL,
  employee_code VARCHAR(64) NOT NULL,
  full_name VARCHAR(160) NOT NULL,
  email VARCHAR(191) NOT NULL,
  mobile_number VARCHAR(20) NOT NULL,
  city VARCHAR(100) NULL,
  password_hash VARCHAR(255) NOT NULL,
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  theme_preference ENUM('light', 'dark', 'system') NOT NULL DEFAULT 'system',
  last_login_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_org_email (organization_id, email),
  UNIQUE KEY uq_users_org_empcode (organization_id, employee_code),
  KEY idx_users_org_role_status (organization_id, role_id, status),
  KEY idx_users_org_city (organization_id, city),
  CONSTRAINT fk_users_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_sessions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  organization_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  csrf_token CHAR(64) NOT NULL,
  ip_address VARCHAR(45) NULL,
  user_agent VARCHAR(255) NULL,
  expires_at DATETIME(6) NOT NULL,
  revoked_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_sessions_token_hash (token_hash),
  KEY idx_sessions_user_active (user_id, revoked_at, expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_sessions_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_client_permissions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  can_view TINYINT(1) NOT NULL DEFAULT 1,
  can_work TINYINT(1) NOT NULL DEFAULT 1,
  granted_by BIGINT UNSIGNED NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ucp_user_client (user_id, client_id),
  KEY idx_ucp_org_client (organization_id, client_id),
  CONSTRAINT fk_ucp_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_ucp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_ucp_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
  CONSTRAINT fk_ucp_granted_by FOREIGN KEY (granted_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 5. Audit Logs (Immutable Append-Only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NULL,
  user_id BIGINT UNSIGNED NULL,
  role_code ENUM('MANAGEMENT', 'EMPLOYEE', 'SYSTEM') NOT NULL DEFAULT 'SYSTEM',
  action VARCHAR(120) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id VARCHAR(100) NULL,
  before_json JSON NULL,
  after_json JSON NULL,
  ip_address VARCHAR(45) NULL,
  request_id VARCHAR(64) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_audit_org_created (organization_id, created_at),
  KEY idx_audit_org_action (organization_id, action, created_at),
  KEY idx_audit_entity (entity_type, entity_id),
  KEY idx_audit_request (request_id),
  CONSTRAINT fk_audit_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 6. Master Case Record (Canonical Agreement ID per Organization + Client)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cases (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  agreement_id VARCHAR(100) NOT NULL,
  customer_name VARCHAR(191) NOT NULL,
  mobile_number VARCHAR(20) NOT NULL,
  city VARCHAR(100) NOT NULL,
  bucket VARCHAR(64) NOT NULL,
  emi_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  principal_outstanding DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  approximate_foreclosure_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  current_owner_id BIGINT UNSIGNED NULL,
  case_status ENUM(
    'UNASSIGNED',
    'ACTIVE',
    'RELEASE_REQUESTED',
    'READY_TO_ASSIGN',
    'ALREADY_PAID',
    'ROLLBACK_ASSIGNED',
    'ROLLBACK_CLOSED',
    'RESTRICTED'
  ) NOT NULL DEFAULT 'UNASSIGNED',
  settlement_status ENUM(
    'UNSETTLED',
    'PARTIAL_PAID',
    'PENDING_CONFIRMATION',
    'CONFIRMED_SETTLED'
  ) NOT NULL DEFAULT 'UNSETTLED',
  is_locked TINYINT(1) NOT NULL DEFAULT 0,
  row_version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_cases_org_client_agreement (organization_id, client_id, agreement_id),
  KEY idx_cases_org_status (organization_id, case_status),
  KEY idx_cases_org_owner_status (organization_id, current_owner_id, case_status),
  KEY idx_cases_org_bucket_city (organization_id, bucket, city),
  KEY idx_cases_client_status (client_id, case_status),
  CONSTRAINT fk_cases_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cases_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cases_owner FOREIGN KEY (current_owner_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 7. Case Ownership History (Section 33.8 Immutable Half-Open Intervals)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS case_ownership_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  case_id BIGINT UNSIGNED NOT NULL,
  owner_id BIGINT UNSIGNED NOT NULL,
  assigned_at DATETIME(6) NOT NULL,
  released_at DATETIME(6) NULL,
  active_flag TINYINT AS (IF(released_at IS NULL, 1, NULL)) STORED,
  assignment_type ENUM(
    'INITIAL_ASSIGN',
    'MANUAL_ASSIGN',
    'SMART_ALLOCATION',
    'BULK_EXCEL',
    'BULK_PASTE',
    'SHUFFLE_REDISTRIBUTION',
    'TRANSFER_ACCEPTED',
    'MANAGEMENT_REASSIGN',
    'ROLLBACK_ASSIGN'
  ) NOT NULL,
  assigned_by BIGINT UNSIGNED NOT NULL,
  assignment_batch_id BIGINT UNSIGNED NULL,
  transfer_reference BIGINT UNSIGNED NULL,
  release_reference BIGINT UNSIGNED NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_case_active_owner (case_id, active_flag),
  KEY idx_coh_case_interval (case_id, assigned_at, released_at),
  KEY idx_coh_owner_interval (owner_id, assigned_at, released_at),
  KEY idx_coh_org_client (organization_id, client_id),
  CONSTRAINT chk_coh_interval CHECK (released_at IS NULL OR released_at >= assigned_at),
  CONSTRAINT fk_coh_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT,
  CONSTRAINT fk_coh_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_coh_case FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE RESTRICT,
  CONSTRAINT fk_coh_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_coh_assigned_by FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 8. Settings & Executive Capacity
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS system_settings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  setting_key VARCHAR(100) NOT NULL,
  setting_value_json JSON NOT NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_sys_settings_org_key (organization_id, setting_key),
  CONSTRAINT fk_sys_settings_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_sys_settings_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS client_settings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  transfer_requires_management_approval TINYINT(1) NOT NULL DEFAULT 0,
  confirm_word_case_threshold INT UNSIGNED NOT NULL DEFAULT 100,
  settings_json JSON NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_client_settings (organization_id, client_id),
  CONSTRAINT fk_cs_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_cs_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS executive_capacity_settings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  max_active_cases INT UNSIGNED NOT NULL DEFAULT 100,
  max_active_pos DECIMAL(15,2) NOT NULL DEFAULT 50000000.00,
  allocation_weight DECIMAL(7,4) NOT NULL DEFAULT 1.0000,
  eligible_cities_json JSON NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_exec_cap_user (organization_id, user_id),
  CONSTRAINT fk_exec_cap_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_exec_cap_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 9. Idempotency Keys (Section 31.2)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NULL,
  endpoint VARCHAR(160) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  response_status SMALLINT UNSIGNED NOT NULL,
  response_body_json MEDIUMTEXT NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  expires_at DATETIME(6) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_idempotency (organization_id, endpoint, idempotency_key),
  KEY idx_idempotency_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 10. Section 33.8 Triggers on case_ownership_history & audit_logs
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_coh_prevent_delete;
DROP TRIGGER IF EXISTS trg_coh_immutable_update;
DROP TRIGGER IF EXISTS trg_audit_prevent_update;
DROP TRIGGER IF EXISTS trg_audit_prevent_delete;

DELIMITER $$

CREATE TRIGGER trg_coh_prevent_delete
BEFORE DELETE ON case_ownership_history
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'OWNERSHIP_HISTORY_IMMUTABLE: Deletion of ownership history rows is prohibited.';
END$$

CREATE TRIGGER trg_coh_immutable_update
BEFORE UPDATE ON case_ownership_history
FOR EACH ROW
BEGIN
  -- Only allow closing an open interval (released_at transitioning from NULL -> non-NULL once)
  IF OLD.released_at IS NOT NULL THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'OWNERSHIP_HISTORY_IMMUTABLE: Closed ownership intervals cannot be modified.';
  END IF;

  IF NEW.released_at IS NULL
     OR NEW.organization_id <> OLD.organization_id
     OR NEW.client_id <> OLD.client_id
     OR NEW.case_id <> OLD.case_id
     OR NEW.owner_id <> OLD.owner_id
     OR NEW.assigned_at <> OLD.assigned_at
     OR NEW.assignment_type <> OLD.assignment_type
     OR NEW.assigned_by <> OLD.assigned_by THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'OWNERSHIP_HISTORY_IMMUTABLE: Only closing released_at on an open interval is permitted.';
  END IF;

  IF NEW.released_at < OLD.assigned_at THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'OWNERSHIP_INVALID_INTERVAL: released_at cannot precede assigned_at.';
  END IF;
END$$

CREATE TRIGGER trg_audit_prevent_update
BEFORE UPDATE ON audit_logs
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'AUDIT_LOG_IMMUTABLE: Audit logs cannot be updated.';
END$$

CREATE TRIGGER trg_audit_prevent_delete
BEFORE DELETE ON audit_logs
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'AUDIT_LOG_IMMUTABLE: Audit logs cannot be deleted.';
END$$

DELIMITER ;

SET FOREIGN_KEY_CHECKS = 1;
