-- ============================================================================
-- Mahavtaar Intelligent Case Manager
-- Seed: 005_phase5_demo_payments.sql
-- Purpose: Synthetic demo payments (DAC, ECS, SPECIAL), historical-owner
--          attributions, pending review queue, attribution exceptions, partial
--          payments, reversal example, and 1 explicitly confirmed settlement.
-- Strictly scoped to Demo Organization (id = 1).
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

INSERT INTO payment_upload_batches
  (id, organization_id, client_id, original_filename, file_hash, status, total_rows, valid_rows, error_rows, duplicate_rows, attributed_rows, exception_rows, total_amount, uploaded_by, confirmed_by, confirmed_at, completed_at)
VALUES
  (1, 1, 1, 'demo_dec_collections_bank_a.csv', SHA2('demo_pay_batch_1', 256), 'COMPLETED', 6, 6, 0, 0, 5, 1, 118500.00, 1, 1, '2026-12-18 09:00:00.000000', '2026-12-18 09:00:05.000000')
ON DUPLICATE KEY UPDATE status = VALUES(status);

-- Demo Transactions using existing seeded cases (1..8) and historical intervals
INSERT INTO payment_transactions
  (id, organization_id, client_id, case_id, agreement_id, upload_batch_id, transaction_code, source_reference, payment_idempotency_key, amount, payment_type, raw_payment_date, raw_payment_time, raw_timestamp_string, payment_ts, decision_status, decision_by, decision_at, decision_reason, attribution_status, attributed_owner_id, ownership_history_id)
SELECT
  1, 1, c.client_id, c.id, c.agreement_id, 1,
  'PAY-DEMO-0001', 'UTR-AXIS-998811',
  SHA2(CONCAT(c.client_id, '|', c.agreement_id, '|2026-10-25 06:15:00.000000|18500.00|DAC|UTR-AXIS-998811'), 256),
  18500.00, 'DAC', '2026-10-25', '11:45:00', '2026-10-25 11:45:00 IST',
  '2026-10-25 06:15:00.000000',
  'PAID', 1, '2026-12-18 10:00:00.000000', 'Verified bank settlement sheet match',
  'ATTRIBUTED',
  (SELECT oh.owner_id FROM case_ownership_history oh WHERE oh.case_id = c.id AND oh.assigned_at <= '2026-10-25 06:15:00.000000' AND (oh.released_at IS NULL OR '2026-10-25 06:15:00.000000' < oh.released_at) LIMIT 1),
  (SELECT oh.id FROM case_ownership_history oh WHERE oh.case_id = c.id AND oh.assigned_at <= '2026-10-25 06:15:00.000000' AND (oh.released_at IS NULL OR '2026-10-25 06:15:00.000000' < oh.released_at) LIMIT 1)
FROM cases c
WHERE c.organization_id = 1 AND c.id = 1
ON DUPLICATE KEY UPDATE amount = VALUES(amount);

INSERT INTO payment_transactions
  (id, organization_id, client_id, case_id, agreement_id, upload_batch_id, transaction_code, source_reference, payment_idempotency_key, amount, payment_type, raw_payment_date, raw_payment_time, raw_timestamp_string, payment_ts, decision_status, decision_by, decision_at, decision_reason, attribution_status, attributed_owner_id, ownership_history_id)
SELECT
  2, 1, c.client_id, c.id, c.agreement_id, 1,
  'PAY-DEMO-0002', 'NACH-ECS-44210',
  SHA2(CONCAT(c.client_id, '|', c.agreement_id, '|2026-11-28 05:00:00.000000|12500.00|ECS|NACH-ECS-44210'), 256),
  12500.00, 'ECS', '2026-11-28', '10:30:00', '2026-11-28 10:30:00 IST',
  '2026-11-28 05:00:00.000000',
  'PAID', 1, '2026-12-18 10:05:00.000000', 'Auto-debit ECS cleared in nodal account',
  'ATTRIBUTED',
  (SELECT oh.owner_id FROM case_ownership_history oh WHERE oh.case_id = c.id AND oh.assigned_at <= '2026-11-28 05:00:00.000000' AND (oh.released_at IS NULL OR '2026-11-28 05:00:00.000000' < oh.released_at) LIMIT 1),
  (SELECT oh.id FROM case_ownership_history oh WHERE oh.case_id = c.id AND oh.assigned_at <= '2026-11-28 05:00:00.000000' AND (oh.released_at IS NULL OR '2026-11-28 05:00:00.000000' < oh.released_at) LIMIT 1)
FROM cases c
WHERE c.organization_id = 1 AND c.id = 2
ON DUPLICATE KEY UPDATE amount = VALUES(amount);

INSERT INTO payment_transactions
  (id, organization_id, client_id, case_id, agreement_id, upload_batch_id, transaction_code, source_reference, payment_idempotency_key, amount, payment_type, raw_payment_date, raw_payment_time, raw_timestamp_string, payment_ts, decision_status, decision_by, decision_at, decision_reason, attribution_status, attributed_owner_id, ownership_history_id)
SELECT
  3, 1, c.client_id, c.id, c.agreement_id, 1,
  'PAY-DEMO-0003', 'SPL-OTS-77109',
  SHA2(CONCAT(c.client_id, '|', c.agreement_id, '|2026-12-10 08:45:00.000000|45000.00|SPECIAL|SPL-OTS-77109'), 256),
  45000.00, 'SPECIAL', '2026-12-10', '14:15:00', '2026-12-10 14:15:00 IST',
  '2026-12-10 08:45:00.000000',
  'PENDING_REVIEW', NULL, NULL, NULL,
  CASE WHEN EXISTS (SELECT 1 FROM case_ownership_history oh WHERE oh.case_id = c.id AND oh.assigned_at <= '2026-12-10 08:45:00.000000' AND (oh.released_at IS NULL OR '2026-12-10 08:45:00.000000' < oh.released_at))
       THEN 'ATTRIBUTED' ELSE 'EXCEPTION_NO_OWNER' END,
  (SELECT oh.owner_id FROM case_ownership_history oh WHERE oh.case_id = c.id AND oh.assigned_at <= '2026-12-10 08:45:00.000000' AND (oh.released_at IS NULL OR '2026-12-10 08:45:00.000000' < oh.released_at) LIMIT 1),
  (SELECT oh.id FROM case_ownership_history oh WHERE oh.case_id = c.id AND oh.assigned_at <= '2026-12-10 08:45:00.000000' AND (oh.released_at IS NULL OR '2026-12-10 08:45:00.000000' < oh.released_at) LIMIT 1)
FROM cases c
WHERE c.organization_id = 1 AND c.id = 4
ON DUPLICATE KEY UPDATE amount = VALUES(amount);

-- Exception row: payment timestamp before initial assignment (flagged EXCEPTION_NO_OWNER; never guessed)
INSERT INTO payment_transactions
  (id, organization_id, client_id, case_id, agreement_id, upload_batch_id, transaction_code, source_reference, payment_idempotency_key, amount, payment_type, raw_payment_date, raw_payment_time, raw_timestamp_string, payment_ts, decision_status, attribution_status, attributed_owner_id, ownership_history_id)
SELECT
  4, 1, c.client_id, c.id, c.agreement_id, 1,
  'PAY-DEMO-0004', 'CASH-REC-30041',
  SHA2(CONCAT(c.client_id, '|', c.agreement_id, '|2026-10-01 05:30:00.000000|9500.00|DAC|CASH-REC-30041'), 256),
  9500.00, 'DAC', '2026-10-01', '11:00:00', '2026-10-01 11:00:00 IST',
  '2026-10-01 05:30:00.000000',
  'PENDING_REVIEW', 'EXCEPTION_NO_OWNER', NULL, NULL
FROM cases c
WHERE c.organization_id = 1 AND c.id = 1
ON DUPLICATE KEY UPDATE amount = VALUES(amount);
