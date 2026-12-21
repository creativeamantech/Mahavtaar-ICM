-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Seed: 001_phase1_demo_seed.sql
-- Purpose:
--   1. Seeds the two mandatory system roles (MANAGEMENT, EMPLOYEE) and base permissions.
--   2. Seeds a clearly labelled Demo Organization (is_demo = 1) with synthetic
--      clients and users for preview/QA. Never mixes with production organizations.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- 1. System Roles (Strictly Two Roles)
INSERT INTO roles (id, code, name, description) VALUES
  (1, 'MANAGEMENT', 'Management / Admin', 'Full access to authorized clients, employees, allocations, approvals, payments, reports, and settings.'),
  (2, 'EMPLOYEE', 'Employee / Field Executive', 'Access strictly to own assigned cases, permitted customer details, release/transfer requests, and own attribution.')
ON DUPLICATE KEY UPDATE
  name = VALUES(name),
  description = VALUES(description);

-- 2. Base Granular Permissions
INSERT INTO permissions (code, module, description) VALUES
  ('clients.view', 'clients', 'View authorized clients'),
  ('clients.manage', 'clients', 'Create and update client records'),
  ('users.view', 'users', 'View organization users and capacity settings'),
  ('users.manage', 'users', 'Create, update, deactivate users and assign client scope'),
  ('cases.view_all', 'cases', 'View all cases across authorized clients'),
  ('cases.view_own', 'cases', 'View only assigned cases'),
  ('allocations.execute', 'allocations', 'Execute manual, bulk, and smart distribution allocations'),
  ('releases.request', 'releases', 'Submit case release requests'),
  ('releases.decide', 'releases', 'Approve, reject, or return release requests'),
  ('transfers.request', 'transfers', 'Request or respond to case transfers'),
  ('payments.reconcile', 'payments', 'Import payments and decide Paid/Unpaid'),
  ('payments.view_own', 'payments', 'View own DAC, ECS, and SPECIAL attribution'),
  ('audit.view', 'audit', 'View immutable audit logs'),
  ('settings.manage', 'settings', 'Manage organization and system settings')
ON DUPLICATE KEY UPDATE
  module = VALUES(module),
  description = VALUES(description);

-- Map MANAGEMENT role -> all permissions
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT 1, id FROM permissions;

-- Map EMPLOYEE role -> strictly employee-permitted actions
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT 2, id FROM permissions
WHERE code IN (
  'clients.view',
  'cases.view_own',
  'releases.request',
  'transfers.request',
  'payments.view_own'
);

-- 3. Clearly Labelled Demo Organization (is_demo = 1)
INSERT INTO organizations (id, name, code, brand_color, is_demo, status)
VALUES (1, 'Mahavtaar Demo Enterprises', 'MAHAVTAAR_DEMO', '#3730A3', 1, 'ACTIVE')
ON DUPLICATE KEY UPDATE
  name = VALUES(name),
  is_demo = 1;

INSERT INTO system_settings (organization_id, setting_key, setting_value_json)
VALUES
  (1, 'session_timeout_minutes', JSON_OBJECT('value', 480)),
  (1, 'confirm_word_case_threshold', JSON_OBJECT('value', 100)),
  (1, 'default_timezone', JSON_OBJECT('value', 'Asia/Kolkata'))
ON DUPLICATE KEY UPDATE
  setting_value_json = VALUES(setting_value_json);

-- Demo Clients (synthetic fictional examples)
INSERT INTO clients (id, organization_id, name, code, contact_name, contact_email, contact_phone, status) VALUES
  (1, 1, 'Demo Bank A', 'DEMO_BANK_A', 'Suresh Kulkarni', 'operations@demobanka.example', '9820011001', 'ACTIVE'),
  (2, 1, 'Demo Finance B', 'DEMO_FIN_B', 'Meera Deshmukh', 'collections@demofinb.example', '9820011002', 'ACTIVE'),
  (3, 1, 'Demo NBFC C', 'DEMO_NBFC_C', 'Rakesh Tiwari', 'recovery@demonbfcc.example', '9820011003', 'ACTIVE')
ON DUPLICATE KEY UPDATE
  name = VALUES(name),
  status = VALUES(status);

INSERT INTO client_settings (organization_id, client_id, transfer_requires_management_approval, confirm_word_case_threshold)
VALUES
  (1, 1, 0, 100),
  (1, 2, 0, 100),
  (1, 3, 1, 100)
ON DUPLICATE KEY UPDATE
  transfer_requires_management_approval = VALUES(transfer_requires_management_approval);
