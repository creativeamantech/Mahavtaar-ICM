-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Seed: 003_phase3_demo_strategies.sql
-- Clearly labelled reusable Demo Allocation Strategies (Demo Org only)
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

INSERT INTO allocation_strategies
  (id, organization_id, name, description, method_code, config_json, filters_json, is_shared, is_demo, created_by)
VALUES
  (1, 1, 'Demo: POS Balanced (Equalize Rupee Exposure)',
   'Balances total Principal Outstanding across eligible executives using LPT + swap optimization.',
   'POS_BALANCED',
   JSON_OBJECT('include_existing_workload', true, 'count_tolerance_pct', 15, 'allow_capacity_override', false),
   JSON_OBJECT('assignment_state', 'UNASSIGNED'),
   1, 1, 1),
  (2, 1, 'Demo: Equal Distribution (Standard Rotation)',
   'Distributes cases equally via Hamilton largest-remainder method.',
   'EQUAL',
   JSON_OBJECT('allow_capacity_override', false),
   JSON_OBJECT('assignment_state', 'UNASSIGNED'),
   1, 1, 1),
  (3, 1, 'Demo: Bucket-Wise Balanced',
   'Partitions cases dynamically by DPD bucket and balances POS within each bucket.',
   'BUCKET_WISE',
   JSON_OBJECT('within_bucket_mode', 'POS_BALANCED', 'allow_capacity_override', false),
   NULL,
   1, 1, 1),
  (4, 1, 'Demo: Hybrid (Bucket -> City -> POS Balance -> Capacity)',
   'Multi-stage pipeline combining bucket grouping, city eligibility, POS balancing, and capacity caps.',
   'HYBRID',
   JSON_OBJECT('hybrid_rules', JSON_ARRAY('GROUP_BY_BUCKET', 'FILTER_BY_CITY', 'BALANCE_POS', 'ENFORCE_CAPACITY', 'ROUND_ROBIN_FALLBACK')),
   NULL,
   1, 1, 1)
ON DUPLICATE KEY UPDATE name = VALUES(name);
