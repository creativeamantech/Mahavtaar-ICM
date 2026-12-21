<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Support\Http;
use PDO;

final class RollbackController
{
    private static function computeOriginalCreditPayload(PDO $pdo, int $caseId): array
    {
        $ohStmt = $pdo->prepare(
            'SELECT oh.id, oh.owner_id, u.full_name AS owner_name, u.employee_code AS owner_code,
                    oh.assigned_at, oh.released_at, oh.assignment_type
             FROM case_ownership_history oh
             INNER JOIN users u ON u.id = oh.owner_id
             WHERE oh.case_id = :cid
             ORDER BY oh.assigned_at ASC, oh.id ASC'
        );
        $ohStmt->execute([':cid' => $caseId]);
        $ownershipHistory = $ohStmt->fetchAll();

        $txStmt = $pdo->prepare(
            'SELECT pt.*, u.full_name AS attributed_owner_name, u.employee_code AS attributed_owner_code
             FROM payment_transactions pt
             LEFT JOIN users u ON u.id = pt.attributed_owner_id
             WHERE pt.case_id = :cid
             ORDER BY pt.payment_ts ASC, pt.id ASC'
        );
        $txStmt->execute([':cid' => $caseId]);
        $payments = $txStmt->fetchAll();

        $dacCents = 0;
        $ecsCents = 0;
        $specialCents = 0;
        $reversedCents = 0;
        $paidTx = [];

        foreach ($payments as $p) {
            $cents = (int)round((float)$p['amount'] * 100);
            if ($p['decision_status'] === 'PAID') {
                $paidTx[] = $p;
                if ($p['payment_type'] === 'DAC') {
                    $dacCents += $cents;
                } elseif ($p['payment_type'] === 'ECS') {
                    $ecsCents += $cents;
                } elseif ($p['payment_type'] === 'SPECIAL') {
                    $specialCents += $cents;
                }
            } elseif ($p['decision_status'] === 'REVERSED') {
                $reversedCents += $cents;
            }
        }

        $settleStmt = $pdo->prepare(
            'SELECT cs.*, u.full_name AS confirmed_by_name
             FROM case_settlements cs
             LEFT JOIN users u ON u.id = cs.confirmed_by
             WHERE cs.case_id = :cid AND cs.is_active = 1
             ORDER BY cs.id DESC LIMIT 1'
        );
        $settleStmt->execute([':cid' => $caseId]);
        $settlement = $settleStmt->fetch() ?: null;

        $revStmt = $pdo->prepare(
            'SELECT pr.*, u.full_name AS reversed_by_name
             FROM payment_reversals pr
             LEFT JOIN users u ON u.id = pr.reversed_by
             WHERE pr.case_id = :cid
             ORDER BY pr.reversed_at DESC'
        );
        $revStmt->execute([':cid' => $caseId]);
        $reversals = $revStmt->fetchAll();

        $lastPaid = !empty($paidTx) ? end($paidTx) : null;
        $lastOh = !empty($ownershipHistory) ? end($ownershipHistory) : null;

        return [
            'ownership_history' => $ownershipHistory,
            'payments' => $payments,
            'reversals' => $reversals,
            'settlement' => $settlement,
            'dac_paid_total' => number_format($dacCents / 100, 2, '.', ''),
            'ecs_paid_total' => number_format($ecsCents / 100, 2, '.', ''),
            'special_paid_total' => number_format($specialCents / 100, 2, '.', ''),
            'reversed_total' => number_format($reversedCents / 100, 2, '.', ''),
            'primary_owner_id' => $lastPaid['attributed_owner_id'] ?? ($lastOh['owner_id'] ?? null),
            'primary_owner_name' => $lastPaid['attributed_owner_name'] ?? ($lastOh['owner_name'] ?? null),
            'primary_owner_code' => $lastPaid['attributed_owner_code'] ?? ($lastOh['owner_code'] ?? null),
            'primary_oh_id' => $lastPaid['ownership_history_id'] ?? ($lastOh['id'] ?? null),
            'primary_tx_id' => $lastPaid['id'] ?? null,
            'primary_payment_type' => $lastPaid['payment_type'] ?? 'DAC',
            'total_paid_all_types' => number_format(($dacCents + $ecsCents + $specialCents) / 100, 2, '.', ''),
        ];
    }

    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $orgId = (int)$ctx['organization_id'];
        $userId = (int)$ctx['user_id'];
        $isMgmt = $ctx['role'] === 'MANAGEMENT';
        $pg = Http::paginationParams();

        $where = ['rb.organization_id = :org_id'];
        $params = [':org_id' => $orgId];

        if (!$isMgmt) {
            $where[] = 'rb.current_rollback_executive_id = :self_uid';
            $params[':self_uid'] = $userId;
        } else {
            $execId = (int)($_GET['executive_id'] ?? 0);
            if ($execId > 0) {
                $where[] = 'rb.current_rollback_executive_id = :exec_id';
                $params[':exec_id'] = $execId;
            }
            $clientId = (int)($_GET['client_id'] ?? 0);
            if ($clientId > 0) {
                $where[] = 'rb.client_id = :client_id';
                $params[':client_id'] = $clientId;
            }
        }

        $status = strtoupper(trim((string)($_GET['status'] ?? 'ACTIVE')));
        if ($status === 'ACTIVE') {
            $where[] = "rb.rollback_status IN ('ROLLBACK_ASSIGNED','IN_PROGRESS','ESCALATED')";
        } elseif (in_array($status, ['ROLLBACK_ASSIGNED', 'IN_PROGRESS', 'ESCALATED', 'ROLLBACK_CLOSED'], true)) {
            $where[] = 'rb.rollback_status = :rb_status';
            $params[':rb_status'] = $status;
        }

        $city = trim((string)($_GET['city'] ?? ''));
        if ($city !== '') {
            $where[] = 'c.city = :city';
            $params[':city'] = $city;
        }

        $bucket = trim((string)($_GET['bucket'] ?? ''));
        if ($bucket !== '') {
            $where[] = 'c.bucket = :bucket';
            $params[':bucket'] = $bucket;
        }

        $q = trim((string)($_GET['q'] ?? ''));
        if ($q !== '') {
            $where[] = '(c.agreement_id LIKE :q1 OR c.customer_name LIKE :q2 OR rb.rollback_code LIKE :q3)';
            $like = '%' . $q . '%';
            $params[':q1'] = $like;
            $params[':q2'] = $like;
            $params[':q3'] = $like;
        }

        $whereSql = implode(' AND ', $where);

        $countStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM rollback_cases rb
             INNER JOIN cases c ON c.id = rb.case_id
             WHERE {$whereSql}"
        );
        $countStmt->execute($params);
        $total = (int)$countStmt->fetchColumn();

        $sql = "SELECT rb.*, c.agreement_id, c.customer_name, c.mobile_number, c.city, c.bucket,
                       c.principal_outstanding, c.approximate_foreclosure_amount, c.case_status, c.settlement_status,
                       cl.name AS client_name, cl.code AS client_code,
                       orig_u.full_name AS original_owner_name, orig_u.employee_code AS original_owner_code,
                       rb_u.full_name AS rollback_executive_name, rb_u.employee_code AS rollback_executive_code,
                       ab_u.full_name AS assigned_by_name, cb_u.full_name AS closed_by_name
                FROM rollback_cases rb
                INNER JOIN cases c ON c.id = rb.case_id
                INNER JOIN clients cl ON cl.id = rb.client_id
                LEFT JOIN users orig_u ON orig_u.id = rb.original_owner_id
                LEFT JOIN users rb_u ON rb_u.id = rb.current_rollback_executive_id
                LEFT JOIN users ab_u ON ab_u.id = rb.assigned_by
                LEFT JOIN users cb_u ON cb_u.id = rb.closed_by
                WHERE {$whereSql}
                ORDER BY rb.rollback_assigned_at DESC, rb.id DESC
                LIMIT {$pg['per_page']} OFFSET {$pg['offset']}";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $rows = $stmt->fetchAll();

        $meta = Http::paginationMeta($pg['page'], $pg['per_page'], $total);
        Http::success($rows, $meta);
    }

    public static function eligibleCases(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireManagement($pdo, false);
        $orgId = (int)$ctx['organization_id'];

        $where = [
            'c.organization_id = :org_id',
            "c.case_status = 'ALREADY_PAID'",
            "c.settlement_status = 'CONFIRMED_SETTLED'",
            'NOT EXISTS (SELECT 1 FROM rollback_cases rb WHERE rb.case_id = c.id AND rb.is_active = 1 AND rb.rollback_status <> \'ROLLBACK_CLOSED\')',
        ];
        $params = [':org_id' => $orgId];

        $clientId = (int)($_GET['client_id'] ?? 0);
        if ($clientId > 0) {
            $where[] = 'c.client_id = :client_id';
            $params[':client_id'] = $clientId;
        }
        $q = trim((string)($_GET['q'] ?? ''));
        if ($q !== '') {
            $where[] = '(c.agreement_id LIKE :q1 OR c.customer_name LIKE :q2)';
            $params[':q1'] = '%' . $q . '%';
            $params[':q2'] = '%' . $q . '%';
        }

        $whereSql = implode(' AND ', $where);
        $stmt = $pdo->prepare(
            "SELECT c.id AS case_id, c.agreement_id, c.client_id, cl.name AS client_name, cl.code AS client_code,
                    c.customer_name, c.city, c.bucket, c.principal_outstanding, c.approximate_foreclosure_amount,
                    c.case_status, c.settlement_status,
                    cs.confirmed_paid_total, cs.settlement_amount, cs.confirmed_at AS settled_at,
                    COALESCE((SELECT SUM(pt.amount) FROM payment_transactions pt WHERE pt.case_id = c.id AND pt.decision_status = 'PAID' AND pt.payment_type = 'DAC'), 0.00) AS paid_dac,
                    COALESCE((SELECT SUM(pt.amount) FROM payment_transactions pt WHERE pt.case_id = c.id AND pt.decision_status = 'PAID' AND pt.payment_type = 'ECS'), 0.00) AS paid_ecs,
                    COALESCE((SELECT SUM(pt.amount) FROM payment_transactions pt WHERE pt.case_id = c.id AND pt.decision_status = 'PAID' AND pt.payment_type = 'SPECIAL'), 0.00) AS paid_special,
                    (SELECT u.full_name FROM case_ownership_history oh INNER JOIN users u ON u.id = oh.owner_id WHERE oh.case_id = c.id ORDER BY oh.assigned_at DESC LIMIT 1) AS original_owner_name,
                    (SELECT u.employee_code FROM case_ownership_history oh INNER JOIN users u ON u.id = oh.owner_id WHERE oh.case_id = c.id ORDER BY oh.assigned_at DESC LIMIT 1) AS original_owner_code
             FROM cases c
             INNER JOIN clients cl ON cl.id = c.client_id
             LEFT JOIN case_settlements cs ON cs.case_id = c.id AND cs.is_active = 1
             WHERE {$whereSql}
             ORDER BY cs.confirmed_at DESC, c.id DESC
             LIMIT 100"
        );
        $stmt->execute($params);
        Http::success($stmt->fetchAll());
    }

    public static function show(PDO $pdo, int $rollbackId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $orgId = (int)$ctx['organization_id'];
        $userId = (int)$ctx['user_id'];

        $stmt = $pdo->prepare(
            "SELECT rb.*, c.agreement_id, c.customer_name, c.mobile_number, c.city, c.bucket,
                    c.emi_amount, c.principal_outstanding, c.approximate_foreclosure_amount,
                    c.case_status, c.settlement_status, c.is_locked,
                    cl.name AS client_name, cl.code AS client_code,
                    orig_u.full_name AS original_owner_name, orig_u.employee_code AS original_owner_code,
                    rb_u.full_name AS rollback_executive_name, rb_u.employee_code AS rollback_executive_code,
                    ab_u.full_name AS assigned_by_name, cb_u.full_name AS closed_by_name
             FROM rollback_cases rb
             INNER JOIN cases c ON c.id = rb.case_id
             INNER JOIN clients cl ON cl.id = rb.client_id
             LEFT JOIN users orig_u ON orig_u.id = rb.original_owner_id
             LEFT JOIN users rb_u ON rb_u.id = rb.current_rollback_executive_id
             LEFT JOIN users ab_u ON ab_u.id = rb.assigned_by
             LEFT JOIN users cb_u ON cb_u.id = rb.closed_by
             WHERE rb.id = :id AND rb.organization_id = :org_id
             LIMIT 1"
        );
        $stmt->execute([':id' => $rollbackId, ':org_id' => $orgId]);
        $rb = $stmt->fetch();
        if (!$rb) {
            Http::error(404, 'ROLLBACK_NOT_FOUND', 'Rollback case record not found.');
        }

        if ($ctx['role'] !== 'MANAGEMENT' && (int)$rb['current_rollback_executive_id'] !== $userId) {
            Http::error(403, 'FORBIDDEN', 'You can only inspect rollback cases assigned to you.');
        }

        $caseId = (int)$rb['case_id'];
        $credit = self::computeOriginalCreditPayload($pdo, $caseId);

        $aStmt = $pdo->prepare(
            'SELECT rba.*, u.full_name AS rollback_executive_name, u.employee_code AS rollback_executive_code,
                    ab.full_name AS assigned_by_name
             FROM rollback_assignments rba
             INNER JOIN users u ON u.id = rba.rollback_executive_id
             LEFT JOIN users ab ON ab.id = rba.assigned_by
             WHERE rba.rollback_case_id = :rb_id
             ORDER BY rba.assigned_at DESC, rba.id DESC'
        );
        $aStmt->execute([':rb_id' => $rollbackId]);

        $hStmt = $pdo->prepare(
            'SELECT rbh.*, u.full_name AS actor_name, u.employee_code AS actor_code
             FROM rollback_history rbh
             LEFT JOIN users u ON u.id = rbh.actor_id
             WHERE rbh.rollback_case_id = :rb_id
             ORDER BY rbh.created_at DESC, rbh.id DESC'
        );
        $hStmt->execute([':rb_id' => $rollbackId]);

        Http::success([
            'rollback_case' => $rb,
            'original_credit' => [
                'original_owner_id' => $rb['original_owner_id'],
                'original_owner_name' => $rb['original_owner_name'] ?? $credit['primary_owner_name'],
                'original_owner_code' => $rb['original_owner_code'] ?? $credit['primary_owner_code'],
                'original_payment_amount' => $rb['original_payment_amount'],
                'original_payment_type' => $rb['original_payment_type'],
                'dac_paid_total' => $credit['dac_paid_total'],
                'ecs_paid_total' => $credit['ecs_paid_total'],
                'special_paid_total' => $credit['special_paid_total'],
                'reversed_total' => $credit['reversed_total'],
                'ownership_history' => $credit['ownership_history'],
                'payments' => $credit['payments'],
                'settlement' => $credit['settlement'],
            ],
            'assignments' => $aStmt->fetchAll(),
            'history' => $hStmt->fetchAll(),
            'reversals' => $credit['reversals'],
        ]);
    }

    public static function assign(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireManagement($pdo, true);
        $orgId = (int)$ctx['organization_id'];
        $actorId = (int)$ctx['user_id'];
        $body = Http::jsonBody();

        $idemKey = Http::checkIdempotency($pdo, $orgId, $actorId, 'POST /api/v1/rollback/assign', $body);
        if ($idemKey !== null) {
            // If cached response already emitted, checkIdempotency returned it
        }

        $rawIds = $body['case_ids'] ?? [];
        if (!is_array($rawIds) || empty($rawIds)) {
            Http::error(422, 'VALIDATION_ERROR', 'Select at least one ALREADY_PAID case to assign for rollback.');
        }
        $caseIds = array_values(array_unique(array_filter(array_map('intval', $rawIds), fn($v) => $v > 0)));
        $execId = (int)($body['rollback_executive_id'] ?? 0);
        $remarks = trim((string)($body['remarks'] ?? ''));

        if (empty($caseIds) || $execId <= 0 || $remarks === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Rollback executive, valid case selection, and rollback remarks are mandatory.');
        }

        // Verify active employee
        $uStmt = $pdo->prepare(
            "SELECT u.id, u.full_name, u.employee_code, u.status, r.code AS role_code
             FROM users u INNER JOIN roles r ON r.id = u.role_id
             WHERE u.id = :uid AND u.organization_id = :org_id LIMIT 1"
        );
        $uStmt->execute([':uid' => $execId, ':org_id' => $orgId]);
        $exec = $uStmt->fetch();
        if (!$exec || $exec['status'] !== 'ACTIVE' || $exec['role_code'] !== 'EMPLOYEE') {
            Http::error(422, 'INVALID_EXECUTIVE', 'Rollback executive must be an active Employee.');
        }

        $pdo->beginTransaction();
        try {
            $createdIds = [];
            $nowUtc = gmdate('Y-m-d H:i:s.000000');

            foreach ($caseIds as $cid) {
                $cStmt = $pdo->prepare(
                    'SELECT * FROM cases WHERE id = :cid AND organization_id = :org_id FOR UPDATE'
                );
                $cStmt->execute([':cid' => $cid, ':org_id' => $orgId]);
                $caseRow = $cStmt->fetch();
                if (!$caseRow) {
                    $pdo->rollBack();
                    Http::error(404, 'CASE_NOT_FOUND', "Case #{$cid} was not found.");
                }
                if ($caseRow['case_status'] !== 'ALREADY_PAID' || $caseRow['settlement_status'] !== 'CONFIRMED_SETTLED') {
                    $pdo->rollBack();
                    Http::error(
                        409,
                        'INVALID_CASE_STATE',
                        "Agreement {$caseRow['agreement_id']} must be ALREADY_PAID / CONFIRMED_SETTLED before rollback assignment."
                    );
                }

                // Verify executive has client permission
                $permStmt = $pdo->prepare(
                    'SELECT 1 FROM user_client_permissions WHERE user_id = :uid AND client_id = :cl_id LIMIT 1'
                );
                $permStmt->execute([':uid' => $execId, ':cl_id' => (int)$caseRow['client_id']]);
                if (!$permStmt->fetchColumn()) {
                    $pdo->rollBack();
                    Http::error(403, 'FORBIDDEN_CLIENT_SCOPE', "Selected executive is not authorized for client #{$caseRow['client_id']}.");
                }

                $dupStmt = $pdo->prepare(
                    "SELECT 1 FROM rollback_cases WHERE case_id = :cid AND rollback_status <> 'ROLLBACK_CLOSED' AND is_active = 1 LIMIT 1"
                );
                $dupStmt->execute([':cid' => $cid]);
                if ($dupStmt->fetchColumn()) {
                    $pdo->rollBack();
                    Http::error(409, 'ROLLBACK_ALREADY_ACTIVE', "Agreement {$caseRow['agreement_id']} already has an active rollback.");
                }

                $cycleStmt = $pdo->prepare('SELECT COALESCE(MAX(cycle_no), 0) + 1 FROM rollback_cases WHERE case_id = :cid');
                $cycleStmt->execute([':cid' => $cid]);
                $cycleNo = (int)$cycleStmt->fetchColumn();

                $credit = self::computeOriginalCreditPayload($pdo, $cid);
                $rbCode = sprintf('RB-%d-%04d', $orgId, random_int(1000, 9999)) . '-' . $cid;

                $insRb = $pdo->prepare(
                    'INSERT INTO rollback_cases (
                        organization_id, client_id, case_id, cycle_no, rollback_code,
                        original_owner_id, original_ownership_history_id, original_payment_transaction_id,
                        original_payment_amount, original_payment_type, original_credit_snapshot_json,
                        rollback_status, current_rollback_executive_id, rollback_assigned_at,
                        rollback_remarks, assigned_by, is_active
                    ) VALUES (
                        :org_id, :cl_id, :cid, :cycle_no, :rb_code,
                        :orig_owner, :orig_oh, :orig_tx,
                        :orig_amt, :orig_type, :snapshot_json,
                        \'ROLLBACK_ASSIGNED\', :exec_id, :assigned_at,
                        :remarks, :actor_id, 1
                    )'
                );
                $insRb->execute([
                    ':org_id' => $orgId,
                    ':cl_id' => (int)$caseRow['client_id'],
                    ':cid' => $cid,
                    ':cycle_no' => $cycleNo,
                    ':rb_code' => $rbCode,
                    ':orig_owner' => $credit['primary_owner_id'],
                    ':orig_oh' => $credit['primary_oh_id'],
                    ':orig_tx' => $credit['primary_tx_id'],
                    ':orig_amt' => $credit['total_paid_all_types'],
                    ':orig_type' => $credit['primary_payment_type'],
                    ':snapshot_json' => json_encode([
                        'original_owner_id' => $credit['primary_owner_id'],
                        'original_owner_name' => $credit['primary_owner_name'],
                        'dac_paid_total' => $credit['dac_paid_total'],
                        'ecs_paid_total' => $credit['ecs_paid_total'],
                        'special_paid_total' => $credit['special_paid_total'],
                    ]),
                    ':exec_id' => $execId,
                    ':assigned_at' => $nowUtc,
                    ':remarks' => $remarks,
                    ':actor_id' => $actorId,
                ]);
                $rbId = (int)$pdo->lastInsertId();
                $createdIds[] = $rbId;

                $pdo->prepare(
                    'INSERT INTO rollback_assignments (
                        organization_id, client_id, rollback_case_id, case_id, rollback_executive_id,
                        assigned_by, assigned_at, remarks, is_active
                    ) VALUES (:org_id, :cl_id, :rb_id, :cid, :exec_id, :actor_id, :assigned_at, :remarks, 1)'
                )->execute([
                    ':org_id' => $orgId,
                    ':cl_id' => (int)$caseRow['client_id'],
                    ':rb_id' => $rbId,
                    ':cid' => $cid,
                    ':exec_id' => $execId,
                    ':actor_id' => $actorId,
                    ':assigned_at' => $nowUtc,
                    ':remarks' => $remarks,
                ]);

                $pdo->prepare(
                    "INSERT INTO rollback_history (
                        organization_id, client_id, rollback_case_id, case_id, event_type,
                        from_status, to_status, actor_id, remarks, metadata_json, created_at
                    ) VALUES (:org_id, :cl_id, :rb_id, :cid, 'ROLLBACK_ASSIGNED', 'ALREADY_PAID', 'ROLLBACK_ASSIGNED', :actor_id, :remarks, :meta, :ts)"
                )->execute([
                    ':org_id' => $orgId,
                    ':cl_id' => (int)$caseRow['client_id'],
                    ':rb_id' => $rbId,
                    ':cid' => $cid,
                    ':actor_id' => $actorId,
                    ':remarks' => $remarks,
                    ':meta' => json_encode(['rollback_executive_id' => $execId]),
                    ':ts' => $nowUtc,
                ]);

                // Update case_status = ROLLBACK_ASSIGNED while leaving current_owner_id = NULL & original credit untouched
                $pdo->prepare(
                    "UPDATE cases SET case_status = 'ROLLBACK_ASSIGNED', row_version = row_version + 1, updated_at = :ts WHERE id = :cid"
                )->execute([':ts' => $nowUtc, ':cid' => $cid]);

                AuditService::log($pdo, $orgId, (int)$caseRow['client_id'], $actorId, 'MANAGEMENT', 'ROLLBACK_ASSIGNED', 'rollback_case', (string)$rbId, [
                    'case_status' => 'ALREADY_PAID',
                ], [
                    'case_status' => 'ROLLBACK_ASSIGNED',
                    'rollback_executive_id' => $execId,
                    'remarks' => $remarks,
                ]);
            }

            $payload = ['assigned_count' => count($createdIds), 'rollback_ids' => $createdIds];
            if ($idemKey !== null) {
                Http::storeIdempotency($pdo, $orgId, $actorId, 'POST /api/v1/rollback/assign', $idemKey, $body, 201, ['ok' => true, 'data' => $payload]);
            }
            $pdo->commit();
            Http::success($payload, null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function reassign(PDO $pdo, int $rollbackId): never
    {
        $ctx = AuthMiddleware::requireManagement($pdo, true);
        $orgId = (int)$ctx['organization_id'];
        $actorId = (int)$ctx['user_id'];
        $body = Http::jsonBody();
        $execId = (int)($body['rollback_executive_id'] ?? 0);
        $remarks = trim((string)($body['remarks'] ?? ''));

        if ($execId <= 0 || $remarks === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Target rollback executive and reassignment remarks are mandatory.');
        }

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM rollback_cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $stmt->execute([':id' => $rollbackId, ':org_id' => $orgId]);
            $rb = $stmt->fetch();
            if (!$rb) {
                $pdo->rollBack();
                Http::error(404, 'ROLLBACK_NOT_FOUND', 'Rollback case not found.');
            }
            if ($rb['rollback_status'] === 'ROLLBACK_CLOSED') {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', 'Closed rollback cases cannot be reassigned.');
            }

            $uStmt = $pdo->prepare(
                "SELECT u.id FROM users u INNER JOIN roles r ON r.id = u.role_id
                 INNER JOIN user_client_permissions ucp ON ucp.user_id = u.id AND ucp.client_id = :cl_id
                 WHERE u.id = :uid AND u.organization_id = :org_id AND u.status = 'ACTIVE' AND r.code = 'EMPLOYEE' LIMIT 1"
            );
            $uStmt->execute([':uid' => $execId, ':org_id' => $orgId, ':cl_id' => (int)$rb['client_id']]);
            if (!$uStmt->fetchColumn()) {
                $pdo->rollBack();
                Http::error(422, 'INVALID_EXECUTIVE', 'Target executive must be an active Employee authorized for this client.');
            }

            $nowUtc = gmdate('Y-m-d H:i:s.000000');
            $prevExec = $rb['current_rollback_executive_id'];

            $pdo->prepare(
                'UPDATE rollback_assignments SET released_at = :ts, is_active = 0 WHERE rollback_case_id = :rb_id AND is_active = 1'
            )->execute([':ts' => $nowUtc, ':rb_id' => $rollbackId]);

            $pdo->prepare(
                'INSERT INTO rollback_assignments (
                    organization_id, client_id, rollback_case_id, case_id, rollback_executive_id,
                    assigned_by, assigned_at, remarks, is_active
                ) VALUES (:org_id, :cl_id, :rb_id, :cid, :exec_id, :actor_id, :ts, :remarks, 1)'
            )->execute([
                ':org_id' => $orgId,
                ':cl_id' => (int)$rb['client_id'],
                ':rb_id' => $rollbackId,
                ':cid' => (int)$rb['case_id'],
                ':exec_id' => $execId,
                ':actor_id' => $actorId,
                ':ts' => $nowUtc,
                ':remarks' => $remarks,
            ]);

            $pdo->prepare(
                'UPDATE rollback_cases SET current_rollback_executive_id = :exec_id, rollback_remarks = :remarks, updated_at = :ts WHERE id = :rb_id'
            )->execute([':exec_id' => $execId, ':remarks' => $remarks, ':ts' => $nowUtc, ':rb_id' => $rollbackId]);

            $pdo->prepare(
                "INSERT INTO rollback_history (
                    organization_id, client_id, rollback_case_id, case_id, event_type,
                    from_status, to_status, actor_id, remarks, metadata_json, created_at
                ) VALUES (:org_id, :cl_id, :rb_id, :cid, 'ROLLBACK_REASSIGNED', :fs, :ts_st, :actor_id, :remarks, :meta, :ts)"
            )->execute([
                ':org_id' => $orgId,
                ':cl_id' => (int)$rb['client_id'],
                ':rb_id' => $rollbackId,
                ':cid' => (int)$rb['case_id'],
                ':fs' => $rb['rollback_status'],
                ':ts_st' => $rb['rollback_status'],
                ':actor_id' => $actorId,
                ':remarks' => $remarks,
                ':meta' => json_encode(['previous_executive_id' => $prevExec, 'new_executive_id' => $execId]),
                ':ts' => $nowUtc,
            ]);

            AuditService::log($pdo, $orgId, (int)$rb['client_id'], $actorId, 'MANAGEMENT', 'ROLLBACK_REASSIGNED', 'rollback_case', (string)$rollbackId, [
                'current_rollback_executive_id' => $prevExec,
            ], [
                'current_rollback_executive_id' => $execId,
                'remarks' => $remarks,
            ]);

            $pdo->commit();
            Http::success(['id' => $rollbackId, 'current_rollback_executive_id' => $execId]);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function updateStatus(PDO $pdo, int $rollbackId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $orgId = (int)$ctx['organization_id'];
        $actorId = (int)$ctx['user_id'];
        $isMgmt = $ctx['role'] === 'MANAGEMENT';
        $body = Http::jsonBody();

        $nextStatus = strtoupper(trim((string)($body['rollback_status'] ?? '')));
        $remarks = trim((string)($body['remarks'] ?? ''));
        if ($remarks === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Progress remarks are mandatory.');
        }

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM rollback_cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $stmt->execute([':id' => $rollbackId, ':org_id' => $orgId]);
            $rb = $stmt->fetch();
            if (!$rb) {
                $pdo->rollBack();
                Http::error(404, 'ROLLBACK_NOT_FOUND', 'Rollback case not found.');
            }
            if (!$isMgmt && (int)$rb['current_rollback_executive_id'] !== $actorId) {
                $pdo->rollBack();
                Http::error(403, 'FORBIDDEN', 'Only the assigned rollback executive or Management can update progress.');
            }
            if ($rb['rollback_status'] === 'ROLLBACK_CLOSED') {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', 'Rollback case is already closed.');
            }

            $allowed = ['ROLLBACK_ASSIGNED', 'IN_PROGRESS', 'ESCALATED'];
            $finalStatus = $nextStatus !== '' ? $nextStatus : $rb['rollback_status'];
            if (!in_array($finalStatus, $allowed, true)) {
                $pdo->rollBack();
                Http::error(422, 'VALIDATION_ERROR', 'Invalid rollback progress status. Use /close to finalize closure.');
            }
            if (!$isMgmt && $finalStatus === 'ESCALATED' && $rb['rollback_status'] === 'ESCALATED') {
                // allowed
            }

            $nowUtc = gmdate('Y-m-d H:i:s.000000');
            $prevStatus = $rb['rollback_status'];

            $pdo->prepare(
                'UPDATE rollback_cases SET rollback_status = :st, rollback_remarks = :rem, updated_at = :ts WHERE id = :id'
            )->execute([':st' => $finalStatus, ':rem' => $remarks, ':ts' => $nowUtc, ':id' => $rollbackId]);

            $evType = ($finalStatus !== $prevStatus) ? 'STATUS_UPDATED' : 'REMARK_ADDED';
            $pdo->prepare(
                'INSERT INTO rollback_history (
                    organization_id, client_id, rollback_case_id, case_id, event_type,
                    from_status, to_status, actor_id, remarks, created_at
                ) VALUES (:org_id, :cl_id, :rb_id, :cid, :ev, :fs, :ts_st, :actor_id, :rem, :ts)'
            )->execute([
                ':org_id' => $orgId,
                ':cl_id' => (int)$rb['client_id'],
                ':rb_id' => $rollbackId,
                ':cid' => (int)$rb['case_id'],
                ':ev' => $evType,
                ':fs' => $prevStatus,
                ':ts_st' => $finalStatus,
                ':actor_id' => $actorId,
                ':rem' => $remarks,
                ':ts' => $nowUtc,
            ]);

            AuditService::log($pdo, $orgId, (int)$rb['client_id'], $actorId, $ctx['role'], 'ROLLBACK_UPDATED', 'rollback_case', (string)$rollbackId, [
                'rollback_status' => $prevStatus,
            ], [
                'rollback_status' => $finalStatus,
                'remarks' => $remarks,
            ]);

            $pdo->commit();
            Http::success(['id' => $rollbackId, 'rollback_status' => $finalStatus]);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function close(PDO $pdo, int $rollbackId): never
    {
        $ctx = AuthMiddleware::requireManagement($pdo, true);
        $orgId = (int)$ctx['organization_id'];
        $actorId = (int)$ctx['user_id'];
        $body = Http::jsonBody();

        $idemKey = Http::checkIdempotency($pdo, $orgId, $actorId, "POST /api/v1/rollback/{$rollbackId}/close", $body);
        $outcome = strtoupper(trim((string)($body['closure_outcome'] ?? 'VALIDATED_NO_RECOVERY')));
        $notes = trim((string)($body['closure_notes'] ?? ''));
        $allowedOutcomes = ['RECOVERED', 'VALIDATED_NO_RECOVERY', 'REVERSAL_TRIGGERED', 'CLOSED_OTHER'];
        if (!in_array($outcome, $allowedOutcomes, true) || $notes === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Valid closure outcome and closure notes are mandatory.');
        }

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM rollback_cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $stmt->execute([':id' => $rollbackId, ':org_id' => $orgId]);
            $rb = $stmt->fetch();
            if (!$rb) {
                $pdo->rollBack();
                Http::error(404, 'ROLLBACK_NOT_FOUND', 'Rollback case not found.');
            }
            if ($rb['rollback_status'] === 'ROLLBACK_CLOSED') {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', 'Rollback case is already closed.');
            }

            $nowUtc = gmdate('Y-m-d H:i:s.000000');
            $prevStatus = $rb['rollback_status'];

            $pdo->prepare(
                "UPDATE rollback_cases
                 SET rollback_status = 'ROLLBACK_CLOSED', rollback_closed_at = :ts,
                     closure_outcome = :outcome, closure_notes = :notes, closed_by = :actor_id, updated_at = :ts2
                 WHERE id = :id"
            )->execute([
                ':ts' => $nowUtc,
                ':outcome' => $outcome,
                ':notes' => $notes,
                ':actor_id' => $actorId,
                ':ts2' => $nowUtc,
                ':id' => $rollbackId,
            ]);

            $pdo->prepare(
                'UPDATE rollback_assignments SET released_at = :ts, is_active = 0 WHERE rollback_case_id = :rb_id AND is_active = 1'
            )->execute([':ts' => $nowUtc, ':rb_id' => $rollbackId]);

            $pdo->prepare(
                "UPDATE cases SET case_status = 'ROLLBACK_CLOSED', row_version = row_version + 1, updated_at = :ts WHERE id = :cid"
            )->execute([':ts' => $nowUtc, ':cid' => (int)$rb['case_id']]);

            $pdo->prepare(
                "INSERT INTO rollback_history (
                    organization_id, client_id, rollback_case_id, case_id, event_type,
                    from_status, to_status, actor_id, remarks, metadata_json, created_at
                ) VALUES (:org_id, :cl_id, :rb_id, :cid, 'ROLLBACK_CLOSED', :fs, 'ROLLBACK_CLOSED', :actor_id, :notes, :meta, :ts)"
            )->execute([
                ':org_id' => $orgId,
                ':cl_id' => (int)$rb['client_id'],
                ':rb_id' => $rollbackId,
                ':cid' => (int)$rb['case_id'],
                ':fs' => $prevStatus,
                ':actor_id' => $actorId,
                ':notes' => $notes,
                ':meta' => json_encode(['closure_outcome' => $outcome]),
                ':ts' => $nowUtc,
            ]);

            AuditService::log($pdo, $orgId, (int)$rb['client_id'], $actorId, 'MANAGEMENT', 'ROLLBACK_CLOSED', 'rollback_case', (string)$rollbackId, [
                'rollback_status' => $prevStatus,
                'case_status' => 'ROLLBACK_ASSIGNED',
            ], [
                'rollback_status' => 'ROLLBACK_CLOSED',
                'case_status' => 'ROLLBACK_CLOSED',
                'closure_outcome' => $outcome,
                'closure_notes' => $notes,
            ]);

            $payload = ['id' => $rollbackId, 'rollback_status' => 'ROLLBACK_CLOSED', 'case_status' => 'ROLLBACK_CLOSED'];
            if ($idemKey !== null) {
                Http::storeIdempotency($pdo, $orgId, $actorId, "POST /api/v1/rollback/{$rollbackId}/close", $idemKey, $body, 200, ['ok' => true, 'data' => $payload]);
            }
            $pdo->commit();
            Http::success($payload);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function reversePayment(PDO $pdo, int $rollbackId): never
    {
        $ctx = AuthMiddleware::requireManagement($pdo, true);
        $orgId = (int)$ctx['organization_id'];
        $actorId = (int)$ctx['user_id'];
        $body = Http::jsonBody();

        $idemKey = Http::checkIdempotency($pdo, $orgId, $actorId, "POST /api/v1/rollback/{$rollbackId}/reverse-payment", $body);
        $txId = (int)($body['payment_transaction_id'] ?? 0);
        $revRef = trim((string)($body['reversal_reference'] ?? ''));
        $reason = trim((string)($body['reason'] ?? ''));

        if ($txId <= 0 || $revRef === '' || $reason === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Payment transaction, reversal reference, and reason are mandatory.');
        }

        $pdo->beginTransaction();
        try {
            $rbStmt = $pdo->prepare('SELECT * FROM rollback_cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $rbStmt->execute([':id' => $rollbackId, ':org_id' => $orgId]);
            $rb = $rbStmt->fetch();
            if (!$rb) {
                $pdo->rollBack();
                Http::error(404, 'ROLLBACK_NOT_FOUND', 'Rollback case not found.');
            }

            $txStmt = $pdo->prepare(
                'SELECT * FROM payment_transactions WHERE id = :tx_id AND case_id = :cid AND organization_id = :org_id FOR UPDATE'
            );
            $txStmt->execute([':tx_id' => $txId, ':cid' => (int)$rb['case_id'], ':org_id' => $orgId]);
            $tx = $txStmt->fetch();
            if (!$tx) {
                $pdo->rollBack();
                Http::error(404, 'PAYMENT_NOT_FOUND', 'Payment transaction does not belong to this rollback case.');
            }
            if ($tx['decision_status'] !== 'PAID') {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', 'Only confirmed PAID transactions can be reversed.');
            }

            $nowUtc = gmdate('Y-m-d H:i:s.000000');

            $pdo->prepare(
                'INSERT INTO payment_reversals (
                    organization_id, client_id, payment_transaction_id, case_id,
                    reversal_reference, reversal_amount, reason, reversed_by, reversed_at
                ) VALUES (:org_id, :cl_id, :tx_id, :cid, :ref, :amt, :reason, :actor_id, :ts)'
            )->execute([
                ':org_id' => $orgId,
                ':cl_id' => (int)$tx['client_id'],
                ':tx_id' => $txId,
                ':cid' => (int)$tx['case_id'],
                ':ref' => $revRef,
                ':amt' => $tx['amount'],
                ':reason' => $reason,
                ':actor_id' => $actorId,
                ':ts' => $nowUtc,
            ]);
            $revId = (int)$pdo->lastInsertId();

            $pdo->prepare(
                "INSERT INTO payment_decisions (
                    organization_id, payment_transaction_id, previous_decision, new_decision, reason, decided_by, decided_at
                ) VALUES (:org_id, :tx_id, 'PAID', 'REVERSED', :reason, :actor_id, :ts)"
            )->execute([
                ':org_id' => $orgId,
                ':tx_id' => $txId,
                ':reason' => "Rollback reversal {$revRef}: {$reason}",
                ':actor_id' => $actorId,
                ':ts' => $nowUtc,
            ]);

            $pdo->prepare(
                "UPDATE payment_transactions SET decision_status = 'REVERSED', decision_by = :actor_id, decision_at = :ts, decision_reason = :reason, updated_at = :ts2 WHERE id = :tx_id"
            )->execute([
                ':actor_id' => $actorId,
                ':ts' => $nowUtc,
                ':reason' => "Reversed via {$revRef}: {$reason}",
                ':ts2' => $nowUtc,
                ':tx_id' => $txId,
            ]);

            $pdo->prepare(
                "INSERT INTO rollback_history (
                    organization_id, client_id, rollback_case_id, case_id, event_type,
                    from_status, to_status, actor_id, remarks, metadata_json, created_at
                ) VALUES (:org_id, :cl_id, :rb_id, :cid, 'REVERSAL_LINKED', :fs, :ts_st, :actor_id, :remarks, :meta, :ts)"
            )->execute([
                ':org_id' => $orgId,
                ':cl_id' => (int)$rb['client_id'],
                ':rb_id' => $rollbackId,
                ':cid' => (int)$rb['case_id'],
                ':fs' => $rb['rollback_status'],
                ':ts_st' => $rb['rollback_status'],
                ':actor_id' => $actorId,
                ':remarks' => "Separate linked reversal {$revRef}: {$reason}",
                ':meta' => json_encode(['payment_transaction_id' => $txId, 'reversal_id' => $revId, 'reversal_reference' => $revRef, 'amount' => $tx['amount']]),
                ':ts' => $nowUtc,
            ]);

            AuditService::log($pdo, $orgId, (int)$tx['client_id'], $actorId, 'MANAGEMENT', 'PAYMENT_REVERSED', 'payment_transaction', (string)$txId, [
                'decision_status' => 'PAID',
            ], [
                'decision_status' => 'REVERSED',
                'reversal_reference' => $revRef,
                'rollback_case_id' => $rollbackId,
            ]);

            $payload = ['reversal_id' => $revId, 'payment_transaction_id' => $txId, 'decision_status' => 'REVERSED'];
            if ($idemKey !== null) {
                Http::storeIdempotency($pdo, $orgId, $actorId, "POST /api/v1/rollback/{$rollbackId}/reverse-payment", $idemKey, $body, 200, ['ok' => true, 'data' => $payload]);
            }
            $pdo->commit();
            Http::success($payload);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }
}
