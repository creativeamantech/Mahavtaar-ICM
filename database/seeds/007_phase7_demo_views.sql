-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Seed: 007_phase7_demo_views.sql
-- Scope: Clearly labelled Demo report bookmarks & initial reconciliation baseline
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

INSERT INTO report_bookmarks (organization_id, user_id, report_key, name, filters_json, is_shared)
SELECT 1, 1, 'city_bucket_collection', 'Demo · City + Bucket Collection Matrix', JSON_OBJECT('client_id', 'ALL'), 1
FROM DUAL
WHERE EXISTS (SELECT 1 FROM organizations WHERE id = 1 AND is_demo = 1)
  AND NOT EXISTS (SELECT 1 FROM report_bookmarks WHERE organization_id = 1 AND report_key = 'city_bucket_collection');

INSERT INTO report_bookmarks (organization_id, user_id, report_key, name, filters_json, is_shared)
SELECT 1, 1, 'executive_workload_comparison', 'Demo · Executive Workload & DAC Efficiency', JSON_OBJECT('client_id', 'ALL'), 1
FROM DUAL
WHERE EXISTS (SELECT 1 FROM organizations WHERE id = 1 AND is_demo = 1)
  AND NOT EXISTS (SELECT 1 FROM report_bookmarks WHERE organization_id = 1 AND report_key = 'executive_workload_comparison');
