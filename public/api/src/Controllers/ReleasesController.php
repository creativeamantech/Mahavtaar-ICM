<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Support\Http;
use PDO;

final class ReleasesController
{
    public static function queueCounts(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $orgId = (int)$ctx['organization_id'];
        $userId = (int)$ctx['user_id'];
        $isMgmt = $ctx['role'] === 'MANAGEMENT';

        if ($isMgmt) {
            $relStmt = $pdo->prepare(
                "SELECT COUNT(*) FROM release_requests WHERE organization_id = :org_id AND status IN ('PENDING', 'NEEDS_CLARIFICATION')"
            );
            $relStmt->execute([':org_id' => $orgId]);

            $readyStmt = $pdo->prepare(
                "SELECT COUNT(*) FROM cases c
                 WHERE c.organization_id = :org_id
                   AND c.case_status = 'READY_TO_ASSIGN'
                   AND c.is_locked = 0
                   AND c.current_owner_id IS NULL
                   AND c.settlement_status <> 'CONFIRMED_SETTLED'"
            );
            $readyStmt->execute([':org_id' => $orgId]);

            $trStmt = $pdo->prepare(
                "SELECT COUNT(*) FROM transfer_requests WHERE organization_id = :org_id AND status = 'PENDING_MANAGEMENT'"
            );
            $trStmt->execute([':org_id' => $orgId]);

            $payStmt = $pdo->prepare(
                "SELECT
                    SUM(CASE WHEN decision_status = 'PENDING_REVIEW' THEN 1 ELSE 0 END) AS pending_payments,
                    SUM(CASE WHEN attribution_status IN ('EXCEPTION_NO_OWNER','EXCEPTION_AMBIGUOUS','EXCEPTION_NO_TIMESTAMP') THEN 1 ELSE 0 END) AS unattributed_payments
                 FROM payment_transactions WHERE organization_id = :org_id"
            );
            $payStmt->execute([':org_id' => $orgId]);
            $payRow = $payStmt->fetch();

            $reasStmt = $pdo->prepare(
                "SELECT COUNT(DISTINCT case_id) FROM paid_case_reassignments WHERE organization_id = :org_id"
            );
            $reasStmt->execute([':org_id' => $orgId]);

            Http::success([
                'pending_releases' => (int)$relStmt->fetchColumn(),
                'ready_to_assign' => (int)$readyStmt->fetchColumn(),
                'pending_transfers' => (int)$trStmt->fetchColumn(),
                'pending_payments' => (int)($payRow['pending_payments'] ?? 0),
                'unattributed_payments' => (int)($payRow['unattributed_payments'] ?? 0),
                'reassigned_paid_cases' => (int)$reasStmt->fetchColumn(),
            ]);
        } else {
            $relStmt = $pdo->prepare(
                "SELECT COUNT(*) FROM release_requests WHERE organization_id = :org_id AND requested_by = :uid AND status IN ('PENDING', 'NEEDS_CLARIFICATION')"
            );
            $relStmt->execute([':org_id' => $orgId, ':uid' => $userId]);

            $trStmt = $pdo->prepare(
                "SELECT COUNT(*) FROM transfer_requests WHERE organization_id = :org_id AND receiving_user_id = :uid AND status = 'PENDING_RECIPIENT'"
            );
            $trStmt->execute([':org_id' => $orgId, ':uid' => $userId]);

            $reasStmt = $pdo->prepare(
                "SELECT COUNT(DISTINCT r.case_id)
                 FROM paid_case_reassignments r
                 INNER JOIN cases c ON c.id = r.case_id
                 WHERE r.organization_id = :org_id AND c.current_owner_id = :uid"
            );
            $reasStmt->execute([':org_id' => $orgId, ':uid' => $userId]);

            Http::success([
                'pending_releases' => (int)$relStmt->fetchColumn(),
                'ready_to_assign' => 0,
                'pending_transfers' => (int)$trStmt->fetchColumn(),
                'pending_payments' => 0,
                'unattributed_payments' => 0,
                'reassigned_paid_cases' => (int)$reasStmt->fetchColumn(),
            ]);
        }
    }

    public static function listReasons(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $includeInactive = $ctx['role'] === 'MANAGEMENT' && ((string)($_GET['include_inactive'] ?? '') === '1');

        $sql = 'SELECT id, organization_id, label, is_system_default, is_active, created_at
                FROM release_reasons
                WHERE organization_id = :org_id';
        if (!$includeInactive) {
            $sql .= ' AND is_active = 1';
        }
        $sql .= ' ORDER BY is_system_default DESC, label ASC';

        $stmt = $pdo->prepare($sql);
        $stmt->execute([':org_id' => $ctx['organization_id']]);
        $rows = $stmt->fetchAll();

        foreach ($rows as &$row) {
            $row['id'] = (int)$row['id'];
            $row['organization_id'] = (int)$row['organization_id'];
            $row['is_system_default'] = (bool)$row['is_system_default'];
            $row['is_active'] = (bool)$row['is_active'];
        }
        Http::success($rows);
    }

    public static function createReason(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $label = trim((string)($body['label'] ?? ''));

        if ($label === '' || mb_strlen($label) > 140) {
            Http::error(422, 'VALIDATION_ERROR', 'Release reason label is required (max 140 characters).', ['label' => 'Enter a valid reason label.']);
        }

        $dup = $pdo->prepare('SELECT id FROM release_reasons WHERE organization_id = :org_id AND label = :label LIMIT 1');
        $dup->execute([':org_id' => $ctx['organization_id'], ':label' => $label]);
        if ($dup->fetch()) {
            Http::error(409, 'DUPLICATE_REASON', 'This release reason already exists.');
        }

        $ins = $pdo->prepare(
            'INSERT INTO release_reasons (organization_id, label, is_system_default, is_active, created_by)
             VALUES (:org_id, :label, 0, 1, :uid)'
        );
        $ins->execute([
            ':org_id' => $ctx['organization_id'],
            ':label' => $label,
            ':uid' => $ctx['user_id'],
        ]);
        $id = (int)$pdo->lastInsertId();

        AuditService::record($pdo, [
            'organization_id' => $ctx['organization_id'],
            'user_id' => $ctx['user_id'],
            'role_code' => $ctx['role'],
            'action' => 'RELEASE_REASON_CREATED',
            'entity_type' => 'release_reason',
            'entity_id' => (string)$id,
            'after' => ['label' => $label],
        ]);

        Http::success([
            'id' => $id,
            'organization_id' => (int)$ctx['organization_id'],
            'label' => $label,
            'is_system_default' => false,
            'is_active' => true,
        ], null, 201);
    }

    public static function updateReason(PDO $pdo, int $reasonId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $stmt = $pdo->prepare('SELECT * FROM release_reasons WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $stmt->execute([':id' => $reasonId, ':org_id' => $ctx['organization_id']]);
        $existing = $stmt->fetch();
        if (!$existing) {
            Http::error(404, 'REASON_NOT_FOUND', 'Release reason not found.');
        }

        $label = isset($body['label']) ? trim((string)$body['label']) : (string)$existing['label'];
        $isActive = isset($body['is_active']) ? (bool)$body['is_active'] : (bool)$existing['is_active'];

        if ($label === '' || mb_strlen($label) > 140) {
            Http::error(422, 'VALIDATION_ERROR', 'Valid reason label is required.');
        }

        $upd = $pdo->prepare('UPDATE release_reasons SET label = :label, is_active = :active WHERE id = :id');
        $upd->execute([':label' => $label, ':active' => $isActive ? 1 : 0, ':id' => $reasonId]);

        AuditService::record($pdo, [
            'organization_id' => $ctx['organization_id'],
            'user_id' => $ctx['user_id'],
            'role_code' => $ctx['role'],
            'action' => 'RELEASE_REASON_UPDATED',
            'entity_type' => 'release_reason',
            'entity_id' => (string)$reasonId,
            'before' => ['label' => $existing['label'], 'is_active' => (bool)$existing['is_active']],
            'after' => ['label' => $label, 'is_active' => $isActive],
        ]);

        Http::success([
            'id' => $reasonId,
            'organization_id' => (int)$ctx['organization_id'],
            'label' => $label,
            'is_system_default' => (bool)$existing['is_system_default'],
            'is_active' => $isActive,
        ]);
    }

    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        [$page, $perPage, $offset] = Http::pagination();

        $where = ['rr.organization_id = :org_id'];
        $params = [':org_id' => (int)$ctx['organization_id']];

        if ($ctx['role'] !== 'MANAGEMENT') {
            $where[] = 'rr.requested_by = :req_uid';
            $params[':req_uid'] = (int)$ctx['user_id'];
        } else {
            $clientId = (int)($_GET['client_id'] ?? 0);
            if ($clientId > 0) {
                $where[] = 'rr.client_id = :client_id';
                $params[':client_id'] = $clientId;
            }
            $execId = (int)($_GET['executive_id'] ?? 0);
            if ($execId > 0) {
                $where[] = 'rr.requested_by = :exec_id';
                $params[':exec_id'] = $execId;
            }
        }

        $status = strtoupper(trim((string)($_GET['status'] ?? '')));
        if ($status === 'OPEN') {
            $where[] = "rr.status IN ('PENDING', 'NEEDS_CLARIFICATION')";
        } elseif (in_array($status, ['PENDING', 'NEEDS_CLARIFICATION', 'APPROVED', 'REJECTED', 'WITHDRAWN'], true)) {
            $where[] = 'rr.status = :status';
            $params[':status'] = $status;
        }

        $reason = trim((string)($_GET['reason'] ?? ''));
        if ($reason !== '') {
            $where[] = 'rr.reason_text = :reason';
            $params[':reason'] = $reason;
        }

        $caseId = (int)($_GET['case_id'] ?? 0);
        if ($caseId > 0) {
            $where[] = 'rr.case_id = :case_id';
            $params[':case_id'] = $caseId;
        }

        $q = trim((string)($_GET['q'] ?? ''));
        if ($q !== '') {
            $where[] = '(c.agreement_id LIKE :q1 OR c.customer_name LIKE :q2 OR u_req.full_name LIKE :q3)';
            $like = '%' . $q . '%';
            $params[':q1'] = $like;
            $params[':q2'] = $like;
            $params[':q3'] = $like;
        }

        $whereSql = implode(' AND ', $where);

        $countStmt = $pdo->prepare(
            "SELECT COUNT(*)
             FROM release_requests rr
             INNER JOIN cases c ON c.id = rr.case_id
             INNER JOIN users u_req ON u_req.id = rr.requested_by
             WHERE {$whereSql}"
        );
        $countStmt->execute($params);
        $total = (int)$countStmt->fetchColumn();

        $sql = "SELECT rr.*,
                       c.agreement_id, c.customer_name, c.mobile_number, c.city, c.bucket,
                       c.principal_outstanding, c.emi_amount, c.case_status, c.last_feedback_at,
                       cl.name AS client_name, cl.code AS client_code,
                       u_req.full_name AS requested_by_name, u_req.employee_code AS requested_by_code,
                       u_dec.full_name AS decision_by_name,
                       oh.assigned_at AS current_assigned_at
                FROM release_requests rr
                INNER JOIN cases c ON c.id = rr.case_id
                INNER JOIN clients cl ON cl.id = rr.client_id
                INNER JOIN users u_req ON u_req.id = rr.requested_by
                LEFT JOIN users u_dec ON u_dec.id = rr.decision_by
                LEFT JOIN case_ownership_history oh ON oh.case_id = rr.case_id AND oh.released_at IS NULL
                WHERE {$whereSql}
                ORDER BY FIELD(rr.status, 'PENDING', 'NEEDS_CLARIFICATION', 'APPROVED', 'REJECTED', 'WITHDRAWN'),
                         rr.submitted_at DESC
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        foreach ($params as $k => $v) {
            $stmt->bindValue($k, $v);
        }
        $stmt->bindValue(':limit', $perPage, PDO::PARAM_INT);
        $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
        $stmt->execute();
        $rows = $stmt->fetchAll();

        Http::success($rows, ['page' => $page, 'per_page' => $perPage, 'total' => $total]);
    }

    public static function show(PDO $pdo, int $requestId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $stmt = $pdo->prepare(
            'SELECT rr.*,
                    c.agreement_id, c.customer_name, c.mobile_number, c.city, c.bucket,
                    c.principal_outstanding, c.emi_amount, c.approximate_foreclosure_amount,
                    c.case_status, c.settlement_status, c.last_feedback_text, c.last_feedback_at,
                    cl.name AS client_name, cl.code AS client_code,
                    u_req.full_name AS requested_by_name, u_req.employee_code AS requested_by_code,
                    u_own.full_name AS current_owner_name, u_own.employee_code AS current_owner_code,
                    u_dec.full_name AS decision_by_name
             FROM release_requests rr
             INNER JOIN cases c ON c.id = rr.case_id
             INNER JOIN clients cl ON cl.id = rr.client_id
             INNER JOIN users u_req ON u_req.id = rr.requested_by
             LEFT JOIN users u_own ON u_own.id = c.current_owner_id
             LEFT JOIN users u_dec ON u_dec.id = rr.decision_by
             WHERE rr.id = :id AND rr.organization_id = :org_id
             LIMIT 1'
        );
        $stmt->execute([':id' => $requestId, ':org_id' => $ctx['organization_id']]);
        $row = $stmt->fetch();
        if (!$row) {
            Http::error(404, 'RELEASE_NOT_FOUND', 'Release request not found.');
        }

        if ($ctx['role'] !== 'MANAGEMENT' && (int)$row['requested_by'] !== (int)$ctx['user_id']) {
            Http::error(403, 'FORBIDDEN_ROLE', 'You may only view your own release requests.');
        }

        $caseId = (int)$row['case_id'];

        $ohStmt = $pdo->prepare(
            'SELECT oh.*, u.full_name AS owner_name, u.employee_code AS owner_code
             FROM case_ownership_history oh
             INNER JOIN users u ON u.id = oh.owner_id
             WHERE oh.case_id = :cid
             ORDER BY oh.assigned_at DESC'
        );
        $ohStmt->execute([':cid' => $caseId]);

        $fbStmt = $pdo->prepare(
            'SELECT cf.*, u.full_name AS user_name, u.employee_code
             FROM case_feedback cf
             INNER JOIN users u ON u.id = cf.user_id
             WHERE cf.case_id = :cid
             ORDER BY cf.created_at DESC
             LIMIT 15'
        );
        $fbStmt->execute([':cid' => $caseId]);

        $evStmt = $pdo->prepare(
            'SELECT rre.*, u.full_name AS actor_name, u.employee_code AS actor_code
             FROM release_request_events rre
             INNER JOIN users u ON u.id = rre.actor_id
             WHERE rre.release_request_id = :rid
             ORDER BY rre.created_at ASC'
        );
        $evStmt->execute([':rid' => $requestId]);

        $payStmt = $pdo->prepare(
            'SELECT pt.id, pt.transaction_code, pt.payment_type, pt.amount, pt.decision_status, pt.attribution_status,
                    pt.payment_ts, pt.source_reference, u.full_name AS attributed_owner_name
             FROM payment_transactions pt
             LEFT JOIN users u ON u.id = pt.attributed_owner_id
             WHERE pt.case_id = :cid AND pt.organization_id = :org_id
             ORDER BY COALESCE(pt.payment_ts, pt.created_at) DESC'
        );
        $payStmt->execute([':cid' => $caseId, ':org_id' => $ctx['organization_id']]);
        $casePayments = $payStmt->fetchAll();

        Http::success([
            'request' => $row,
            'ownership_history' => $ohStmt->fetchAll(),
            'feedback_history' => $fbStmt->fetchAll(),
            'payment_summary' => [
                'payments' => $casePayments,
                'note' => count($casePayments) > 0
                    ? count($casePayments) . ' payment transaction(s) recorded against this agreement.'
                    : 'No verified payments recorded yet.',
            ],
            'events' => $evStmt->fetchAll(),
        ]);
    }

    public static function create(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();
        $idemKey = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/releases', $body);

        $caseIds = [];
        if (isset($body['case_ids']) && is_array($body['case_ids'])) {
            foreach ($body['case_ids'] as $cid) {
                $id = (int)$cid;
                if ($id > 0) $caseIds[$id] = $id;
            }
        } elseif (isset($body['case_id'])) {
            $id = (int)$body['case_id'];
            if ($id > 0) $caseIds[$id] = $id;
        }
        $caseIds = array_values($caseIds);

        $reasonId = isset($body['release_reason_id']) ? (int)$body['release_reason_id'] : null;
        $reasonText = trim((string)($body['reason_text'] ?? ''));
        $remarks = trim((string)($body['remarks'] ?? ''));
        $lastFeedback = trim((string)($body['last_action_feedback'] ?? ''));

        $fields = [];
        if ($caseIds === []) $fields['case_ids'] = 'Select at least one active case.';
        if ($reasonId === null && $reasonText === '') $fields['release_reason'] = 'Release reason is mandatory.';
        if ($remarks === '') $fields['remarks'] = 'Remarks are mandatory.';
        if ($lastFeedback === '') $fields['last_action_feedback'] = 'Last action / feedback is mandatory.';
        if ($fields !== []) {
            Http::error(422, 'VALIDATION_ERROR', 'Please complete all mandatory release request fields.', $fields);
        }

        if ($reasonId !== null) {
            $rStmt = $pdo->prepare('SELECT id, label FROM release_reasons WHERE id = :id AND organization_id = :org_id AND is_active = 1 LIMIT 1');
            $rStmt->execute([':id' => $reasonId, ':org_id' => $ctx['organization_id']]);
            $reasonRow = $rStmt->fetch();
            if (!$reasonRow) {
                Http::error(422, 'INVALID_RELEASE_REASON', 'Selected release reason is invalid or inactive.');
            }
            $reasonText = (string)$reasonRow['label'];
        }

        sort($caseIds);
        $placeholders = implode(',', array_fill(0, count($caseIds), '?'));

        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare(
                "SELECT * FROM cases WHERE organization_id = ? AND id IN ({$placeholders}) ORDER BY id ASC FOR UPDATE"
            );
            $cStmt->execute(array_merge([(int)$ctx['organization_id']], $caseIds));
            $cases = $cStmt->fetchAll();

            if (count($cases) !== count($caseIds)) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'One or more selected cases could not be found.');
            }

            foreach ($cases as $c) {
                if (!AuthMiddleware::canAccessClient($ctx, (int)$c['client_id'])) {
                    $pdo->rollBack();
                    Http::error(403, 'FORBIDDEN_CLIENT_SCOPE', "You do not have client access for Agreement {$c['agreement_id']}.");
                }
                if ((int)$c['current_owner_id'] !== (int)$ctx['user_id']) {
                    $pdo->rollBack();
                    Http::error(403, 'NOT_CASE_OWNER', "Agreement {$c['agreement_id']} is not currently assigned to you.");
                }
                if ($c['case_status'] !== 'ACTIVE') {
                    $pdo->rollBack();
                    Http::error(409, 'INVALID_CASE_STATE', "Agreement {$c['agreement_id']} must be ACTIVE to request release (current: {$c['case_status']}).");
                }
                if ((bool)$c['is_locked'] || $c['settlement_status'] === 'CONFIRMED_SETTLED') {
                    $pdo->rollBack();
                    Http::error(409, 'CASE_LOCKED_OR_SETTLED', "Agreement {$c['agreement_id']} is locked or settled.");
                }
            }

            // Block if any selected case is in an open transfer request
            $trCheck = $pdo->prepare(
                "SELECT tri.agreement_id
                 FROM transfer_request_items tri
                 INNER JOIN transfer_requests tr ON tr.id = tri.transfer_request_id
                 WHERE tri.case_id IN ({$placeholders}) AND tr.status IN ('PENDING_RECIPIENT', 'PENDING_MANAGEMENT')
                 LIMIT 1"
            );
            $trCheck->execute($caseIds);
            if ($conflict = $trCheck->fetch()) {
                $pdo->rollBack();
                Http::error(409, 'CASE_IN_PENDING_TRANSFER', "Agreement {$conflict['agreement_id']} already has an active pending transfer request.");
            }

            $createdIds = [];
            $ins = $pdo->prepare(
                "INSERT INTO release_requests
                 (organization_id, client_id, case_id, requested_by, current_owner_id, release_reason_id, reason_text, remarks, last_action_feedback, status, submitted_at)
                 VALUES (:org_id, :client_id, :case_id, :req_by, :owner_id, :reason_id, :reason_text, :remarks, :last_fb, 'PENDING', UTC_TIMESTAMP(6))"
            );
            $evIns = $pdo->prepare(
                "INSERT INTO release_request_events (release_request_id, organization_id, actor_id, event_type, message)
                 VALUES (:rid, :org_id, :actor, 'SUBMITTED', :msg)"
            );
            $updCase = $pdo->prepare(
                "UPDATE cases SET case_status = 'RELEASE_REQUESTED', row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :id"
            );

            foreach ($cases as $c) {
                $ins->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':client_id' => $c['client_id'],
                    ':case_id' => $c['id'],
                    ':req_by' => $ctx['user_id'],
                    ':owner_id' => $c['current_owner_id'],
                    ':reason_id' => $reasonId,
                    ':reason_text' => $reasonText,
                    ':remarks' => $remarks,
                    ':last_fb' => $lastFeedback,
                ]);
                $rrId = (int)$pdo->lastInsertId();
                $createdIds[] = $rrId;

                $evIns->execute([
                    ':rid' => $rrId,
                    ':org_id' => $ctx['organization_id'],
                    ':actor' => $ctx['user_id'],
                    ':msg' => "{$reasonText} — {$remarks}",
                ]);
                $updCase->execute([':id' => $c['id']]);

                AuditService::record($pdo, [
                    'organization_id' => $ctx['organization_id'],
                    'client_id' => (int)$c['client_id'],
                    'user_id' => $ctx['user_id'],
                    'role_code' => $ctx['role'],
                    'action' => 'RELEASE_REQUEST_SUBMITTED',
                    'entity_type' => 'release_request',
                    'entity_id' => (string)$rrId,
                    'before' => ['case_id' => (int)$c['id'], 'case_status' => 'ACTIVE'],
                    'after' => ['case_id' => (int)$c['id'], 'case_status' => 'RELEASE_REQUESTED', 'reason' => $reasonText],
                ]);
            }

            $pdo->commit();
            $payload = ['created_ids' => $createdIds, 'count' => count($createdIds)];
            Http::storeIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/releases', $idemKey, $body, 201, ['ok' => true, 'data' => $payload]);
            Http::success($payload, null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    private static function approveSingleInTx(PDO $pdo, array $ctx, int $requestId, ?string $decisionReason): array
    {
        $stmt = $pdo->prepare('SELECT * FROM release_requests WHERE id = :id AND organization_id = :org_id LIMIT 1 FOR UPDATE');
        $stmt->execute([':id' => $requestId, ':org_id' => $ctx['organization_id']]);
        $rr = $stmt->fetch();
        if (!$rr) {
            Http::error(404, 'RELEASE_NOT_FOUND', "Release request #{$requestId} not found.");
        }
        if ((int)$rr['requested_by'] === (int)$ctx['user_id']) {
            Http::error(403, 'SELF_APPROVAL_FORBIDDEN', 'Management cannot approve their own release request.');
        }
        if (!in_array($rr['status'], ['PENDING', 'NEEDS_CLARIFICATION'], true)) {
            Http::error(409, 'INVALID_STATE_TRANSITION', "Release request #{$requestId} cannot be approved from status {$rr['status']}.");
        }

        $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :cid AND organization_id = :org_id LIMIT 1 FOR UPDATE');
        $cStmt->execute([':cid' => $rr['case_id'], ':org_id' => $ctx['organization_id']]);
        $c = $cStmt->fetch();
        if (!$c || $c['case_status'] !== 'RELEASE_REQUESTED') {
            Http::error(409, 'CASE_STATE_CONFLICT', 'Case is no longer in RELEASE_REQUESTED status.');
        }
        if ((bool)$c['is_locked'] || $c['settlement_status'] === 'CONFIRMED_SETTLED') {
            Http::error(409, 'CASE_LOCKED_OR_SETTLED', 'Locked or settled cases cannot move into Ready to Assign.');
        }

        // Close active ownership interval at exact UTC timestamp
        $closeOh = $pdo->prepare(
            'UPDATE case_ownership_history
             SET released_at = UTC_TIMESTAMP(6), release_reference = :rel_ref
             WHERE case_id = :cid AND released_at IS NULL'
        );
        $closeOh->execute([':rel_ref' => $requestId, ':cid' => $c['id']]);

        $updCase = $pdo->prepare(
            "UPDATE cases
             SET current_owner_id = NULL, case_status = 'READY_TO_ASSIGN', row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6)
             WHERE id = :cid"
        );
        $updCase->execute([':cid' => $c['id']]);

        $updReq = $pdo->prepare(
            "UPDATE release_requests
             SET status = 'APPROVED', decision_by = :uid, decision_reason = :reason, decided_at = UTC_TIMESTAMP(6)
             WHERE id = :id"
        );
        $updReq->execute([
            ':uid' => $ctx['user_id'],
            ':reason' => $decisionReason ?: 'Approved by management; moved to Ready to Assign.',
            ':id' => $requestId,
        ]);

        $ev = $pdo->prepare(
            "INSERT INTO release_request_events (release_request_id, organization_id, actor_id, event_type, message)
             VALUES (:rid, :org_id, :actor, 'APPROVED', :msg)"
        );
        $ev->execute([
            ':rid' => $requestId,
            ':org_id' => $ctx['organization_id'],
            ':actor' => $ctx['user_id'],
            ':msg' => $decisionReason ?: 'Release approved.',
        ]);

        AuditService::record($pdo, [
            'organization_id' => $ctx['organization_id'],
            'client_id' => (int)$c['client_id'],
            'user_id' => $ctx['user_id'],
            'role_code' => $ctx['role'],
            'action' => 'RELEASE_REQUEST_APPROVED',
            'entity_type' => 'release_request',
            'entity_id' => (string)$requestId,
            'before' => ['case_id' => (int)$c['id'], 'owner_id' => (int)$c['current_owner_id'], 'case_status' => 'RELEASE_REQUESTED'],
            'after' => ['case_id' => (int)$c['id'], 'owner_id' => null, 'case_status' => 'READY_TO_ASSIGN'],
        ]);

        return ['id' => $requestId, 'case_id' => (int)$c['id'], 'agreement_id' => $c['agreement_id'], 'status' => 'APPROVED'];
    }

    public static function approve(PDO $pdo, int $requestId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $reason = trim((string)($body['decision_reason'] ?? ''));

        $pdo->beginTransaction();
        try {
            $res = self::approveSingleInTx($pdo, $ctx, $requestId, $reason !== '' ? $reason : null);
            $pdo->commit();
            Http::success($res);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function bulkApprove(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $idemKey = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/releases/bulk-approve', $body);

        $ids = [];
        if (isset($body['request_ids']) && is_array($body['request_ids'])) {
            foreach ($body['request_ids'] as $rid) {
                $v = (int)$rid;
                if ($v > 0) $ids[$v] = $v;
            }
        }
        $ids = array_values($ids);
        sort($ids);
        if ($ids === []) {
            Http::error(422, 'VALIDATION_ERROR', 'Select at least one release request to approve.');
        }

        $reason = trim((string)($body['decision_reason'] ?? 'Bulk approved by management.'));
        $pdo->beginTransaction();
        try {
            $results = [];
            foreach ($ids as $rid) {
                $results[] = self::approveSingleInTx($pdo, $ctx, $rid, $reason);
            }
            $pdo->commit();
            $payload = ['approved_count' => count($results), 'items' => $results];
            Http::storeIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/releases/bulk-approve', $idemKey, $body, 200, ['ok' => true, 'data' => $payload]);
            Http::success($payload);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function reject(PDO $pdo, int $requestId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $reason = trim((string)($body['reason'] ?? ''));

        if ($reason === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Rejection reason is mandatory.', ['reason' => 'Enter a clear reason for rejecting this release request.']);
        }

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM release_requests WHERE id = :id AND organization_id = :org_id LIMIT 1 FOR UPDATE');
            $stmt->execute([':id' => $requestId, ':org_id' => $ctx['organization_id']]);
            $rr = $stmt->fetch();
            if (!$rr) {
                $pdo->rollBack();
                Http::error(404, 'RELEASE_NOT_FOUND', 'Release request not found.');
            }
            if ((int)$rr['requested_by'] === (int)$ctx['user_id']) {
                $pdo->rollBack();
                Http::error(403, 'SELF_APPROVAL_FORBIDDEN', 'Management cannot reject their own release request.');
            }
            if (!in_array($rr['status'], ['PENDING', 'NEEDS_CLARIFICATION'], true)) {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', "Cannot reject release request from status {$rr['status']}.");
            }

            // Case stays with original owner and reverts to ACTIVE
            $pdo->prepare(
                "UPDATE cases SET case_status = 'ACTIVE', row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :cid AND organization_id = :org_id"
            )->execute([':cid' => $rr['case_id'], ':org_id' => $ctx['organization_id']]);

            $pdo->prepare(
                "UPDATE release_requests SET status = 'REJECTED', decision_by = :uid, decision_reason = :reason, decided_at = UTC_TIMESTAMP(6) WHERE id = :id"
            )->execute([':uid' => $ctx['user_id'], ':reason' => $reason, ':id' => $requestId]);

            $pdo->prepare(
                "INSERT INTO release_request_events (release_request_id, organization_id, actor_id, event_type, message)
                 VALUES (:rid, :org_id, :actor, 'REJECTED', :msg)"
            )->execute([':rid' => $requestId, ':org_id' => $ctx['organization_id'], ':actor' => $ctx['user_id'], ':msg' => $reason]);

            AuditService::record($pdo, [
                'organization_id' => $ctx['organization_id'],
                'client_id' => (int)$rr['client_id'],
                'user_id' => $ctx['user_id'],
                'role_code' => $ctx['role'],
                'action' => 'RELEASE_REQUEST_REJECTED',
                'entity_type' => 'release_request',
                'entity_id' => (string)$requestId,
                'before' => ['status' => $rr['status'], 'case_status' => 'RELEASE_REQUESTED'],
                'after' => ['status' => 'REJECTED', 'case_status' => 'ACTIVE', 'reason' => $reason],
            ]);

            $pdo->commit();
            Http::success(['id' => $requestId, 'status' => 'REJECTED']);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function clarify(PDO $pdo, int $requestId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $message = trim((string)($body['message'] ?? ''));

        if ($message === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Clarification message is required.', ['message' => 'Specify what clarification the executive needs to provide.']);
        }

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM release_requests WHERE id = :id AND organization_id = :org_id LIMIT 1 FOR UPDATE');
            $stmt->execute([':id' => $requestId, ':org_id' => $ctx['organization_id']]);
            $rr = $stmt->fetch();
            if (!$rr) {
                $pdo->rollBack();
                Http::error(404, 'RELEASE_NOT_FOUND', 'Release request not found.');
            }
            if (!in_array($rr['status'], ['PENDING', 'NEEDS_CLARIFICATION'], true)) {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', "Cannot request clarification from status {$rr['status']}.");
            }

            $pdo->prepare(
                "UPDATE release_requests SET status = 'NEEDS_CLARIFICATION', clarification_message = :msg WHERE id = :id"
            )->execute([':msg' => $message, ':id' => $requestId]);

            $pdo->prepare(
                "INSERT INTO release_request_events (release_request_id, organization_id, actor_id, event_type, message)
                 VALUES (:rid, :org_id, :actor, 'CLARIFICATION_REQUESTED', :msg)"
            )->execute([':rid' => $requestId, ':org_id' => $ctx['organization_id'], ':actor' => $ctx['user_id'], ':msg' => $message]);

            AuditService::record($pdo, [
                'organization_id' => $ctx['organization_id'],
                'client_id' => (int)$rr['client_id'],
                'user_id' => $ctx['user_id'],
                'role_code' => $ctx['role'],
                'action' => 'RELEASE_CLARIFICATION_REQUESTED',
                'entity_type' => 'release_request',
                'entity_id' => (string)$requestId,
                'before' => ['status' => $rr['status']],
                'after' => ['status' => 'NEEDS_CLARIFICATION', 'clarification_message' => $message],
            ]);

            $pdo->commit();
            Http::success(['id' => $requestId, 'status' => 'NEEDS_CLARIFICATION']);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function reply(PDO $pdo, int $requestId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();
        $reply = trim((string)($body['reply'] ?? ''));

        if ($reply === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Clarification reply is mandatory.', ['reply' => 'Provide your clarification response.']);
        }

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM release_requests WHERE id = :id AND organization_id = :org_id LIMIT 1 FOR UPDATE');
            $stmt->execute([':id' => $requestId, ':org_id' => $ctx['organization_id']]);
            $rr = $stmt->fetch();
            if (!$rr) {
                $pdo->rollBack();
                Http::error(404, 'RELEASE_NOT_FOUND', 'Release request not found.');
            }
            if ((int)$rr['requested_by'] !== (int)$ctx['user_id']) {
                $pdo->rollBack();
                Http::error(403, 'FORBIDDEN_ROLE', 'Only the requesting employee may reply to this clarification.');
            }
            if ($rr['status'] !== 'NEEDS_CLARIFICATION') {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', 'This release request is not awaiting clarification.');
            }

            $pdo->prepare(
                "UPDATE release_requests SET status = 'PENDING', clarification_reply = :reply WHERE id = :id"
            )->execute([':reply' => $reply, ':id' => $requestId]);

            $pdo->prepare(
                "INSERT INTO release_request_events (release_request_id, organization_id, actor_id, event_type, message)
                 VALUES (:rid, :org_id, :actor, 'CLARIFICATION_REPLIED', :msg)"
            )->execute([':rid' => $requestId, ':org_id' => $ctx['organization_id'], ':actor' => $ctx['user_id'], ':msg' => $reply]);

            AuditService::record($pdo, [
                'organization_id' => $ctx['organization_id'],
                'client_id' => (int)$rr['client_id'],
                'user_id' => $ctx['user_id'],
                'role_code' => $ctx['role'],
                'action' => 'RELEASE_CLARIFICATION_REPLIED',
                'entity_type' => 'release_request',
                'entity_id' => (string)$requestId,
                'before' => ['status' => 'NEEDS_CLARIFICATION'],
                'after' => ['status' => 'PENDING', 'clarification_reply' => $reply],
            ]);

            $pdo->commit();
            Http::success(['id' => $requestId, 'status' => 'PENDING']);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function withdraw(PDO $pdo, int $requestId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM release_requests WHERE id = :id AND organization_id = :org_id LIMIT 1 FOR UPDATE');
            $stmt->execute([':id' => $requestId, ':org_id' => $ctx['organization_id']]);
            $rr = $stmt->fetch();
            if (!$rr) {
                $pdo->rollBack();
                Http::error(404, 'RELEASE_NOT_FOUND', 'Release request not found.');
            }
            if ((int)$rr['requested_by'] !== (int)$ctx['user_id']) {
                $pdo->rollBack();
                Http::error(403, 'FORBIDDEN_ROLE', 'Only the requesting employee may withdraw this release request.');
            }
            if (!in_array($rr['status'], ['PENDING', 'NEEDS_CLARIFICATION'], true)) {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', "Cannot withdraw release request from status {$rr['status']}.");
            }

            $pdo->prepare(
                "UPDATE cases SET case_status = 'ACTIVE', row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :cid"
            )->execute([':cid' => $rr['case_id']]);

            $pdo->prepare(
                "UPDATE release_requests SET status = 'WITHDRAWN', decided_at = UTC_TIMESTAMP(6) WHERE id = :id"
            )->execute([':id' => $requestId]);

            $pdo->prepare(
                "INSERT INTO release_request_events (release_request_id, organization_id, actor_id, event_type, message)
                 VALUES (:rid, :org_id, :actor, 'WITHDRAWN', 'Withdrawn by requesting executive.')"
            )->execute([':rid' => $requestId, ':org_id' => $ctx['organization_id'], ':actor' => $ctx['user_id']]);

            AuditService::record($pdo, [
                'organization_id' => $ctx['organization_id'],
                'client_id' => (int)$rr['client_id'],
                'user_id' => $ctx['user_id'],
                'role_code' => $ctx['role'],
                'action' => 'RELEASE_REQUEST_WITHDRAWN',
                'entity_type' => 'release_request',
                'entity_id' => (string)$requestId,
                'before' => ['status' => $rr['status'], 'case_status' => 'RELEASE_REQUESTED'],
                'after' => ['status' => 'WITHDRAWN', 'case_status' => 'ACTIVE'],
            ]);

            $pdo->commit();
            Http::success(['id' => $requestId, 'status' => 'WITHDRAWN']);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function readyPool(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);
        [$page, $perPage, $offset] = Http::pagination();

        $where = [
            'c.organization_id = :org_id',
            "c.case_status = 'READY_TO_ASSIGN'",
            'c.is_locked = 0',
            'c.current_owner_id IS NULL',
            "c.settlement_status <> 'CONFIRMED_SETTLED'",
            'NOT EXISTS (SELECT 1 FROM case_ownership_history oh_open WHERE oh_open.case_id = c.id AND oh_open.released_at IS NULL)',
            "NOT EXISTS (SELECT 1 FROM release_requests rr_open WHERE rr_open.case_id = c.id AND rr_open.status IN ('PENDING', 'NEEDS_CLARIFICATION'))",
        ];
        $params = [':org_id' => (int)$ctx['organization_id']];

        if (($cid = (int)($_GET['client_id'] ?? 0)) > 0) {
            $where[] = 'c.client_id = :client_id';
            $params[':client_id'] = $cid;
        }
        if (($city = trim((string)($_GET['city'] ?? ''))) !== '') {
            $where[] = 'c.city = :city';
            $params[':city'] = $city;
        }
        if (($bucket = trim((string)($_GET['bucket'] ?? ''))) !== '') {
            $where[] = 'c.bucket = :bucket';
            $params[':bucket'] = $bucket;
        }
        if (isset($_GET['pos_min']) && $_GET['pos_min'] !== '' && is_numeric($_GET['pos_min'])) {
            $where[] = 'c.principal_outstanding >= :pos_min';
            $params[':pos_min'] = $_GET['pos_min'];
        }
        if (isset($_GET['pos_max']) && $_GET['pos_max'] !== '' && is_numeric($_GET['pos_max'])) {
            $where[] = 'c.principal_outstanding <= :pos_max';
            $params[':pos_max'] = $_GET['pos_max'];
        }
        if (($prevOwner = (int)($_GET['previous_owner_id'] ?? 0)) > 0) {
            $where[] = 'last_oh.owner_id = :prev_owner';
            $params[':prev_owner'] = $prevOwner;
        }
        if (($relReason = trim((string)($_GET['release_reason'] ?? ''))) !== '') {
            $where[] = 'last_rr.reason_text = :rel_reason';
            $params[':rel_reason'] = $relReason;
        }
        if (($relFrom = trim((string)($_GET['released_from'] ?? ''))) !== '') {
            $where[] = 'COALESCE(last_rr.decided_at, last_oh.released_at) >= :rel_from';
            $params[':rel_from'] = $relFrom . ' 00:00:00';
        }
        if (($relTo = trim((string)($_GET['released_to'] ?? ''))) !== '') {
            $where[] = 'COALESCE(last_rr.decided_at, last_oh.released_at) <= :rel_to';
            $params[':rel_to'] = $relTo . ' 23:59:59';
        }
        if (($q = trim((string)($_GET['q'] ?? ''))) !== '') {
            $where[] = '(c.agreement_id LIKE :q1 OR c.customer_name LIKE :q2)';
            $params[':q1'] = '%' . $q . '%';
            $params[':q2'] = '%' . $q . '%';
        }

        $whereSql = implode(' AND ', $where);
        $baseFrom = "FROM cases c
            INNER JOIN clients cl ON cl.id = c.client_id
            LEFT JOIN case_ownership_history last_oh ON last_oh.id = (
                SELECT oh2.id FROM case_ownership_history oh2 WHERE oh2.case_id = c.id ORDER BY oh2.id DESC LIMIT 1
            )
            LEFT JOIN users prev_u ON prev_u.id = last_oh.owner_id
            LEFT JOIN release_requests last_rr ON last_rr.id = (
                SELECT rr2.id FROM release_requests rr2 WHERE rr2.case_id = c.id AND rr2.status = 'APPROVED' ORDER BY rr2.id DESC LIMIT 1
            )
            WHERE {$whereSql}";

        $totStmt = $pdo->prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos {$baseFrom}");
        $totStmt->execute($params);
        $totRow = $totStmt->fetch();

        $sql = "SELECT c.id, c.agreement_id, c.client_id, cl.name AS client_name, cl.code AS client_code,
                       c.customer_name, c.city, c.bucket, c.principal_outstanding, c.emi_amount,
                       last_oh.owner_id AS previous_owner_id,
                       prev_u.full_name AS previous_owner_name,
                       prev_u.employee_code AS previous_owner_code,
                       last_oh.assigned_at AS previous_assigned_at,
                       COALESCE(last_rr.reason_text, 'Deactivation / Pool Release') AS release_reason,
                       COALESCE(last_rr.decided_at, last_oh.released_at, c.updated_at) AS release_approved_at,
                       GREATEST(0, TIMESTAMPDIFF(DAY, COALESCE(last_rr.decided_at, last_oh.released_at, c.updated_at), UTC_TIMESTAMP(6))) AS days_in_pool
                {$baseFrom}
                ORDER BY days_in_pool DESC, c.principal_outstanding DESC
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        foreach ($params as $k => $v) {
            $stmt->bindValue($k, $v);
        }
        $stmt->bindValue(':limit', $perPage, PDO::PARAM_INT);
        $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
        $stmt->execute();

        Http::success($stmt->fetchAll(), [
            'page' => $page,
            'per_page' => $perPage,
            'total' => (int)($totRow['cnt'] ?? 0),
            'total_pos' => (string)($totRow['total_pos'] ?? '0.00'),
        ]);
    }
}
