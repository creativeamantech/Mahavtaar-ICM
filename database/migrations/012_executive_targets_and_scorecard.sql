-- ============================================================================
-- Migration 012: Per-Executive Monthly Targets & Calling Scorecard Support
-- Hostinger MySQL 8.0+ / MariaDB 10.6+
-- ============================================================================

ALTER TABLE monthly_collection_targets
  ADD COLUMN IF NOT EXISTS executive_id BIGINT UNSIGNED NULL AFTER client_id;

SET @idx_exec_target_exists := (
  SELECT COUNT(*)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'monthly_collection_targets'
    AND INDEX_NAME = 'idx_targets_org_exec_month'
);

SET @sql_idx := IF(
  @idx_exec_target_exists = 0,
  'CREATE INDEX idx_targets_org_exec_month ON monthly_collection_targets (organization_id, executive_id, target_month, is_active)',
  'SELECT 1'
);
PREPARE stmt_idx FROM @sql_idx;
EXECUTE stmt_idx;
DEALLOCATE PREPARE stmt_idx;

SET @fk_exec_target_exists := (
  SELECT COUNT(*)
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'monthly_collection_targets'
    AND CONSTRAINT_NAME = 'fk_targets_executive'
);

SET @sql_fk := IF(
  @fk_exec_target_exists = 0,
  'ALTER TABLE monthly_collection_targets ADD CONSTRAINT fk_targets_executive FOREIGN KEY (executive_id) REFERENCES users(id) ON DELETE SET NULL',
  'SELECT 1'
);
PREPARE stmt_fk FROM @sql_fk;
EXECUTE stmt_fk;
DEALLOCATE PREPARE stmt_fk;
