<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use DateTimeImmutable;
use DateTimeZone;
use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AllocationEngine;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Services\EmiAnalyticsService;
use Mahavtaar\Support\Http;
use PDO;

final class ReleasesController
{
    private static function parseMultiParam(array $src, string ...$keys): array
    {
        $out = [];
        $seen = [];
        foreach ($keys as $k) {
            if (!isset($src[$k])) {
                continue;
            }
            $vals = is_array($src[$k]) ? $src[$k] : explode(',', (string)$src[$k]);
            foreach ($vals as $v) {
                $clean = trim((string)$v);
                if ($clean !== '' && !isset($seen[$clean])) {
                    $seen[$clean] = true;
                    $out[] = $clean;
                }
            }
        }
        return $out;
    }

    private static function sumDecimalValues(array $values): string
    {
        $totalPaise = 0;
        foreach ($values as $v) {
            $totalPaise += AllocationEngine::toPaise((string)($v ?? '0'));
        }
        return AllocationEngine::paiseToDecimal($totalPaise);
    }

    private static function toIstDate(string $utcOrIso): string
    {
        if (trim($utcOrIso) === '') {
            return '';
        }
        try {
            $dt = new DateTimeImmutable($utcOrIso, new DateTimeZone('UTC'));
            return $dt->setTimezone(new DateTimeZone('Asia/Kolkata'))->format('Y-m-d');
        } catch (\Throwable) {
            return substr($utcOrIso, 0, 10);
        }
    }

    public static function queueCounts(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $orgId = (int)$ctx['organization_id'];
        $userId = (int)$ctx['user_id'];
        $isMgmt = $ctx['role_code'] === 'MANAGEMENT';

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
                "SELECT
                    SUM(CASE WHEN status = 'PENDING_MANAGEMENT' THEN 1 ELSE 0 END) AS pending_mgmt,
                    SUM(CASE WHEN status = 'PENDING_RECIPIENT' THEN 1 ELSE 0 END) AS pending_rec
                 FROM transfer_requests WHERE organization_id = :org_id"
            );
            $trStmt->execute([':org_id' => $orgId]);
            $trRow = $trStmt->fetch() ?: [];
            $pendingMgmtTr = (int)($trRow['pending_mgmt'] ?? 0);
            $pendingRecTr = (int)($trRow['pending_rec'] ?? 0);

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
                'pending_transfers' => $pendingMgmtTr + $pendingRecTr,
                'pending_mgmt_transfers' => $pendingMgmtTr,
                'pending_recipient_transfers' => $pendingRecTr,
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
        $includeInactive = $ctx['role_code'] === 'MANAGEMENT' && ((string)($_GET['include_inactive'] ?? '') === '1');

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

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'RELEASE_REASON_CREATED',
            'release_reason',
            $id,
            null,
            ['label' => $label]
        );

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

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'RELEASE_REASON_UPDATED',
            'release_reason',
            $reasonId,
            ['label' => $existing['label'], 'is_active' => (bool)$existing['is_active']],
            ['label' => $label, 'is_active' => $isActive]
        );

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

        if ($ctx['role_code'] !== 'MANAGEMENT') {
            $where[] = 'rr.requested_by = :req_uid';
            $params[':req_uid'] = (int)$ctx['user_id'];
        } else {
            $clientIds = array_values(array_filter(
                array_map('intval', self::parseMultiParam($_GET, 'client_ids', 'client_id')),
                static fn(int $v): bool => $v > 0
            ));
            if ($clientIds !== []) {
                $ph = [];
                foreach ($clientIds as $idx => $cid) {
                    AuthMiddleware::assertClientScope($ctx, $cid);
                    $k = ":cid_{$idx}";
                    $ph[] = $k;
                    $params[$k] = $cid;
                }
                $where[] = 'rr.client_id IN (' . implode(',', $ph) . ')';
            }

            $execIds = array_values(array_filter(
                array_map('intval', self::parseMultiParam($_GET, 'executive_ids', 'executive_id')),
                static fn(int $v): bool => $v > 0
            ));
            if ($execIds !== []) {
                $ph = [];
                foreach ($execIds as $idx => $eid) {
                    $k = ":eid_{$idx}";
                    $ph[] = $k;
                    $params[$k] = $eid;
                }
                $where[] = 'rr.requested_by IN (' . implode(',', $ph) . ')';
            }
        }

        $status = strtoupper(trim((string)($_GET['status'] ?? '')));
        if ($status === 'OPEN') {
            $where[] = "rr.status IN ('PENDING', 'NEEDS_CLARIFICATION')";
        } elseif (in_array($status, ['PENDING', 'NEEDS_CLARIFICATION', 'APPROVED', 'REJECTED', 'WITHDRAWN'], true)) {
            $where[] = 'rr.status = :status';
            $params[':status'] = $status;
        }

        $reasons = self::parseMultiParam($_GET, 'reasons', 'reason');
        if ($reasons !== []) {
            $ph = [];
            foreach ($reasons as $idx => $rsn) {
                $k = ":rsn_{$idx}";
                $ph[] = $k;
                $params[$k] = $rsn;
            }
            $where[] = 'rr.reason_text IN (' . implode(',', $ph) . ')';
        }

        $buckets = self::parseMultiParam($_GET, 'buckets', 'bucket');
        if ($buckets !== []) {
            $ph = [];
            foreach ($buckets as $idx => $bk) {
                $k = ":bk_{$idx}";
                $ph[] = $k;
                $params[$k] = $bk;
            }
            $where[] = 'c.bucket IN (' . implode(',', $ph) . ')';
        }

        $cities = self::parseMultiParam($_GET, 'cities', 'city');
        if ($cities !== []) {
            $ph = [];
            foreach ($cities as $idx => $ct) {
                $k = ":ct_{$idx}";
                $ph[] = $k;
                $params[$k] = $ct;
            }
            $where[] = 'c.city IN (' . implode(',', $ph) . ')';
        }

        $states = array_map('strtolower', self::parseMultiParam($_GET, 'states', 'state'));
        if ($states !== []) {
            $ph = [];
            foreach ($states as $idx => $st) {
                $k = ":st_{$idx}";
                $ph[] = $k;
                $params[$k] = $st;
            }
            $where[] = 'LOWER(c.state) IN (' . implode(',', $ph) . ')';
        }

        $validCaseStatuses = [
            'UNASSIGNED', 'ACTIVE', 'RELEASE_REQUESTED', 'READY_TO_ASSIGN',
            'ALREADY_PAID', 'RESTRICTED',
        ];
        $caseStatuses = array_values(array_filter(
            array_map('strtoupper', self::parseMultiParam($_GET, 'case_statuses', 'case_status')),
            static fn(string $s): bool => in_array($s, $validCaseStatuses, true)
        ));
        if ($caseStatuses !== []) {
            $ph = [];
            foreach ($caseStatuses as $idx => $cs) {
                $k = ":cst_{$idx}";
                $ph[] = $k;
                $params[$k] = $cs;
            }
            $where[] = 'c.case_status IN (' . implode(',', $ph) . ')';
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
                       c.agreement_id, c.customer_name, c.mobile_number, c.city, c.state, c.bucket,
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

        foreach ($rows as &$row) {
            $row['state'] = EmiAnalyticsService::inferStateFromCity($row['city'] ?? null, $row['state'] ?? null);
            $row['mobile_number'] = WorkActivityController::maskPhone($row['mobile_number'] ?? null) ?? '';
        }
        unset($row);

        Http::success($rows, ['page' => $page, 'per_page' => $perPage, 'total' => $total]);
    }

    public static function hub(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);
        [$page, $perPage, $offset] = Http::pagination();

        $orgId = (int)$ctx['organization_id'];
        $rawTab = strtoupper(trim((string)($_GET['tab'] ?? 'RELEASE')));
        $tab = in_array($rawTab, ['PAID', 'HOLD', 'RELEASE', 'READY', 'NO_WORK_PAID'], true) ? $rawTab : 'RELEASE';

        $authClientIds = array_values(array_filter(array_map('intval', $ctx['authorized_client_ids'] ?? []), static fn($v) => $v > 0));
        if ($authClientIds === []) {
            $authClientIds = [0];
        }
        $clientSetSql = implode(',', $authClientIds);

        // 1. Precompute strictly isolated DAC, ECS, SPECIAL totals by case_id (never combined in analytics)
        $payMap = [];
        $payStmt = $pdo->prepare(
            "SELECT case_id, payment_type, amount
             FROM payment_transactions
             WHERE organization_id = :org_id AND decision_status = 'PAID'"
        );
        $payStmt->execute([':org_id' => $orgId]);
        foreach ($payStmt->fetchAll() as $pt) {
            $cid = (int)$pt['case_id'];
            if (!isset($payMap[$cid])) {
                $payMap[$cid] = ['dac' => 0, 'ecs' => 0, 'special' => 0];
            }
            $paise = AllocationEngine::toPaise((string)$pt['amount']);
            if ($pt['payment_type'] === 'DAC') {
                $payMap[$cid]['dac'] += $paise;
            } elseif ($pt['payment_type'] === 'ECS') {
                $payMap[$cid]['ecs'] += $paise;
            } elseif ($pt['payment_type'] === 'SPECIAL') {
                $payMap[$cid]['special'] += $paise;
            }
        }

        // 2. Load organization cases in client scope
        $casesStmt = $pdo->prepare(
            "SELECT c.*, cl.name AS client_name, cl.code AS client_code
             FROM cases c
             INNER JOIN clients cl ON cl.id = c.client_id
             WHERE c.organization_id = :org_id AND c.client_id IN ({$clientSetSql})"
        );
        $casesStmt->execute([':org_id' => $orgId]);
        $orgCases = $casesStmt->fetchAll();
        $caseById = [];
        foreach ($orgCases as &$oc) {
            $oc['id'] = (int)$oc['id'];
            $oc['client_id'] = (int)$oc['client_id'];
            $oc['is_locked'] = (bool)$oc['is_locked'];
            $oc['current_owner_id'] = $oc['current_owner_id'] !== null ? (int)$oc['current_owner_id'] : null;
            $oc['state'] = EmiAnalyticsService::inferStateFromCity($oc['city'] ?? null, $oc['state'] ?? null);
            $caseById[$oc['id']] = $oc;
        }
        unset($oc);

        // 3. Load users lookup
        $uStmt = $pdo->prepare(
            "SELECT u.id, u.full_name, u.employee_code, u.status, r.code AS role_code
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             WHERE u.organization_id = :org_id"
        );
        $uStmt->execute([':org_id' => $orgId]);
        $userMap = [];
        $facetsExecutives = [];
        foreach ($uStmt->fetchAll() as $u) {
            $uid = (int)$u['id'];
            $userMap[$uid] = $u;
            if ($u['role_code'] === 'EMPLOYEE' && $u['status'] === 'ACTIVE') {
                $facetsExecutives[] = [
                    'id' => $uid,
                    'full_name' => (string)$u['full_name'],
                    'employee_code' => (string)$u['employee_code'],
                ];
            }
        }
        usort($facetsExecutives, static fn(array $a, array $b): int => strcmp($a['full_name'], $b['full_name']));

        // 4. Load release requests & build lookup maps
        $rrStmt = $pdo->prepare(
            "SELECT * FROM release_requests WHERE organization_id = :org_id ORDER BY id ASC"
        );
        $rrStmt->execute([':org_id' => $orgId]);
        $allRrs = $rrStmt->fetchAll();

        $openRelByCase = [];
        $lastApprovedRelByCase = [];
        $openRelAll = [];
        $reasonLookup = [];

        foreach ($allRrs as $rr) {
            $cid = (int)$rr['case_id'];
            $reasonLookup[(string)$rr['reason_text']] = true;
            if ($rr['status'] === 'PENDING' || $rr['status'] === 'NEEDS_CLARIFICATION') {
                $openRelAll[] = $rr;
                if (!isset($openRelByCase[$cid]) || (string)$rr['submitted_at'] > (string)$openRelByCase[$cid]['submitted_at']) {
                    $openRelByCase[$cid] = $rr;
                }
            } elseif ($rr['status'] === 'APPROVED') {
                if (!isset($lastApprovedRelByCase[$cid]) || (string)($rr['decided_at'] ?? '') > (string)($lastApprovedRelByCase[$cid]['decided_at'] ?? '')) {
                    $lastApprovedRelByCase[$cid] = $rr;
                }
            }
        }

        // 5. Load ownership history open / last closed per case
        $ohStmt = $pdo->prepare(
            "SELECT case_id, owner_id, assigned_at, released_at
             FROM case_ownership_history
             WHERE organization_id = :org_id
             ORDER BY id ASC"
        );
        $ohStmt->execute([':org_id' => $orgId]);
        $openOhCases = [];
        $lastClosedOhByCase = [];
        foreach ($ohStmt->fetchAll() as $oh) {
            $cid = (int)$oh['case_id'];
            if ($oh['released_at'] === null) {
                $openOhCases[$cid] = true;
            } elseif (!isset($lastClosedOhByCase[$cid]) || (string)$oh['released_at'] > (string)$lastClosedOhByCase[$cid]['released_at']) {
                $lastClosedOhByCase[$cid] = $oh;
            }
        }

        $explicitAlreadyPaid = in_array(
            'ALREADY_PAID',
            array_map('strtoupper', self::parseMultiParam($_GET, 'case_statuses', 'case_status')),
            true
        );

        $paidAll = [];
        $holdAll = [];
        $readyAll = [];
        $noWorkAll = [];

        foreach ($orgCases as $c) {
            $cid = (int)$c['id'];
            $openRel = $openRelByCase[$cid] ?? null;
            $openReasonPaid = $openRel !== null && preg_match('/(paid|settled)/i', (string)$openRel['reason_text']) === 1;

            // PAID tab membership
            $matchesPaid = ($c['last_feedback_type'] ?? null) === 'Paid'
                || ($c['settlement_status'] ?? '') === 'PENDING_CONFIRMATION'
                || $openReasonPaid;
            if ($matchesPaid) {
                if (!(($c['case_status'] ?? '') === 'ALREADY_PAID' && ($c['settlement_status'] ?? '') === 'CONFIRMED_SETTLED' && $openRel === null && !$explicitAlreadyPaid)) {
                    $paidAll[] = $c;
                }
            }

            // HOLD tab membership
            if (!(($c['case_status'] ?? '') === 'ALREADY_PAID' && ($c['settlement_status'] ?? '') === 'CONFIRMED_SETTLED')) {
                if (
                    ($c['last_feedback_type'] ?? null) === 'Hold'
                    || ($c['case_status'] ?? '') === 'RESTRICTED'
                    || ($openRel !== null && $openRel['status'] === 'NEEDS_CLARIFICATION')
                ) {
                    $holdAll[] = $c;
                }
            }

            // READY pool membership
            if (
                ($c['case_status'] ?? '') === 'READY_TO_ASSIGN'
                && !$c['is_locked']
                && $c['current_owner_id'] === null
                && ($c['settlement_status'] ?? '') !== 'CONFIRMED_SETTLED'
                && !isset($openOhCases[$cid])
                && $openRel === null
            ) {
                $readyAll[] = $c;
            }

            // NO_WORK_PAID admin zero-credit review membership
            $hasPaidTx = isset($payMap[$cid]) && ($payMap[$cid]['dac'] + $payMap[$cid]['ecs'] + $payMap[$cid]['special']) > 0;
            if (
                ($c['case_status'] ?? '') !== 'ALREADY_PAID'
                && ($c['settlement_status'] ?? '') !== 'CONFIRMED_SETTLED'
                && !$c['is_locked']
                && !$hasPaidTx
                && (($c['last_availability'] ?? null) === 'No' || ($c['last_standard_feedback'] ?? null) === 'Non Contactable')
            ) {
                $noWorkAll[] = $c;
            }
        }

        // 6. Live Ready Pool intake metrics (today IST & last 7 days)
        $nowIst = new DateTimeImmutable('now', new DateTimeZone('Asia/Kolkata'));
        $istToday = $nowIst->format('Y-m-d');
        $sevenDaysAgoTs = time() - (7 * 86400);
        $readyTodayCases = [];
        $ready7dCases = [];
        $sourceMap = [];

        foreach ($readyAll as $c) {
            $cid = (int)$c['id'];
            $lastRel = $lastApprovedRelByCase[$cid] ?? null;
            $lastOh = $lastClosedOhByCase[$cid] ?? null;
            $approvedAt = (string)($lastRel['decided_at'] ?? $lastOh['released_at'] ?? $c['updated_at'] ?? '');
            if (self::toIstDate($approvedAt) === $istToday) {
                $readyTodayCases[] = $c;
            }
            $approvedTs = $approvedAt !== '' ? strtotime($approvedAt . ' UTC') : false;
            if ($approvedTs === false && $approvedAt !== '') {
                $approvedTs = strtotime($approvedAt);
            }
            if ($approvedTs !== false && $approvedTs >= $sevenDaysAgoTs) {
                $ready7dCases[] = $c;
                $prevOwner = $lastOh !== null ? (string)($userMap[(int)$lastOh['owner_id']]['full_name'] ?? 'System') : 'Unassigned';
                $reason = (string)($lastRel['reason_text'] ?? 'Pool Release');
                $sKey = $prevOwner . '|||' . $reason;
                if (!isset($sourceMap[$sKey])) {
                    $sourceMap[$sKey] = [
                        'executive_name' => $prevOwner,
                        'reason' => $reason,
                        'count' => 0,
                        'pos_paise' => 0,
                    ];
                }
                $sourceMap[$sKey]['count']++;
                $sourceMap[$sKey]['pos_paise'] += AllocationEngine::toPaise((string)$c['principal_outstanding']);
            }
        }

        $sourceList = array_values($sourceMap);
        usort($sourceList, static function (array $a, array $b): int {
            if ($b['count'] !== $a['count']) {
                return $b['count'] <=> $a['count'];
            }
            return $b['pos_paise'] <=> $a['pos_paise'];
        });
        $readyRecentSources = array_map(
            static fn(array $s): array => [
                'executive_name' => $s['executive_name'],
                'reason' => $s['reason'],
                'count' => $s['count'],
                'pos' => AllocationEngine::paiseToDecimal($s['pos_paise']),
            ],
            array_slice($sourceList, 0, 5)
        );

        $nowUtcTs = time();
        $buildHubItem = static function (array $c, ?array $rrOverride = null) use (
            &$userMap,
            &$openRelByCase,
            &$lastApprovedRelByCase,
            &$lastClosedOhByCase,
            &$payMap,
            $nowUtcTs
        ): array {
            $cid = (int)$c['id'];
            $currOwnerId = $c['current_owner_id'] !== null ? (int)$c['current_owner_id'] : null;
            $currOwner = $currOwnerId !== null ? ($userMap[$currOwnerId] ?? null) : null;
            $lastOh = $lastClosedOhByCase[$cid] ?? null;
            $prevOwnerId = $lastOh !== null ? (int)$lastOh['owner_id'] : null;
            $prevOwner = $prevOwnerId !== null ? ($userMap[$prevOwnerId] ?? null) : null;
            $rr = $rrOverride ?? ($openRelByCase[$cid] ?? ($lastApprovedRelByCase[$cid] ?? null));
            $reqBy = $rr !== null ? (int)$rr['requested_by'] : null;
            $reqUser = $reqBy !== null ? ($userMap[$reqBy] ?? null) : null;
            $payAgg = $payMap[$cid] ?? ['dac' => 0, 'ecs' => 0, 'special' => 0];
            $approvedAt = ($rr !== null && $rr['status'] === 'APPROVED')
                ? ($rr['decided_at'] ?? null)
                : ($lastOh['released_at'] ?? null);

            $daysInPool = null;
            if (($c['case_status'] ?? '') === 'READY_TO_ASSIGN') {
                $anchorStr = (string)($approvedAt ?? $c['updated_at'] ?? '');
                $anchorTs = $anchorStr !== '' ? strtotime($anchorStr . ' UTC') : false;
                if ($anchorTs === false && $anchorStr !== '') {
                    $anchorTs = strtotime($anchorStr);
                }
                $daysInPool = $anchorTs !== false ? max(0, (int)floor(($nowUtcTs - $anchorTs) / 86400)) : 0;
            }

            return [
                'case_id' => $cid,
                'agreement_id' => (string)$c['agreement_id'],
                'client_id' => (int)$c['client_id'],
                'client_name' => (string)$c['client_name'],
                'client_code' => (string)$c['client_code'],
                'customer_name' => (string)$c['customer_name'],
                'mobile_number' => WorkActivityController::maskPhone((string)$c['mobile_number']) ?? '',
                'city' => (string)$c['city'],
                'state' => $c['state'] ?? EmiAnalyticsService::inferStateFromCity($c['city'] ?? null, null),
                'bucket' => (string)$c['bucket'],
                'principal_outstanding' => (string)$c['principal_outstanding'],
                'emi_amount' => (string)$c['emi_amount'],
                'case_status' => (string)$c['case_status'],
                'settlement_status' => (string)$c['settlement_status'],
                'is_locked' => (bool)$c['is_locked'],
                'current_owner_id' => $currOwnerId,
                'current_owner_name' => $currOwner !== null ? (string)$currOwner['full_name'] : null,
                'current_owner_code' => $currOwner !== null ? (string)$currOwner['employee_code'] : null,
                'previous_owner_id' => $prevOwnerId,
                'previous_owner_name' => $prevOwner !== null ? (string)$prevOwner['full_name'] : null,
                'previous_owner_code' => $prevOwner !== null ? (string)$prevOwner['employee_code'] : null,
                'previous_assigned_at' => $lastOh['assigned_at'] ?? null,
                'last_feedback_type' => $c['last_feedback_type'] ?? null,
                'last_standard_feedback' => $c['last_standard_feedback'] ?? null,
                'last_non_contactable_reason' => $c['last_non_contactable_reason'] ?? null,
                'last_availability' => $c['last_availability'] ?? null,
                'last_feedback_text' => $c['last_feedback_text'] ?? null,
                'last_feedback_at' => $c['last_feedback_at'] ?? null,
                'last_ref1_standard_feedback' => $c['last_ref1_standard_feedback'] ?? null,
                'last_ref2_standard_feedback' => $c['last_ref2_standard_feedback'] ?? null,
                'release_request_id' => $rr !== null ? (int)$rr['id'] : null,
                'release_status' => $rr !== null ? (string)$rr['status'] : null,
                'release_reason' => $rr !== null
                    ? (string)$rr['reason_text']
                    : (($c['case_status'] ?? '') === 'READY_TO_ASSIGN' ? 'Pool Release' : null),
                'release_remarks' => $rr !== null ? ($rr['remarks'] ?? null) : null,
                'release_submitted_at' => $rr !== null ? ($rr['submitted_at'] ?? null) : null,
                'release_approved_at' => $approvedAt,
                'requested_by' => $reqBy,
                'requested_by_name' => $reqUser !== null ? (string)$reqUser['full_name'] : null,
                'days_in_pool' => $daysInPool,
                'dac_paid' => AllocationEngine::paiseToDecimal($payAgg['dac']),
                'ecs_paid' => AllocationEngine::paiseToDecimal($payAgg['ecs']),
                'special_paid' => AllocationEngine::paiseToDecimal($payAgg['special']),
                'total_paid' => AllocationEngine::paiseToDecimal($payAgg['dac'] + $payAgg['ecs'] + $payAgg['special']),
                'zero_credit_excluded' => !empty($c['zero_credit_excluded']),
                'zero_credit_reason' => $c['zero_credit_reason'] ?? null,
            ];
        };

        // 7. Build tab items
        $tabItems = [];
        if ($tab === 'PAID') {
            foreach ($paidAll as $c) {
                $tabItems[] = $buildHubItem($c);
            }
        } elseif ($tab === 'HOLD') {
            foreach ($holdAll as $c) {
                $tabItems[] = $buildHubItem($c);
            }
        } elseif ($tab === 'READY') {
            foreach ($readyAll as $c) {
                $tabItems[] = $buildHubItem($c);
            }
        } elseif ($tab === 'NO_WORK_PAID') {
            foreach ($noWorkAll as $c) {
                $tabItems[] = $buildHubItem($c);
            }
        } else {
            $relStatusFilter = strtoupper(trim((string)($_GET['release_status'] ?? 'OPEN')));
            $rels = [];
            foreach ($allRrs as $rr) {
                $st = (string)$rr['status'];
                if ($relStatusFilter === 'OPEN') {
                    if ($st === 'PENDING' || $st === 'NEEDS_CLARIFICATION') {
                        $rels[] = $rr;
                    }
                } elseif ($relStatusFilter === '' || $relStatusFilter === 'ALL' || $st === $relStatusFilter) {
                    $rels[] = $rr;
                }
            }
            $statusOrder = ['PENDING' => 1, 'NEEDS_CLARIFICATION' => 2, 'APPROVED' => 3, 'REJECTED' => 4, 'WITHDRAWN' => 5];
            usort($rels, static function (array $a, array $b) use ($statusOrder): int {
                $oa = $statusOrder[$a['status']] ?? 9;
                $ob = $statusOrder[$b['status']] ?? 9;
                if ($oa !== $ob) {
                    return $oa <=> $ob;
                }
                return strcmp((string)$b['submitted_at'], (string)$a['submitted_at']);
            });
            foreach ($rels as $rr) {
                $cid = (int)$rr['case_id'];
                if (isset($caseById[$cid])) {
                    $tabItems[] = $buildHubItem($caseById[$cid], $rr);
                }
            }
        }

        // 8. Apply shared Multi-Select Filters
        $clientIds = array_values(array_filter(
            array_map('intval', self::parseMultiParam($_GET, 'client_ids', 'client_id')),
            static fn(int $v): bool => $v > 0
        ));
        if ($clientIds !== []) {
            $cSet = array_flip($clientIds);
            $tabItems = array_values(array_filter($tabItems, static fn(array $it): bool => isset($cSet[$it['client_id']])));
        }

        $buckets = self::parseMultiParam($_GET, 'buckets', 'bucket');
        if ($buckets !== []) {
            $bSet = array_flip($buckets);
            $tabItems = array_values(array_filter($tabItems, static fn(array $it): bool => isset($bSet[$it['bucket']])));
        }

        $states = array_map('strtolower', self::parseMultiParam($_GET, 'states', 'state'));
        if ($states !== []) {
            $sSet = array_flip($states);
            $tabItems = array_values(array_filter($tabItems, static fn(array $it): bool => isset($sSet[strtolower((string)($it['state'] ?? ''))])));
        }

        $cities = self::parseMultiParam($_GET, 'cities', 'city');
        if ($cities !== []) {
            $ciSet = array_flip($cities);
            $tabItems = array_values(array_filter($tabItems, static fn(array $it): bool => isset($ciSet[$it['city']])));
        }

        $caseStatuses = array_map('strtoupper', self::parseMultiParam($_GET, 'case_statuses', 'case_status'));
        if ($caseStatuses !== []) {
            $csSet = array_flip($caseStatuses);
            $tabItems = array_values(array_filter($tabItems, static fn(array $it): bool => isset($csSet[$it['case_status']])));
        }

        $execIds = array_values(array_filter(
            array_map('intval', self::parseMultiParam($_GET, 'executive_ids', 'executive_id', 'previous_owner_id')),
            static fn(int $v): bool => $v > 0
        ));
        if ($execIds !== []) {
            $eSet = array_flip($execIds);
            $tabItems = array_values(array_filter(
                $tabItems,
                static fn(array $it): bool =>
                    ($it['current_owner_id'] !== null && isset($eSet[$it['current_owner_id']]))
                    || ($it['requested_by'] !== null && isset($eSet[$it['requested_by']]))
                    || ($it['previous_owner_id'] !== null && isset($eSet[$it['previous_owner_id']]))
            ));
        }

        $reasons = self::parseMultiParam($_GET, 'reasons', 'reason', 'release_reason');
        if ($reasons !== []) {
            $rSet = array_flip($reasons);
            $tabItems = array_values(array_filter($tabItems, static fn(array $it): bool => $it['release_reason'] !== null && isset($rSet[$it['release_reason']])));
        }

        if (isset($_GET['pos_min']) && $_GET['pos_min'] !== '' && is_numeric($_GET['pos_min'])) {
            $minPaise = AllocationEngine::toPaise((string)$_GET['pos_min']);
            $tabItems = array_values(array_filter($tabItems, static fn(array $it): bool => AllocationEngine::toPaise($it['principal_outstanding']) >= $minPaise));
        }
        if (isset($_GET['pos_max']) && $_GET['pos_max'] !== '' && is_numeric($_GET['pos_max'])) {
            $maxPaise = AllocationEngine::toPaise((string)$_GET['pos_max']);
            $tabItems = array_values(array_filter($tabItems, static fn(array $it): bool => AllocationEngine::toPaise($it['principal_outstanding']) <= $maxPaise));
        }

        $q = strtolower(trim((string)($_GET['q'] ?? '')));
        if ($q !== '') {
            $tabItems = array_values(array_filter($tabItems, static function (array $it) use ($q): bool {
                return str_contains(strtolower($it['agreement_id']), $q)
                    || str_contains(strtolower($it['customer_name']), $q)
                    || str_contains($it['mobile_number'], $q)
                    || str_contains(strtolower($it['city']), $q)
                    || str_contains(strtolower((string)($it['current_owner_name'] ?? '')), $q)
                    || str_contains(strtolower((string)($it['requested_by_name'] ?? '')), $q)
                    || str_contains(strtolower((string)($it['previous_owner_name'] ?? '')), $q);
            }));
        }

        // 9. Sort items per tab
        if ($tab === 'READY') {
            usort($tabItems, static function (array $a, array $b): int {
                $da = (int)($a['days_in_pool'] ?? 0);
                $db = (int)($b['days_in_pool'] ?? 0);
                if ($db !== $da) {
                    return $db <=> $da;
                }
                return AllocationEngine::toPaise($b['principal_outstanding']) <=> AllocationEngine::toPaise($a['principal_outstanding']);
            });
        } elseif ($tab !== 'RELEASE') {
            usort(
                $tabItems,
                static fn(array $a, array $b): int =>
                    AllocationEngine::toPaise($b['principal_outstanding']) <=> AllocationEngine::toPaise($a['principal_outstanding'])
            );
        }

        $total = count($tabItems);
        $totalPos = self::sumDecimalValues(array_column($tabItems, 'principal_outstanding'));
        $pagedItems = array_slice($tabItems, $offset, $perPage);

        // 10. Compute open release unique POS + facets
        $relUniqueCases = [];
        foreach ($openRelAll as $rr) {
            $cid = (int)$rr['case_id'];
            if (isset($caseById[$cid])) {
                $relUniqueCases[$cid] = $caseById[$cid];
            }
        }

        $facetsBucketsMap = [];
        $facetsStatesMap = [];
        $facetsCitiesMap = [];
        foreach ($orgCases as $c) {
            if (($c['bucket'] ?? '') !== '') {
                $facetsBucketsMap[(string)$c['bucket']] = true;
            }
            if (($c['state'] ?? '') !== '') {
                $facetsStatesMap[(string)$c['state']] = true;
            }
            if (($c['city'] ?? '') !== '') {
                $facetsCitiesMap[(string)$c['city']] = true;
            }
        }
        $facetsBuckets = array_keys($facetsBucketsMap);
        sort($facetsBuckets);
        $facetsStates = array_keys($facetsStatesMap);
        sort($facetsStates);
        $facetsCities = array_keys($facetsCitiesMap);
        sort($facetsCities);

        $rrActiveStmt = $pdo->prepare('SELECT label FROM release_reasons WHERE organization_id = :org_id AND is_active = 1');
        $rrActiveStmt->execute([':org_id' => $orgId]);
        foreach ($rrActiveStmt->fetchAll() as $rl) {
            $reasonLookup[(string)$rl['label']] = true;
        }
        $facetsReasons = array_keys($reasonLookup);
        sort($facetsReasons);

        $filterSummary = WorkActivityController::computeFilterSummary($pdo, $orgId, $tabItems);

        Http::success([
            'tab' => $tab,
            'summary' => [
                'paid_count' => count($paidAll),
                'paid_pos' => self::sumDecimalValues(array_column($paidAll, 'principal_outstanding')),
                'hold_count' => count($holdAll),
                'hold_pos' => self::sumDecimalValues(array_column($holdAll, 'principal_outstanding')),
                'release_count' => count($openRelAll),
                'release_pos' => self::sumDecimalValues(array_column(array_values($relUniqueCases), 'principal_outstanding')),
                'ready_count' => count($readyAll),
                'ready_pos' => self::sumDecimalValues(array_column($readyAll, 'principal_outstanding')),
                'no_work_count' => count($noWorkAll),
                'no_work_pos' => self::sumDecimalValues(array_column($noWorkAll, 'principal_outstanding')),
                'ready_today_count' => count($readyTodayCases),
                'ready_today_pos' => self::sumDecimalValues(array_column($readyTodayCases, 'principal_outstanding')),
                'ready_recent_7d_count' => count($ready7dCases),
                'ready_recent_7d_pos' => self::sumDecimalValues(array_column($ready7dCases, 'principal_outstanding')),
                'ready_recent_sources' => $readyRecentSources,
            ],
            'facets' => [
                'buckets' => $facetsBuckets,
                'states' => $facetsStates,
                'cities' => $facetsCities,
                'case_statuses' => ['ACTIVE', 'RELEASE_REQUESTED', 'READY_TO_ASSIGN', 'UNASSIGNED', 'RESTRICTED', 'ALREADY_PAID'],
                'executives' => $facetsExecutives,
                'reasons' => $facetsReasons,
            ],
            'items' => $pagedItems,
        ], [
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
            'total_pos' => $totalPos,
            'filter_summary' => $filterSummary,
        ]);
    }

    public static function show(PDO $pdo, int $requestId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $stmt = $pdo->prepare(
            'SELECT rr.*,
                    c.agreement_id, c.customer_name, c.mobile_number, c.city, c.state, c.bucket,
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

        if ($ctx['role_code'] !== 'MANAGEMENT' && (int)$row['requested_by'] !== (int)$ctx['user_id']) {
            Http::error(403, 'FORBIDDEN_ROLE', 'You may only view your own release requests.');
        }

        $row['state'] = EmiAnalyticsService::inferStateFromCity($row['city'] ?? null, $row['state'] ?? null);
        $row['mobile_number'] = WorkActivityController::maskPhone($row['mobile_number'] ?? null) ?? '';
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
                AuthMiddleware::assertClientScope($ctx, (int)$c['client_id']);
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

                AuditService::log(
                    $pdo,
                    (int)$ctx['organization_id'],
                    (int)$c['client_id'],
                    (int)$ctx['user_id'],
                    (string)$ctx['role_code'],
                    'RELEASE_REQUEST_SUBMITTED',
                    'release_request',
                    $rrId,
                    ['case_id' => (int)$c['id'], 'case_status' => 'ACTIVE'],
                    ['case_id' => (int)$c['id'], 'case_status' => 'RELEASE_REQUESTED', 'reason' => $reasonText]
                );
            }

            if ($createdIds !== []) {
                $sampleAgreements = implode(', ', array_map(static fn(array $c): string => (string)$c['agreement_id'], array_slice($cases, 0, 3)));
                $moreSuffix = count($cases) > 3 ? (' +' . (count($cases) - 3) . ' more') : '';
                CasesController::notifyManagementUsersSafe(
                    $pdo,
                    (int)$ctx['organization_id'],
                    'RELEASE_REQUEST_SUBMITTED',
                    count($createdIds) . " Release Request(s) from {$ctx['full_name']}",
                    "{$sampleAgreements}{$moreSuffix} · Reason: {$reasonText}",
                    '/releases?tab=release',
                    (int)$ctx['user_id']
                );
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

    private static function approveSingleInTx(PDO $pdo, array $ctx, int $requestId, ?string $decisionReason, bool $notifyManagement = true): array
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

        CasesController::insertNotificationSafe(
            $pdo,
            (int)$ctx['organization_id'],
            (int)$rr['requested_by'],
            'RELEASE_APPROVED',
            "Release Approved: {$c['agreement_id']}",
            "Management approved release of {$c['agreement_id']}. Case moved to Ready Pool.",
            '/releases'
        );

        if ($notifyManagement) {
            CasesController::notifyManagementUsersSafe(
                $pdo,
                (int)$ctx['organization_id'],
                'READY_POOL_ENTRY',
                "{$c['agreement_id']} entered Ready-to-Assign",
                "Release approved for {$c['agreement_id']} (POS ₹{$c['principal_outstanding']}, {$c['city']} · {$c['bucket']}).",
                '/releases?tab=ready'
            );
        }

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            (int)$c['client_id'],
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'RELEASE_REQUEST_APPROVED',
            'release_request',
            $requestId,
            ['case_id' => (int)$c['id'], 'owner_id' => (int)$c['current_owner_id'], 'case_status' => 'RELEASE_REQUESTED'],
            ['case_id' => (int)$c['id'], 'owner_id' => null, 'case_status' => 'READY_TO_ASSIGN']
        );

        return [
            'id' => $requestId,
            'case_id' => (int)$c['id'],
            'agreement_id' => (string)$c['agreement_id'],
            'principal_outstanding' => (string)$c['principal_outstanding'],
            'status' => 'APPROVED',
        ];
    }

    public static function approve(PDO $pdo, int $requestId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $reason = trim((string)($body['decision_reason'] ?? ''));

        $pdo->beginTransaction();
        try {
            $res = self::approveSingleInTx($pdo, $ctx, $requestId, $reason !== '' ? $reason : null, true);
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
                $results[] = self::approveSingleInTx($pdo, $ctx, $rid, $reason, false);
            }

            if ($results !== []) {
                $totalPos = self::sumDecimalValues(array_column($results, 'principal_outstanding'));
                CasesController::notifyManagementUsersSafe(
                    $pdo,
                    (int)$ctx['organization_id'],
                    'READY_POOL_ENTRY',
                    count($results) . ' case(s) moved to Ready-to-Assign',
                    "{$ctx['full_name']} approved " . count($results) . " release(s) (POS ₹{$totalPos}) into Ready Pool.",
                    '/releases?tab=ready'
                );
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

            $cStmt = $pdo->prepare('SELECT agreement_id FROM cases WHERE id = :cid AND organization_id = :org_id LIMIT 1');
            $cStmt->execute([':cid' => $rr['case_id'], ':org_id' => $ctx['organization_id']]);
            $cRow = $cStmt->fetch();
            $agr = (string)($cRow['agreement_id'] ?? "Request #{$requestId}");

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

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$rr['client_id'],
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'RELEASE_REQUEST_REJECTED',
                'release_request',
                $requestId,
                ['status' => $rr['status'], 'case_status' => 'RELEASE_REQUESTED'],
                ['status' => 'REJECTED', 'case_status' => 'ACTIVE', 'reason' => $reason]
            );

            CasesController::insertNotificationSafe(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$rr['requested_by'],
                'RELEASE_REJECTED',
                "Release Rejected: {$agr}",
                "Management rejected release request: {$reason}",
                '/releases'
            );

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

            $cStmt = $pdo->prepare('SELECT agreement_id FROM cases WHERE id = :cid AND organization_id = :org_id LIMIT 1');
            $cStmt->execute([':cid' => $rr['case_id'], ':org_id' => $ctx['organization_id']]);
            $cRow = $cStmt->fetch();
            $agr = (string)($cRow['agreement_id'] ?? "Request #{$requestId}");

            $pdo->prepare(
                "UPDATE release_requests SET status = 'NEEDS_CLARIFICATION', clarification_message = :msg WHERE id = :id"
            )->execute([':msg' => $message, ':id' => $requestId]);

            $pdo->prepare(
                "INSERT INTO release_request_events (release_request_id, organization_id, actor_id, event_type, message)
                 VALUES (:rid, :org_id, :actor, 'CLARIFICATION_REQUESTED', :msg)"
            )->execute([':rid' => $requestId, ':org_id' => $ctx['organization_id'], ':actor' => $ctx['user_id'], ':msg' => $message]);

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$rr['client_id'],
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'RELEASE_CLARIFICATION_REQUESTED',
                'release_request',
                $requestId,
                ['status' => $rr['status']],
                ['status' => 'NEEDS_CLARIFICATION', 'clarification_message' => $message]
            );

            CasesController::insertNotificationSafe(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$rr['requested_by'],
                'RELEASE_CLARIFICATION',
                "Clarification Requested: {$agr}",
                $message,
                '/releases'
            );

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

            $cStmt = $pdo->prepare('SELECT agreement_id FROM cases WHERE id = :cid AND organization_id = :org_id LIMIT 1');
            $cStmt->execute([':cid' => $rr['case_id'], ':org_id' => $ctx['organization_id']]);
            $cRow = $cStmt->fetch();
            $agr = (string)($cRow['agreement_id'] ?? "Request #{$requestId}");

            $pdo->prepare(
                "UPDATE release_requests SET status = 'PENDING', clarification_reply = :reply WHERE id = :id"
            )->execute([':reply' => $reply, ':id' => $requestId]);

            $pdo->prepare(
                "INSERT INTO release_request_events (release_request_id, organization_id, actor_id, event_type, message)
                 VALUES (:rid, :org_id, :actor, 'CLARIFICATION_REPLIED', :msg)"
            )->execute([':rid' => $requestId, ':org_id' => $ctx['organization_id'], ':actor' => $ctx['user_id'], ':msg' => $reply]);

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$rr['client_id'],
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'RELEASE_CLARIFICATION_REPLIED',
                'release_request',
                $requestId,
                ['status' => 'NEEDS_CLARIFICATION'],
                ['status' => 'PENDING', 'clarification_reply' => $reply]
            );

            CasesController::notifyManagementUsersSafe(
                $pdo,
                (int)$ctx['organization_id'],
                'RELEASE_CLARIFICATION_REPLIED',
                "Clarification Reply: {$agr}",
                "{$ctx['full_name']} replied: {$reply}",
                '/releases?tab=release',
                (int)$ctx['user_id']
            );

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

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$rr['client_id'],
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'RELEASE_REQUEST_WITHDRAWN',
                'release_request',
                $requestId,
                ['status' => $rr['status'], 'case_status' => 'RELEASE_REQUESTED'],
                ['status' => 'WITHDRAWN', 'case_status' => 'ACTIVE']
            );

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

        $clientIds = array_values(array_filter(
            array_map('intval', self::parseMultiParam($_GET, 'client_ids', 'client_id')),
            static fn(int $v): bool => $v > 0
        ));
        if ($clientIds !== []) {
            $ph = [];
            foreach ($clientIds as $idx => $cid) {
                AuthMiddleware::assertClientScope($ctx, $cid);
                $k = ":cid_{$idx}";
                $ph[] = $k;
                $params[$k] = $cid;
            }
            $where[] = 'c.client_id IN (' . implode(',', $ph) . ')';
        }

        $cities = self::parseMultiParam($_GET, 'cities', 'city');
        if ($cities !== []) {
            $ph = [];
            foreach ($cities as $idx => $ct) {
                $k = ":ct_{$idx}";
                $ph[] = $k;
                $params[$k] = $ct;
            }
            $where[] = 'c.city IN (' . implode(',', $ph) . ')';
        }

        $states = array_map('strtolower', self::parseMultiParam($_GET, 'states', 'state'));
        if ($states !== []) {
            $ph = [];
            foreach ($states as $idx => $st) {
                $k = ":st_{$idx}";
                $ph[] = $k;
                $params[$k] = $st;
            }
            $where[] = 'LOWER(c.state) IN (' . implode(',', $ph) . ')';
        }

        $buckets = self::parseMultiParam($_GET, 'buckets', 'bucket');
        if ($buckets !== []) {
            $ph = [];
            foreach ($buckets as $idx => $bk) {
                $k = ":bk_{$idx}";
                $ph[] = $k;
                $params[$k] = $bk;
            }
            $where[] = 'c.bucket IN (' . implode(',', $ph) . ')';
        }

        if (isset($_GET['pos_min']) && $_GET['pos_min'] !== '' && is_numeric($_GET['pos_min'])) {
            $where[] = 'c.principal_outstanding >= :pos_min';
            $params[':pos_min'] = $_GET['pos_min'];
        }
        if (isset($_GET['pos_max']) && $_GET['pos_max'] !== '' && is_numeric($_GET['pos_max'])) {
            $where[] = 'c.principal_outstanding <= :pos_max';
            $params[':pos_max'] = $_GET['pos_max'];
        }

        $prevOwners = array_values(array_filter(
            array_map('intval', self::parseMultiParam($_GET, 'previous_owner_ids', 'executive_ids', 'previous_owner_id')),
            static fn(int $v): bool => $v > 0
        ));
        if ($prevOwners !== []) {
            $ph = [];
            foreach ($prevOwners as $idx => $po) {
                $k = ":po_{$idx}";
                $ph[] = $k;
                $params[$k] = $po;
            }
            $where[] = 'last_oh.owner_id IN (' . implode(',', $ph) . ')';
        }

        $relReasons = self::parseMultiParam($_GET, 'reasons', 'release_reason');
        if ($relReasons !== []) {
            $ph = [];
            foreach ($relReasons as $idx => $rr) {
                $k = ":rr_{$idx}";
                $ph[] = $k;
                $params[$k] = $rr;
            }
            $where[] = 'last_rr.reason_text IN (' . implode(',', $ph) . ')';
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
                       c.customer_name, c.city, c.state, c.bucket, c.principal_outstanding, c.emi_amount,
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
        $rows = $stmt->fetchAll();

        foreach ($rows as &$row) {
            $row['state'] = EmiAnalyticsService::inferStateFromCity($row['city'] ?? null, $row['state'] ?? null);
        }
        unset($row);

        Http::success($rows, [
            'page' => $page,
            'per_page' => $perPage,
            'total' => (int)($totRow['cnt'] ?? 0),
            'total_pos' => (string)($totRow['total_pos'] ?? '0.00'),
        ]);
    }
}
