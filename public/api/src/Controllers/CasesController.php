<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Services\EmiAnalyticsService;
use Mahavtaar\Support\Http;
use PDO;

final class CasesController
{
    private const ALLOWED_SORTS = [
        'principal_outstanding' => 'c.principal_outstanding',
        'emi_amount' => 'c.emi_amount',
        'approximate_foreclosure_amount' => 'c.approximate_foreclosure_amount',
        'agreement_id' => 'c.agreement_id',
        'customer_name' => 'c.customer_name',
        'city' => 'c.city',
        'bucket' => 'c.bucket',
        'updated_at' => 'c.updated_at',
        'created_at' => 'c.created_at',
    ];

    private static function buildFilterSql(array $ctx): array
    {
        $where = ['c.organization_id = :org_id'];
        $params = [':org_id' => (int)$ctx['organization_id']];

        if ($ctx['role_code'] !== 'MANAGEMENT') {
            $ids = $ctx['authorized_client_ids']
                ? implode(',', array_map('intval', $ctx['authorized_client_ids']))
                : '0';
            $where[] = "c.client_id IN ($ids)";
            $where[] = 'c.current_owner_id = :self_uid';
            $params[':self_uid'] = (int)$ctx['user_id'];
        } else {
            $clientId = (int)($_GET['client_id'] ?? 0);
            if ($clientId > 0) {
                AuthMiddleware::assertClientScope($ctx, $clientId);
                $where[] = 'c.client_id = :client_id';
                $params[':client_id'] = $clientId;
            }
        }

        $assignmentState = strtoupper(trim((string)($_GET['assignment_state'] ?? '')));
        if ($assignmentState === 'ASSIGNED') {
            $where[] = 'c.current_owner_id IS NOT NULL';
        } elseif ($assignmentState === 'UNASSIGNED') {
            $where[] = 'c.current_owner_id IS NULL';
        }

        $caseStatus = strtoupper(trim((string)($_GET['case_status'] ?? '')));
        $validStatuses = [
            'UNASSIGNED', 'ACTIVE', 'RELEASE_REQUESTED', 'READY_TO_ASSIGN',
            'ALREADY_PAID', 'RESTRICTED',
        ];
        if ($caseStatus !== '' && in_array($caseStatus, $validStatuses, true)) {
            $where[] = 'c.case_status = :case_status';
            $params[':case_status'] = $caseStatus;
        }

        $settlementStatus = strtoupper(trim((string)($_GET['settlement_status'] ?? '')));
        $validSettlements = ['UNSETTLED', 'PARTIAL_PAID', 'PENDING_CONFIRMATION', 'CONFIRMED_SETTLED'];
        if ($settlementStatus !== '' && in_array($settlementStatus, $validSettlements, true)) {
            $where[] = 'c.settlement_status = :settlement_status';
            $params[':settlement_status'] = $settlementStatus;
        }

        $paymentState = strtoupper(trim((string)($_GET['payment_state'] ?? '')));
        if ($paymentState === 'PAID') {
            $where[] = "(c.case_status = 'ALREADY_PAID' OR c.settlement_status = 'CONFIRMED_SETTLED')";
        } elseif ($paymentState === 'UNPAID') {
            $where[] = "c.case_status <> 'ALREADY_PAID' AND c.settlement_status <> 'CONFIRMED_SETTLED' AND c.case_status <> 'RESTRICTED'
                        AND NOT EXISTS (SELECT 1 FROM payment_transactions pt_u WHERE pt_u.case_id = c.id AND (pt_u.decision_status = 'PENDING_REVIEW' OR pt_u.attribution_status IN ('EXCEPTION_NO_OWNER','EXCEPTION_AMBIGUOUS','EXCEPTION_NO_TIMESTAMP')))";
        } elseif ($paymentState === 'UNCLASSIFIED' || $paymentState === 'PENDING_UNKNOWN') {
            $where[] = "c.case_status <> 'ALREADY_PAID' AND c.settlement_status <> 'CONFIRMED_SETTLED'
                        AND (c.case_status = 'RESTRICTED' OR EXISTS (SELECT 1 FROM payment_transactions pt_u WHERE pt_u.case_id = c.id AND (pt_u.decision_status = 'PENDING_REVIEW' OR pt_u.attribution_status IN ('EXCEPTION_NO_OWNER','EXCEPTION_AMBIGUOUS','EXCEPTION_NO_TIMESTAMP'))))";
        } elseif ($paymentState === 'PARTIAL') {
            $where[] = "c.case_status <> 'ALREADY_PAID' AND c.settlement_status <> 'CONFIRMED_SETTLED'
                        AND (c.settlement_status IN ('PARTIAL_PAID','PENDING_CONFIRMATION') OR EXISTS (SELECT 1 FROM payment_transactions pt_p WHERE pt_p.case_id = c.id AND pt_p.decision_status = 'PAID'))";
        }

        $bucket = trim((string)($_GET['bucket'] ?? ''));
        if ($bucket !== '') {
            $where[] = 'c.bucket = :bucket';
            $params[':bucket'] = $bucket;
        }

        $city = trim((string)($_GET['city'] ?? ''));
        if ($city !== '') {
            $where[] = 'c.city = :city';
            $params[':city'] = $city;
        }

        if ($ctx['role_code'] === 'MANAGEMENT') {
            $ownerId = (int)($_GET['owner_id'] ?? 0);
            if ($ownerId > 0) {
                $where[] = 'c.current_owner_id = :owner_id';
                $params[':owner_id'] = $ownerId;
            }
        }

        $posMin = trim((string)($_GET['pos_min'] ?? ''));
        if ($posMin !== '' && is_numeric($posMin)) {
            $where[] = 'c.principal_outstanding >= :pos_min';
            $params[':pos_min'] = $posMin;
        }

        $posMax = trim((string)($_GET['pos_max'] ?? ''));
        if ($posMax !== '' && is_numeric($posMax)) {
            $where[] = 'c.principal_outstanding <= :pos_max';
            $params[':pos_max'] = $posMax;
        }

        $emiMin = trim((string)($_GET['emi_min'] ?? ''));
        if ($emiMin !== '' && is_numeric($emiMin)) {
            $where[] = 'c.emi_amount >= :emi_min';
            $params[':emi_min'] = $emiMin;
        }

        $emiMax = trim((string)($_GET['emi_max'] ?? ''));
        if ($emiMax !== '' && is_numeric($emiMax)) {
            $where[] = 'c.emi_amount <= :emi_max';
            $params[':emi_max'] = $emiMax;
        }

        $q = trim((string)($_GET['q'] ?? ''));
        if ($q !== '') {
            $where[] = '(c.agreement_id LIKE :q OR c.customer_name LIKE :q OR c.mobile_number LIKE :q OR u.full_name LIKE :q)';
            $params[':q'] = '%' . $q . '%';
        }

        $idsRaw = trim((string)($_GET['ids'] ?? ''));
        if ($idsRaw !== '') {
            $idList = array_values(array_filter(array_map('intval', explode(',', $idsRaw)), fn($v) => $v > 0));
            if ($idList !== []) {
                $where[] = 'c.id IN (' . implode(',', $idList) . ')';
            }
        }

        return [implode(' AND ', $where), $params];
    }

    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        [$page, $perPage, $offset] = Http::pagination();
        [$whereSql, $params] = self::buildFilterSql($ctx);

        $sortKey = (string)($_GET['sort'] ?? 'principal_outstanding');
        $sortCol = self::ALLOWED_SORTS[$sortKey] ?? 'c.principal_outstanding';
        $sortOrder = strtolower((string)($_GET['order'] ?? 'desc')) === 'asc' ? 'ASC' : 'DESC';

        // Totals strictly from unique canonical cases rows (never joined to payments)
        $aggStmt = $pdo->prepare(
            "SELECT COUNT(*) AS total, COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos
             FROM cases c
             LEFT JOIN users u ON u.id = c.current_owner_id
             WHERE $whereSql"
        );
        $aggStmt->execute($params);
        $agg = $aggStmt->fetch();
        $total = (int)$agg['total'];
        $totalPos = (string)$agg['total_pos'];

        $sql = "SELECT
                  c.id, c.client_id, cl.name AS client_name, cl.code AS client_code,
                  c.agreement_id, c.customer_name, c.mobile_number, c.city, c.bucket,
                  c.emi_amount, c.principal_outstanding, c.bcc_pending, c.penal_pending, c.approximate_foreclosure_amount,
                  c.current_owner_id, u.full_name AS owner_name, u.employee_code AS owner_code,
                  c.case_status, c.settlement_status, c.is_locked,
                  c.last_feedback_text, c.last_feedback_at, c.row_version,
                  c.created_at, c.updated_at,
                  (SELECT coh.assigned_at FROM case_ownership_history coh
                   WHERE coh.case_id = c.id AND coh.released_at IS NULL LIMIT 1) AS assigned_at
                FROM cases c
                INNER JOIN clients cl ON cl.id = c.client_id
                LEFT JOIN users u ON u.id = c.current_owner_id
                WHERE $whereSql
                ORDER BY $sortCol $sortOrder, c.agreement_id ASC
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
            'total' => $total,
            'total_pos' => $totalPos,
        ]);
    }

    public static function facets(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $where = ['organization_id = :org_id'];
        $params = [':org_id' => (int)$ctx['organization_id']];

        if ($ctx['role_code'] !== 'MANAGEMENT') {
            $ids = $ctx['authorized_client_ids']
                ? implode(',', array_map('intval', $ctx['authorized_client_ids']))
                : '0';
            $where[] = "client_id IN ($ids)";
            $where[] = 'current_owner_id = :self_uid';
            $params[':self_uid'] = (int)$ctx['user_id'];
        }
        $w = implode(' AND ', $where);

        $bStmt = $pdo->prepare("SELECT DISTINCT bucket FROM cases WHERE $w ORDER BY bucket ASC");
        $bStmt->execute($params);
        $buckets = array_column($bStmt->fetchAll(), 'bucket');

        $cStmt = $pdo->prepare("SELECT DISTINCT city FROM cases WHERE $w ORDER BY city ASC");
        $cStmt->execute($params);
        $cities = array_column($cStmt->fetchAll(), 'city');

        $owners = [];
        if ($ctx['role_code'] === 'MANAGEMENT') {
            $oStmt = $pdo->prepare(
                "SELECT u.id, u.full_name, u.employee_code
                 FROM users u
                 INNER JOIN roles r ON r.id = u.role_id
                 WHERE u.organization_id = :org_id AND r.code = 'EMPLOYEE' AND u.status = 'ACTIVE'
                 ORDER BY u.full_name ASC"
            );
            $oStmt->execute([':org_id' => $ctx['organization_id']]);
            $owners = $oStmt->fetchAll();
        }

        Http::success([
            'buckets' => $buckets,
            'cities' => $cities,
            'owners' => $owners,
        ]);
    }

    public static function show(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);

        $stmt = $pdo->prepare(
            'SELECT
               c.*, cl.name AS client_name, cl.code AS client_code,
               u.full_name AS owner_name, u.employee_code AS owner_code, u.city AS owner_city
             FROM cases c
             INNER JOIN clients cl ON cl.id = c.client_id
             LEFT JOIN users u ON u.id = c.current_owner_id
             WHERE c.id = :id AND c.organization_id = :org_id
             LIMIT 1'
        );
        $stmt->execute([':id' => $caseId, ':org_id' => $ctx['organization_id']]);
        $case = $stmt->fetch();

        if (!$case) {
            Http::error(404, 'CASE_NOT_FOUND', 'Case record not found.');
        }

        AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);
        if ($ctx['role_code'] !== 'MANAGEMENT' && (int)$case['current_owner_id'] !== (int)$ctx['user_id']) {
            Http::error(403, 'FORBIDDEN_CASE_ACCESS', 'You can only view cases currently assigned to you.');
        }

        // Ownership timeline (half-open intervals [assigned_at, released_at))
        $oStmt = $pdo->prepare(
            'SELECT coh.*, ow.full_name AS owner_name, ow.employee_code AS owner_code,
                    ab.full_name AS assigned_by_name
             FROM case_ownership_history coh
             INNER JOIN users ow ON ow.id = coh.owner_id
             INNER JOIN users ab ON ab.id = coh.assigned_by
             WHERE coh.case_id = :cid
             ORDER BY coh.assigned_at DESC'
        );
        $oStmt->execute([':cid' => $caseId]);
        $ownership = $oStmt->fetchAll();

        // Attribute history (Management only or authorized)
        $aStmt = $pdo->prepare(
            'SELECT cah.*, u.full_name AS changed_by_name
             FROM case_attributes_history cah
             INNER JOIN users u ON u.id = cah.changed_by
             WHERE cah.case_id = :cid
             ORDER BY cah.effective_from DESC, cah.id DESC'
        );
        $aStmt->execute([':cid' => $caseId]);
        $attributes = $ctx['role_code'] === 'MANAGEMENT' ? $aStmt->fetchAll() : [];

        // Feedback
        $fStmt = $pdo->prepare(
            'SELECT cf.*, u.full_name AS user_name, u.employee_code
             FROM case_feedback cf
             INNER JOIN users u ON u.id = cf.user_id
             WHERE cf.case_id = :cid
             ORDER BY cf.created_at DESC'
        );
        $fStmt->execute([':cid' => $caseId]);
        $feedback = $fStmt->fetchAll();

        // Notes (filter out MANAGEMENT_ONLY for Employee role)
        $noteVis = $ctx['role_code'] === 'MANAGEMENT' ? '' : "AND cn.visibility = 'ALL_AUTHORIZED'";
        $nStmt = $pdo->prepare(
            "SELECT cn.*, u.full_name AS user_name, r.code AS user_role
             FROM case_notes cn
             INNER JOIN users u ON u.id = cn.user_id
             INNER JOIN roles r ON r.id = u.role_id
             WHERE cn.case_id = :cid $noteVis
             ORDER BY cn.created_at DESC"
        );
        $nStmt->execute([':cid' => $caseId]);
        $notes = $nStmt->fetchAll();

        // Case audit logs (Management only)
        $audits = [];
        if ($ctx['role_code'] === 'MANAGEMENT') {
            $auStmt = $pdo->prepare(
                'SELECT * FROM audit_logs
                 WHERE organization_id = :org_id AND entity_type = "case" AND entity_id = :eid
                 ORDER BY created_at DESC LIMIT 50'
            );
            $auStmt->execute([':org_id' => $ctx['organization_id'], ':eid' => (string)$caseId]);
            $audits = $auStmt->fetchAll();
        }

        // Case payment transactions & active settlement
        $pStmt = $pdo->prepare(
            'SELECT pt.*, u_own.full_name AS attributed_owner_name, u_own.employee_code AS attributed_owner_code,
                    u_dec.full_name AS decision_by_name
             FROM payment_transactions pt
             LEFT JOIN users u_own ON u_own.id = pt.attributed_owner_id
             LEFT JOIN users u_dec ON u_dec.id = pt.decision_by
             WHERE pt.case_id = :cid AND pt.organization_id = :org_id
             ORDER BY COALESCE(pt.payment_ts, pt.created_at) DESC'
        );
        $pStmt->execute([':cid' => $caseId, ':org_id' => $ctx['organization_id']]);
        $payments = $pStmt->fetchAll();

        $sStmt = $pdo->prepare(
            'SELECT cs.*, u.full_name AS confirmed_by_name
             FROM case_settlements cs
             INNER JOIN users u ON u.id = cs.confirmed_by
             WHERE cs.case_id = :cid AND cs.is_active = 1
             LIMIT 1'
        );
        $sStmt->execute([':cid' => $caseId]);
        $settlement = $sStmt->fetch() ?: null;

        $cshStmt = $pdo->prepare(
            'SELECT csh.*, u.full_name AS changed_by_name
             FROM case_status_history csh
             LEFT JOIN users u ON u.id = csh.changed_by
             WHERE csh.case_id = :cid AND csh.organization_id = :org_id
             ORDER BY csh.created_at DESC'
        );
        $cshStmt->execute([':cid' => $caseId, ':org_id' => $ctx['organization_id']]);
        $statusHistory = $cshStmt->fetchAll();

        $reasStmt = $pdo->prepare(
            "SELECT r.*,
                    u_prev.full_name AS previous_executive_name, u_prev.employee_code AS previous_executive_code,
                    u_new.full_name AS new_executive_name, u_new.employee_code AS new_executive_code,
                    u_by.full_name AS reassigned_by_name, u_by.employee_code AS reassigned_by_code,
                    DATE_FORMAT(CONVERT_TZ(r.reassigned_at, '+00:00', '+05:30'), '%Y-%m-%d') AS reassigned_date_ist,
                    CONCAT(DATE_FORMAT(CONVERT_TZ(r.reassigned_at, '+00:00', '+05:30'), '%H:%i:%s'), ' IST') AS reassigned_time_ist
             FROM paid_case_reassignments r
             LEFT JOIN users u_prev ON u_prev.id = r.previous_executive_id
             INNER JOIN users u_new ON u_new.id = r.new_executive_id
             INNER JOIN users u_by ON u_by.id = r.reassigned_by
             WHERE r.case_id = :cid AND r.organization_id = :org_id
             ORDER BY r.reassigned_at DESC, r.id DESC"
        );
        $reasStmt->execute([':cid' => $caseId, ':org_id' => $ctx['organization_id']]);
        $reassignmentHistory = $reasStmt->fetchAll();

        $emiAnalytics = EmiAnalyticsService::evaluateCaseById($pdo, (int)$ctx['organization_id'], $case);

        Http::success([
            'case' => $case,
            'emi_analytics' => $emiAnalytics,
            'ownership_history' => $ownership,
            'attribute_history' => $attributes,
            'case_status_history' => $statusHistory,
            'feedback' => $feedback,
            'notes' => $notes,
            'audit_logs' => $audits,
            'payments' => $payments,
            'settlement' => $settlement,
            'reassignment_history' => $reassignmentHistory,
        ]);
    }

    public static function addFeedback(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();

        $contactStatus = strtoupper(trim((string)($body['contact_status'] ?? '')));
        $feedbackCode = trim((string)($body['feedback_code'] ?? 'FIELD_VISIT'));
        $remarks = trim((string)($body['remarks'] ?? ''));
        $followUp = trim((string)($body['next_follow_up_at'] ?? ''));

        $validContact = ['CONTACTED', 'NOT_REACHABLE', 'WRONG_NUMBER', 'PROMISE_TO_PAY', 'DISPUTE', 'REFUSED', 'OTHER'];
        $fields = [];
        if (!in_array($contactStatus, $validContact, true)) {
            $fields['contact_status'] = 'Select a valid contact status.';
        }
        if ($remarks === '') {
            $fields['remarks'] = 'Remarks are required.';
        }
        if ($fields !== []) {
            Http::error(422, 'VALIDATION_ERROR', 'Please provide valid feedback details.', $fields);
        }

        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $cStmt->execute([':id' => $caseId, ':org_id' => $ctx['organization_id']]);
            $case = $cStmt->fetch();
            if (!$case) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'Case not found.');
            }
            AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);
            if ($ctx['role_code'] !== 'MANAGEMENT' && (int)$case['current_owner_id'] !== (int)$ctx['user_id']) {
                $pdo->rollBack();
                Http::error(403, 'FORBIDDEN_CASE_ACCESS', 'You can only add feedback to your assigned cases.');
            }

            $ins = $pdo->prepare(
                'INSERT INTO case_feedback
                 (organization_id, client_id, case_id, user_id, contact_status, feedback_code, remarks, next_follow_up_at)
                 VALUES (:org_id, :cid, :case_id, :uid, :cs, :fc, :rem, :fup)'
            );
            $ins->execute([
                ':org_id' => $ctx['organization_id'],
                ':cid' => $case['client_id'],
                ':case_id' => $caseId,
                ':uid' => $ctx['user_id'],
                ':cs' => $contactStatus,
                ':fc' => $feedbackCode,
                ':rem' => $remarks,
                ':fup' => $followUp !== '' ? $followUp : null,
            ]);
            $fid = (int)$pdo->lastInsertId();

            $summary = mb_substr($contactStatus . ': ' . $remarks, 0, 255);
            $pdo->prepare(
                'UPDATE cases SET last_feedback_text = :summary, last_feedback_at = UTC_TIMESTAMP(6) WHERE id = :id'
            )->execute([':summary' => $summary, ':id' => $caseId]);

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$case['client_id'],
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'CASE_FEEDBACK_ADDED',
                'case',
                $caseId,
                null,
                ['feedback_id' => $fid, 'contact_status' => $contactStatus, 'remarks' => $remarks]
            );

            $pdo->commit();
            Http::success(['id' => $fid, 'contact_status' => $contactStatus, 'remarks' => $remarks], null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function addNote(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();

        $noteText = trim((string)($body['note_text'] ?? ''));
        $requestedVis = strtoupper(trim((string)($body['visibility'] ?? 'ALL_AUTHORIZED')));
        $visibility = ($ctx['role_code'] === 'MANAGEMENT' && $requestedVis === 'MANAGEMENT_ONLY')
            ? 'MANAGEMENT_ONLY'
            : 'ALL_AUTHORIZED';

        if ($noteText === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Note text is required.', ['note_text' => 'Note text is required.']);
        }

        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $cStmt->execute([':id' => $caseId, ':org_id' => $ctx['organization_id']]);
            $case = $cStmt->fetch();
            if (!$case) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'Case not found.');
            }
            AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);
            if ($ctx['role_code'] !== 'MANAGEMENT' && (int)$case['current_owner_id'] !== (int)$ctx['user_id']) {
                $pdo->rollBack();
                Http::error(403, 'FORBIDDEN_CASE_ACCESS', 'You can only add notes to your assigned cases.');
            }

            $ins = $pdo->prepare(
                'INSERT INTO case_notes (organization_id, client_id, case_id, user_id, visibility, note_text)
                 VALUES (:org_id, :cid, :case_id, :uid, :vis, :nt)'
            );
            $ins->execute([
                ':org_id' => $ctx['organization_id'],
                ':cid' => $case['client_id'],
                ':case_id' => $caseId,
                ':uid' => $ctx['user_id'],
                ':vis' => $visibility,
                ':nt' => $noteText,
            ]);
            $nid = (int)$pdo->lastInsertId();

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$case['client_id'],
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'CASE_NOTE_ADDED',
                'case',
                $caseId,
                null,
                ['note_id' => $nid, 'visibility' => $visibility, 'note_text' => $noteText]
            );

            $pdo->commit();
            Http::success([
                'id' => $nid,
                'visibility' => $visibility,
                'note_text' => $noteText,
            ], null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function toggleLock(PDO $pdo, int $caseId, bool $lock): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);

        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $cStmt->execute([':id' => $caseId, ':org_id' => $ctx['organization_id']]);
            $case = $cStmt->fetch();
            if (!$case) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'Case not found.');
            }
            AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);

            $newVal = $lock ? 1 : 0;
            $pdo->prepare('UPDATE cases SET is_locked = :lk, row_version = row_version + 1 WHERE id = :id')
                ->execute([':lk' => $newVal, ':id' => $caseId]);

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$case['client_id'],
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                $lock ? 'CASE_LOCKED' : 'CASE_UNLOCKED',
                'case',
                $caseId,
                ['is_locked' => (bool)$case['is_locked']],
                ['is_locked' => $lock]
            );

            $pdo->commit();
            Http::success(['id' => $caseId, 'is_locked' => $lock]);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function exportCsv(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        [$whereSql, $params] = self::buildFilterSql($ctx);

        $stmt = $pdo->prepare(
            "SELECT
               c.agreement_id, cl.name AS client_name, c.customer_name, c.mobile_number,
               c.city, c.bucket, c.emi_amount, c.principal_outstanding, c.bcc_pending, c.penal_pending,
               c.approximate_foreclosure_amount, COALESCE(u.full_name, 'Unassigned') AS owner_name,
               c.case_status, c.settlement_status, c.last_feedback_text
             FROM cases c
             INNER JOIN clients cl ON cl.id = c.client_id
             LEFT JOIN users u ON u.id = c.current_owner_id
             WHERE $whereSql
             ORDER BY c.principal_outstanding DESC, c.agreement_id ASC"
        );
        $stmt->execute($params);
        $rows = $stmt->fetchAll();

        $filename = 'mahavtaar_cases_' . gmdate('Ymd_His') . '.csv';
        $pdo->prepare(
            'INSERT INTO export_logs (organization_id, user_id, export_type, filters_json, row_count, file_name, request_id)
             VALUES (:org_id, :uid, "CASES_REGISTER_CSV", :fjson, :cnt, :fname, :rid)'
        )->execute([
            ':org_id' => $ctx['organization_id'],
            ':uid' => $ctx['user_id'],
            ':fjson' => json_encode($_GET, JSON_UNESCAPED_UNICODE),
            ':cnt' => count($rows),
            ':fname' => $filename,
            ':rid' => Http::requestId(),
        ]);

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'CASES_EXPORTED',
            'export_log',
            $filename,
            null,
            ['row_count' => count($rows)]
        );

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . $filename . '"');
        $out = fopen('php://output', 'wb');
        fputcsv($out, [
            'Agreement ID', 'Client', 'Customer Name', 'Mobile Number', 'City', 'Bucket',
            'EMI Amount', 'Principal Outstanding', 'BCC Pending', 'Penal Pending', 'Approx Foreclosure', 'Owner',
            'Case Status', 'Settlement Status', 'Latest Feedback',
        ]);
        foreach ($rows as $r) {
            fputcsv($out, array_values($r));
        }
        fclose($out);
        exit;
    }
}
