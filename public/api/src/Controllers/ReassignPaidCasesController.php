<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use DateTimeImmutable;
use DateTimeZone;
use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Support\Http;
use PDO;

final class ReassignPaidCasesController
{
    private static function formatIstParts(string $utcIsoOrMysql): array
    {
        try {
            $dt = new DateTimeImmutable($utcIsoOrMysql, new DateTimeZone('UTC'));
        } catch (\Throwable) {
            $dt = new DateTimeImmutable('now', new DateTimeZone('UTC'));
        }
        $ist = $dt->setTimezone(new DateTimeZone('Asia/Kolkata'));
        return [
            'date_ist' => $ist->format('Y-m-d'),
            'time_ist' => $ist->format('H:i:s') . ' IST',
        ];
    }

    private static function isEligibleCaseRow(array $c): bool
    {
        if (in_array((string)$c['case_status'], ['RESTRICTED', 'RELEASE_REQUESTED'], true)) {
            return false;
        }
        return $c['case_status'] === 'ALREADY_PAID' || $c['settlement_status'] === 'CONFIRMED_SETTLED';
    }

    private static function computeCaseBreakdown(PDO $pdo, int $orgId, int $caseId): array
    {
        $pStmt = $pdo->prepare(
            "SELECT
               COALESCE(SUM(CASE WHEN payment_type = 'DAC' AND decision_status = 'PAID' THEN amount ELSE 0.00 END), 0.00) AS dac_paid,
               COALESCE(SUM(CASE WHEN payment_type = 'ECS' AND decision_status = 'PAID' THEN amount ELSE 0.00 END), 0.00) AS ecs_paid,
               COALESCE(SUM(CASE WHEN payment_type = 'SPECIAL' AND decision_status = 'PAID' THEN amount ELSE 0.00 END), 0.00) AS special_paid
             FROM payment_transactions
             WHERE organization_id = :org_id AND case_id = :cid"
        );
        $pStmt->execute([':org_id' => $orgId, ':cid' => $caseId]);
        $p = $pStmt->fetch() ?: ['dac_paid' => '0.00', 'ecs_paid' => '0.00', 'special_paid' => '0.00'];
        $totalPaidAll = number_format((float)$p['dac_paid'] + (float)$p['ecs_paid'] + (float)$p['special_paid'], 2, '.', '');

        $sStmt = $pdo->prepare(
            'SELECT confirmed_paid_total, settlement_amount, confirmed_at
             FROM case_settlements
             WHERE organization_id = :org_id AND case_id = :cid AND is_active = 1
             LIMIT 1'
        );
        $sStmt->execute([':org_id' => $orgId, ':cid' => $caseId]);
        $settle = $sStmt->fetch() ?: null;

        $openStmt = $pdo->prepare(
            'SELECT id, owner_id FROM case_ownership_history
             WHERE organization_id = :org_id AND case_id = :cid AND released_at IS NULL
             ORDER BY assigned_at DESC, id DESC LIMIT 1'
        );
        $openStmt->execute([':org_id' => $orgId, ':cid' => $caseId]);
        $openOh = $openStmt->fetch() ?: null;

        $prevOh = $openOh;
        if (!$prevOh) {
            $lastOhStmt = $pdo->prepare(
                'SELECT id, owner_id FROM case_ownership_history
                 WHERE organization_id = :org_id AND case_id = :cid
                 ORDER BY assigned_at DESC, id DESC LIMIT 1'
            );
            $lastOhStmt->execute([':org_id' => $orgId, ':cid' => $caseId]);
            $prevOh = $lastOhStmt->fetch() ?: null;
        }

        $lastPaidOwnerStmt = $pdo->prepare(
            "SELECT attributed_owner_id FROM payment_transactions
             WHERE organization_id = :org_id AND case_id = :cid AND decision_status = 'PAID' AND attributed_owner_id IS NOT NULL
             ORDER BY COALESCE(payment_ts, created_at) DESC, id DESC LIMIT 1"
        );
        $lastPaidOwnerStmt->execute([':org_id' => $orgId, ':cid' => $caseId]);
        $lastPaidOwnerId = $lastPaidOwnerStmt->fetchColumn();

        return [
            'dac_paid' => (string)$p['dac_paid'],
            'ecs_paid' => (string)$p['ecs_paid'],
            'special_paid' => (string)$p['special_paid'],
            'total_paid_all_types' => $totalPaidAll,
            'settlement' => $settle,
            'open_oh' => $openOh,
            'previous_oh' => $prevOh,
            'last_paid_owner_id' => $lastPaidOwnerId ? (int)$lastPaidOwnerId : null,
        ];
    }

    private static function validateReassignInput(PDO $pdo, array $ctx, array $body, bool $forUpdate = false): array
    {
        $orgId = (int)$ctx['organization_id'];
        $rawIds = $body['case_ids'] ?? null;
        if (!is_array($rawIds) || $rawIds === []) {
            Http::error(422, 'VALIDATION_ERROR', 'Select at least one previously Paid case to reassign.');
        }

        $caseIds = array_values(array_unique(array_filter(
            array_map('intval', $rawIds),
            static fn(int $id): bool => $id > 0
        )));
        $targetExecId = (int)($body['target_executive_id'] ?? 0);
        $reason = trim((string)($body['reason'] ?? ''));

        if ($caseIds === [] || $targetExecId <= 0 || strlen($reason) < 5) {
            Http::error(
                422,
                'VALIDATION_ERROR',
                'Target executive, valid Paid cases, and a reason (minimum 5 characters) are mandatory.'
            );
        }

        $uStmt = $pdo->prepare(
            "SELECT u.id, u.full_name, u.employee_code, u.city
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             WHERE u.id = :uid AND u.organization_id = :org_id AND r.code = 'EMPLOYEE' AND u.status = 'ACTIVE'
             LIMIT 1"
        );
        $uStmt->execute([':uid' => $targetExecId, ':org_id' => $orgId]);
        $targetExec = $uStmt->fetch();
        if (!$targetExec) {
            Http::error(422, 'INVALID_EXECUTIVE', 'Target executive must be an active Employee.');
        }

        $permStmt = $pdo->prepare(
            'SELECT client_id FROM user_client_permissions
             WHERE organization_id = :org_id AND user_id = :uid AND can_view = 1'
        );
        $permStmt->execute([':org_id' => $orgId, ':uid' => $targetExecId]);
        $execClientIds = array_map('intval', $permStmt->fetchAll(PDO::FETCH_COLUMN));

        $lockSql = $forUpdate ? ' FOR UPDATE' : '';
        $cStmt = $pdo->prepare(
            "SELECT c.*, cl.name AS client_name, cl.code AS client_code
             FROM cases c
             INNER JOIN clients cl ON cl.id = c.client_id
             WHERE c.id = :cid AND c.organization_id = :org_id
             LIMIT 1{$lockSql}"
        );

        $selectedCases = [];
        foreach ($caseIds as $cid) {
            $cStmt->execute([':cid' => $cid, ':org_id' => $orgId]);
            $c = $cStmt->fetch();
            if (!$c) {
                if ($forUpdate && $pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                Http::error(404, 'CASE_NOT_FOUND', "Case #{$cid} was not found.");
            }
            AuthMiddleware::assertClientScope($ctx, (int)$c['client_id']);
            if (!self::isEligibleCaseRow($c)) {
                if ($forUpdate && $pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                Http::error(409, 'INVALID_CASE_STATE', "Agreement {$c['agreement_id']} is not an eligible previously Paid case.");
            }
            if (!in_array((int)$c['client_id'], $execClientIds, true)) {
                if ($forUpdate && $pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                Http::error(403, 'FORBIDDEN_CLIENT_SCOPE', "{$targetExec['full_name']} is not authorized for client #{$c['client_id']}.");
            }
            $selectedCases[] = $c;
        }

        return [
            'case_ids' => $caseIds,
            'target_exec' => $targetExec,
            'reason' => $reason,
            'cases' => $selectedCases,
        ];
    }

    public static function eligible(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);
        [$page, $perPage, $offset] = Http::pagination();
        $orgId = (int)$ctx['organization_id'];

        $where = [
            'c.organization_id = :org_id',
            "c.case_status NOT IN ('RESTRICTED', 'RELEASE_REQUESTED')",
            "(c.case_status = 'ALREADY_PAID' OR c.settlement_status = 'CONFIRMED_SETTLED')",
        ];
        $params = [':org_id' => $orgId];

        if (($cid = (int)($_GET['client_id'] ?? 0)) > 0) {
            AuthMiddleware::assertClientScope($ctx, $cid);
            $where[] = 'c.client_id = :cid';
            $params[':cid'] = $cid;
        }
        if (($oid = (int)($_GET['owner_id'] ?? 0)) > 0) {
            $where[] = 'c.current_owner_id = :oid';
            $params[':oid'] = $oid;
        }
        if (($city = trim((string)($_GET['city'] ?? ''))) !== '') {
            $where[] = 'c.city = :city';
            $params[':city'] = $city;
        }
        if (($bucket = trim((string)($_GET['bucket'] ?? ''))) !== '') {
            $where[] = 'c.bucket = :bucket';
            $params[':bucket'] = $bucket;
        }
        if (($q = trim((string)($_GET['q'] ?? ''))) !== '') {
            $where[] = "(c.agreement_id LIKE :q1 OR c.customer_name LIKE :q2 OR RIGHT(COALESCE(c.mobile_number, ''), 4) LIKE :q3 OR c.city LIKE :q4)";
            $like = '%' . $q . '%';
            $params[':q1'] = $like;
            $params[':q2'] = $like;
            $params[':q3'] = $like;
            $params[':q4'] = $like;
        }

        $whereSql = implode(' AND ', $where);
        $cntStmt = $pdo->prepare(
            "SELECT COUNT(*) AS cnt, COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos
             FROM cases c WHERE {$whereSql}"
        );
        $cntStmt->execute($params);
        $agg = $cntStmt->fetch();

        $stmt = $pdo->prepare(
            "SELECT c.*, cl.name AS client_name, cl.code AS client_code,
                    u.full_name AS current_owner_name, u.employee_code AS current_owner_code
             FROM cases c
             INNER JOIN clients cl ON cl.id = c.client_id
             LEFT JOIN users u ON u.id = c.current_owner_id
             WHERE {$whereSql}
             ORDER BY c.updated_at DESC, c.id DESC
             LIMIT :lim OFFSET :off"
        );
        foreach ($params as $k => $v) {
            $stmt->bindValue($k, $v);
        }
        $stmt->bindValue(':lim', $perPage, PDO::PARAM_INT);
        $stmt->bindValue(':off', $offset, PDO::PARAM_INT);
        $stmt->execute();

        $userLookup = $pdo->prepare('SELECT id, full_name, employee_code FROM users WHERE id = :id LIMIT 1');
        $reasCountStmt = $pdo->prepare(
            'SELECT COUNT(*) AS cnt, MAX(reassigned_at) AS last_at
             FROM paid_case_reassignments WHERE organization_id = :org_id AND case_id = :cid'
        );

        $rows = [];
        foreach ($stmt->fetchAll() as $c) {
            $breakdown = self::computeCaseBreakdown($pdo, $orgId, (int)$c['id']);
            $prevId = $c['current_owner_id'] !== null
                ? (int)$c['current_owner_id']
                : ($breakdown['previous_oh'] ? (int)$breakdown['previous_oh']['owner_id'] : $breakdown['last_paid_owner_id']);

            $prevName = $c['current_owner_name'];
            $prevCode = $c['current_owner_code'];
            if ($c['current_owner_id'] === null && $prevId !== null) {
                $userLookup->execute([':id' => $prevId]);
                $pu = $userLookup->fetch();
                $prevName = $pu['full_name'] ?? null;
                $prevCode = $pu['employee_code'] ?? null;
            }

            $reasCountStmt->execute([':org_id' => $orgId, ':cid' => (int)$c['id']]);
            $rc = $reasCountStmt->fetch();

            $rows[] = [
                'case_id' => (int)$c['id'],
                'agreement_id' => (string)$c['agreement_id'],
                'client_id' => (int)$c['client_id'],
                'client_name' => (string)$c['client_name'],
                'client_code' => (string)$c['client_code'],
                'customer_name' => (string)$c['customer_name'],
                'mobile_number' => WorkActivityController::maskPhone((string)$c['mobile_number']) ?? '',
                'city' => (string)$c['city'],
                'bucket' => (string)$c['bucket'],
                'principal_outstanding' => (string)$c['principal_outstanding'],
                'approximate_foreclosure_amount' => (string)$c['approximate_foreclosure_amount'],
                'case_status' => (string)$c['case_status'],
                'settlement_status' => (string)$c['settlement_status'],
                'is_locked' => (bool)$c['is_locked'],
                'current_owner_id' => $c['current_owner_id'] !== null ? (int)$c['current_owner_id'] : null,
                'current_owner_name' => $c['current_owner_name'],
                'current_owner_code' => $c['current_owner_code'],
                'previous_executive_id' => $prevId,
                'previous_executive_name' => $prevName,
                'previous_executive_code' => $prevCode,
                'confirmed_paid_total' => $breakdown['settlement']['confirmed_paid_total'] ?? $breakdown['total_paid_all_types'],
                'settlement_amount' => $breakdown['settlement']['settlement_amount'] ?? $breakdown['total_paid_all_types'],
                'settled_at' => $breakdown['settlement']['confirmed_at'] ?? null,
                'paid_dac' => $breakdown['dac_paid'],
                'paid_ecs' => $breakdown['ecs_paid'],
                'paid_special' => $breakdown['special_paid'],
                'reassignment_count' => (int)($rc['cnt'] ?? 0),
                'last_reassigned_at' => $rc['last_at'] ?? null,
            ];
        }

        Http::success($rows, [
            'page' => $page,
            'per_page' => $perPage,
            'total' => (int)($agg['cnt'] ?? 0),
            'total_pos' => (string)($agg['total_pos'] ?? '0.00'),
        ]);
    }

    private static function fetchHistoryRows(PDO $pdo, array $ctx, array $query): array
    {
        $orgId = (int)$ctx['organization_id'];
        $where = ['r.organization_id = :org_id'];
        $params = [':org_id' => $orgId];

        if (($cid = (int)($query['client_id'] ?? 0)) > 0) {
            AuthMiddleware::assertClientScope($ctx, $cid);
            $where[] = 'r.client_id = :cid';
            $params[':cid'] = $cid;
        }
        if (($pid = (int)($query['previous_executive_id'] ?? 0)) > 0) {
            $where[] = 'r.previous_executive_id = :pid';
            $params[':pid'] = $pid;
        }
        if (($nid = (int)($query['new_executive_id'] ?? 0)) > 0) {
            $where[] = 'r.new_executive_id = :nid';
            $params[':nid'] = $nid;
        }
        if (!empty($query['date_from']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$query['date_from']) === 1) {
            $where[] = "DATE(CONVERT_TZ(r.reassigned_at, '+00:00', '+05:30')) >= :df";
            $params[':df'] = (string)$query['date_from'];
        }
        if (!empty($query['date_to']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$query['date_to']) === 1) {
            $where[] = "DATE(CONVERT_TZ(r.reassigned_at, '+00:00', '+05:30')) <= :dt";
            $params[':dt'] = (string)$query['date_to'];
        }
        if (($q = trim((string)($query['q'] ?? ''))) !== '') {
            $where[] = '(r.reassignment_code LIKE :q1 OR r.agreement_id LIKE :q2 OR c.customer_name LIKE :q3 OR r.reason LIKE :q4 OR u_new.full_name LIKE :q5 OR COALESCE(u_prev.full_name, "") LIKE :q6)';
            $like = '%' . $q . '%';
            $params[':q1'] = $like;
            $params[':q2'] = $like;
            $params[':q3'] = $like;
            $params[':q4'] = $like;
            $params[':q5'] = $like;
            $params[':q6'] = $like;
        }

        $whereSql = implode(' AND ', $where);
        $stmt = $pdo->prepare(
            "SELECT
               r.*,
               c.customer_name, c.city, c.bucket, c.principal_outstanding,
               cl.name AS client_name, cl.code AS client_code,
               u_prev.full_name AS previous_executive_name, u_prev.employee_code AS previous_executive_code,
               u_new.full_name AS new_executive_name, u_new.employee_code AS new_executive_code,
               u_by.full_name AS reassigned_by_name, u_by.employee_code AS reassigned_by_code,
               COALESCE((
                 SELECT SUM(pt.amount)
                 FROM payment_transactions pt
                 WHERE pt.case_id = r.case_id
                   AND pt.organization_id = r.organization_id
                   AND pt.ownership_history_id = r.new_ownership_history_id
                   AND pt.payment_type = 'DAC'
                   AND pt.decision_status = 'PAID'
               ), 0.00) AS post_reassignment_dac,
               COALESCE((
                 SELECT COUNT(*)
                 FROM payment_transactions pt
                 WHERE pt.case_id = r.case_id
                   AND pt.organization_id = r.organization_id
                   AND pt.ownership_history_id = r.new_ownership_history_id
                   AND pt.payment_type = 'DAC'
                   AND pt.decision_status = 'PAID'
               ), 0) AS post_reassignment_tx_count
             FROM paid_case_reassignments r
             INNER JOIN cases c ON c.id = r.case_id
             INNER JOIN clients cl ON cl.id = r.client_id
             LEFT JOIN users u_prev ON u_prev.id = r.previous_executive_id
             INNER JOIN users u_new ON u_new.id = r.new_executive_id
             INNER JOIN users u_by ON u_by.id = r.reassigned_by
             WHERE {$whereSql}
             ORDER BY r.reassigned_at DESC, r.id DESC"
        );
        $stmt->execute($params);
        $rows = $stmt->fetchAll();

        foreach ($rows as &$row) {
            $ist = self::formatIstParts((string)$row['reassigned_at']);
            $row['id'] = (int)$row['id'];
            $row['organization_id'] = (int)$row['organization_id'];
            $row['client_id'] = (int)$row['client_id'];
            $row['case_id'] = (int)$row['case_id'];
            $row['previous_executive_id'] = $row['previous_executive_id'] !== null ? (int)$row['previous_executive_id'] : null;
            $row['new_executive_id'] = (int)$row['new_executive_id'];
            $row['reassigned_by'] = (int)$row['reassigned_by'];
            $row['previous_ownership_history_id'] = $row['previous_ownership_history_id'] !== null ? (int)$row['previous_ownership_history_id'] : null;
            $row['new_ownership_history_id'] = (int)$row['new_ownership_history_id'];
            $row['reassigned_date_ist'] = $ist['date_ist'];
            $row['reassigned_time_ist'] = $ist['time_ist'];
            $row['post_reassignment_tx_count'] = (int)$row['post_reassignment_tx_count'];
        }
        unset($row);

        return $rows;
    }

    public static function history(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);
        [$page, $perPage, $offset] = Http::pagination();

        $allRows = self::fetchHistoryRows($pdo, $ctx, $_GET);
        $total = count($allRows);
        $postDacTotal = number_format(array_sum(array_map(
            static fn(array $r): float => (float)($r['post_reassignment_dac'] ?? 0),
            $allRows
        )), 2, '.', '');

        Http::success(array_slice($allRows, $offset, $perPage), [
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
            'post_reassignment_dac_total' => $postDacTotal,
        ]);
    }

    public static function exportHistory(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $rows = self::fetchHistoryRows($pdo, $ctx, $_GET);
        $filename = 'paid_case_reassignment_history_' . gmdate('Y-m-d') . '.csv';

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            isset($_GET['client_id']) && (int)$_GET['client_id'] > 0 ? (int)$_GET['client_id'] : null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'REASSIGNMENT_HISTORY_EXPORTED',
            'paid_case_reassignment',
            'export',
            null,
            ['row_count' => count($rows)]
        );

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . $filename . '"');
        $out = fopen('php://output', 'wb');
        fwrite($out, "\xEF\xBB\xBF");
        fputcsv($out, [
            'Reassignment ID',
            'Agreement ID',
            'Previous Executive',
            'New Executive',
            'Reassigned By',
            'Reassignment Date',
            'Reassignment Time',
            'Reason',
            'Previous Ownership Reference',
            'New Ownership Reference',
            'Post-Reassignment DAC',
        ]);

        foreach ($rows as $r) {
            fputcsv($out, [
                $r['reassignment_code'],
                $r['agreement_id'],
                $r['previous_executive_name']
                    ? "{$r['previous_executive_name']} ({$r['previous_executive_code']})"
                    : 'No Previous Owner',
                "{$r['new_executive_name']} ({$r['new_executive_code']})",
                "{$r['reassigned_by_name']} ({$r['reassigned_by_code']})",
                $r['reassigned_date_ist'],
                $r['reassigned_time_ist'],
                $r['reason'],
                $r['previous_ownership_history_id'] ? 'OH-' . $r['previous_ownership_history_id'] : 'NONE',
                'OH-' . $r['new_ownership_history_id'],
                $r['post_reassignment_dac'] ?? '0.00',
            ]);
        }
        fclose($out);
        exit;
    }

    public static function preview(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $orgId = (int)$ctx['organization_id'];
        $body = Http::jsonBody();

        $validated = self::validateReassignInput($pdo, $ctx, $body, false);
        $targetExec = $validated['target_exec'];
        $reason = $validated['reason'];

        $userLookup = $pdo->prepare('SELECT id, full_name, employee_code FROM users WHERE id = :id LIMIT 1');
        $items = [];
        $totalPos = 0.0;
        $assignedCount = 0;
        $unassignedCount = 0;
        $confirmedCount = 0;
        $histDac = 0.0;
        $histEcs = 0.0;
        $histSpecial = 0.0;

        foreach ($validated['cases'] as $c) {
            $breakdown = self::computeCaseBreakdown($pdo, $orgId, (int)$c['id']);
            $prevId = $c['current_owner_id'] !== null
                ? (int)$c['current_owner_id']
                : ($breakdown['previous_oh'] ? (int)$breakdown['previous_oh']['owner_id'] : $breakdown['last_paid_owner_id']);

            $prevName = null;
            $prevCode = null;
            if ($prevId !== null) {
                $userLookup->execute([':id' => $prevId]);
                $pu = $userLookup->fetch();
                $prevName = $pu['full_name'] ?? null;
                $prevCode = $pu['employee_code'] ?? null;
            }

            $willClose = $breakdown['open_oh'] !== null;
            if ($willClose) {
                $assignedCount++;
            } else {
                $unassignedCount++;
            }
            if ($c['settlement_status'] === 'CONFIRMED_SETTLED') {
                $confirmedCount++;
            }

            $totalPos += (float)$c['principal_outstanding'];
            $histDac += (float)$breakdown['dac_paid'];
            $histEcs += (float)$breakdown['ecs_paid'];
            $histSpecial += (float)$breakdown['special_paid'];

            $items[] = [
                'case_id' => (int)$c['id'],
                'agreement_id' => (string)$c['agreement_id'],
                'customer_name' => (string)$c['customer_name'],
                'client_id' => (int)$c['client_id'],
                'client_name' => (string)$c['client_name'],
                'city' => (string)$c['city'],
                'bucket' => (string)$c['bucket'],
                'principal_outstanding' => (string)$c['principal_outstanding'],
                'case_status' => (string)$c['case_status'],
                'settlement_status' => (string)$c['settlement_status'],
                'previous_executive_id' => $prevId,
                'previous_executive_name' => $prevName,
                'previous_executive_code' => $prevCode,
                'previous_ownership_history_id' => $breakdown['previous_oh'] ? (int)$breakdown['previous_oh']['id'] : null,
                'will_close_open_interval' => $willClose,
                'historical_dac' => $breakdown['dac_paid'],
                'historical_ecs' => $breakdown['ecs_paid'],
                'historical_special' => $breakdown['special_paid'],
            ];
        }

        Http::success([
            'target_executive' => [
                'id' => (int)$targetExec['id'],
                'full_name' => (string)$targetExec['full_name'],
                'employee_code' => (string)$targetExec['employee_code'],
                'city' => $targetExec['city'],
            ],
            'reason' => $reason,
            'summary' => [
                'case_count' => count($items),
                'total_pos' => number_format($totalPos, 2, '.', ''),
                'already_assigned_count' => $assignedCount,
                'currently_unassigned_count' => $unassignedCount,
                'confirmed_settled_count' => $confirmedCount,
                'historical_dac_total' => number_format($histDac, 2, '.', ''),
                'historical_ecs_total' => number_format($histEcs, 2, '.', ''),
                'historical_special_total' => number_format($histSpecial, 2, '.', ''),
            ],
            'items' => $items,
            'guarantees' => [
                'Existing open ownership interval (if any) will be closed at the reassignment timestamp and a new REASSIGN_PAID_CASE ownership interval will be created.',
                'Historical payment transactions and previous executive DAC attribution remain completely unchanged.',
                'Future payments will be attributed strictly by actual payment timestamp using ownership intervals.',
                'Settlement status will remain unchanged and confirmed settled cases will not be reopened automatically.',
            ],
        ]);
    }

    public static function commit(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $orgId = (int)$ctx['organization_id'];
        $actorId = (int)$ctx['user_id'];
        $body = Http::jsonBody();

        $idemKey = Http::checkIdempotency($pdo, $orgId, $actorId, 'POST /api/v1/reassign-paid-cases/commit', $body);

        $pdo->beginTransaction();
        try {
            $validated = self::validateReassignInput($pdo, $ctx, $body, true);
            $targetExec = $validated['target_exec'];
            $reason = $validated['reason'];
            $nowUtc = gmdate('Y-m-d H:i:s.000000');
            $nowIso = gmdate('c');
            $ist = self::formatIstParts($nowIso);

            $closeOh = $pdo->prepare(
                'UPDATE case_ownership_history
                 SET released_at = :ts, released_by = :uid, release_reason = :reason
                 WHERE id = :oh_id AND released_at IS NULL'
            );
            $insertOh = $pdo->prepare(
                "INSERT INTO case_ownership_history
                 (organization_id, client_id, case_id, owner_id, assigned_by, assigned_at, assignment_type)
                 VALUES (:org_id, :cid, :case_id, :owner_id, :assigned_by, :assigned_at, 'REASSIGN_PAID_CASE')"
            );
            $updateCaseOwner = $pdo->prepare(
                'UPDATE cases
                 SET current_owner_id = :owner_id, row_version = row_version + 1, updated_at = :ts
                 WHERE id = :cid AND organization_id = :org_id'
            );
            $insertReas = $pdo->prepare(
                'INSERT INTO paid_case_reassignments
                 (reassignment_code, organization_id, client_id, case_id, agreement_id,
                  previous_executive_id, new_executive_id, reassigned_by, reassigned_at, reason,
                  previous_ownership_history_id, new_ownership_history_id,
                  settlement_status_snapshot, case_status_snapshot)
                 VALUES
                 (:code, :org_id, :cid, :case_id, :aid, :prev_exec, :new_exec, :by_uid, :ts, :reason,
                  :prev_oh, :new_oh, :ss_snap, :cs_snap)'
            );
            $updateCode = $pdo->prepare('UPDATE paid_case_reassignments SET reassignment_code = :code WHERE id = :id');

            $created = [];
            foreach ($validated['cases'] as $c) {
                $cid = (int)$c['id'];
                $breakdown = self::computeCaseBreakdown($pdo, $orgId, $cid);
                $openOh = $breakdown['open_oh'];
                $prevOhId = $openOh ? (int)$openOh['id'] : ($breakdown['previous_oh'] ? (int)$breakdown['previous_oh']['id'] : null);
                $prevOwnerId = $openOh
                    ? (int)$openOh['owner_id']
                    : ($c['current_owner_id'] !== null
                        ? (int)$c['current_owner_id']
                        : ($breakdown['previous_oh'] ? (int)$breakdown['previous_oh']['owner_id'] : $breakdown['last_paid_owner_id']));

                if ($openOh) {
                    $closeOh->execute([
                        ':ts' => $nowUtc,
                        ':uid' => $actorId,
                        ':reason' => "Reassigned Paid case: {$reason}",
                        ':oh_id' => (int)$openOh['id'],
                    ]);
                }

                $insertOh->execute([
                    ':org_id' => $orgId,
                    ':cid' => (int)$c['client_id'],
                    ':case_id' => $cid,
                    ':owner_id' => (int)$targetExec['id'],
                    ':assigned_by' => $actorId,
                    ':assigned_at' => $nowUtc,
                ]);
                $newOhId = (int)$pdo->lastInsertId();

                // Update current_owner_id ONLY; never alter settlement_status, is_locked, case_status, or old payment rows
                $updateCaseOwner->execute([
                    ':owner_id' => (int)$targetExec['id'],
                    ':ts' => $nowUtc,
                    ':cid' => $cid,
                    ':org_id' => $orgId,
                ]);

                $tempCode = 'TMP-' . bin2hex(random_bytes(6));
                $insertReas->execute([
                    ':code' => $tempCode,
                    ':org_id' => $orgId,
                    ':cid' => (int)$c['client_id'],
                    ':case_id' => $cid,
                    ':aid' => (string)$c['agreement_id'],
                    ':prev_exec' => $prevOwnerId,
                    ':new_exec' => (int)$targetExec['id'],
                    ':by_uid' => $actorId,
                    ':ts' => $nowUtc,
                    ':reason' => $reason,
                    ':prev_oh' => $prevOhId,
                    ':new_oh' => $newOhId,
                    ':ss_snap' => (string)$c['settlement_status'],
                    ':cs_snap' => (string)$c['case_status'],
                ]);
                $reasId = (int)$pdo->lastInsertId();
                $reasCode = sprintf('REAS-%d-%04d', $orgId, $reasId);
                $updateCode->execute([':code' => $reasCode, ':id' => $reasId]);

                AuditService::log(
                    $pdo,
                    $orgId,
                    (int)$c['client_id'],
                    $actorId,
                    'MANAGEMENT',
                    'PAID_CASE_REASSIGNED',
                    'paid_case_reassignment',
                    (string)$reasId,
                    [
                        'current_owner_id' => $c['current_owner_id'] !== null ? (int)$c['current_owner_id'] : null,
                        'previous_executive_id' => $prevOwnerId,
                        'previous_ownership_history_id' => $prevOhId,
                        'settlement_status' => $c['settlement_status'],
                        'case_status' => $c['case_status'],
                    ],
                    [
                        'reassignment_code' => $reasCode,
                        'current_owner_id' => (int)$targetExec['id'],
                        'new_executive_id' => (int)$targetExec['id'],
                        'new_ownership_history_id' => $newOhId,
                        'settlement_status' => $c['settlement_status'],
                        'case_status' => $c['case_status'],
                        'reason' => $reason,
                    ]
                );

                $created[] = [
                    'id' => $reasId,
                    'reassignment_code' => $reasCode,
                    'case_id' => $cid,
                    'agreement_id' => (string)$c['agreement_id'],
                    'previous_executive_id' => $prevOwnerId,
                    'new_executive_id' => (int)$targetExec['id'],
                    'new_executive_name' => (string)$targetExec['full_name'],
                    'previous_ownership_history_id' => $prevOhId,
                    'new_ownership_history_id' => $newOhId,
                    'reassigned_date_ist' => $ist['date_ist'],
                    'reassigned_time_ist' => $ist['time_ist'],
                ];
            }

            $cnt = count($created);
            $pdo->prepare(
                "INSERT INTO notifications
                 (organization_id, user_id, type, title, message, entity_type, entity_id, route, is_read)
                 VALUES (:org_id, :uid, 'PAID_CASE_REASSIGNED', :title, :msg, 'paid_case_reassignment', :eid, '/my-cases', 0)"
            )->execute([
                ':org_id' => $orgId,
                ':uid' => (int)$targetExec['id'],
                ':title' => $cnt . ' Paid Case' . ($cnt === 1 ? '' : 's') . ' Reassigned',
                ':msg' => "Management assigned {$cnt} previously Paid case(s) to you for additional collection. Historical payments remain with original owners.",
                ':eid' => (string)($created[0]['id'] ?? ''),
            ]);

            $payload = [
                'reassigned_count' => $cnt,
                'target_executive_id' => (int)$targetExec['id'],
                'target_executive_name' => (string)$targetExec['full_name'],
                'reassignments' => $created,
            ];
            if ($idemKey !== null) {
                Http::storeIdempotency($pdo, $orgId, $actorId, 'POST /api/v1/reassign-paid-cases/commit', $idemKey, $body, 201, ['ok' => true, 'data' => $payload]);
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

    public static function reopenSettled(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $orgId = (int)$ctx['organization_id'];
        $actorId = (int)$ctx['user_id'];
        $body = Http::jsonBody();

        $reason = trim((string)($body['reason'] ?? ''));
        if (strlen($reason) < 5) {
            Http::error(422, 'VALIDATION_ERROR', 'A reopening reason (minimum 5 characters) is mandatory to reopen a confirmed settled case.');
        }

        $idemKey = Http::checkIdempotency($pdo, $orgId, $actorId, "POST /api/v1/cases/{$caseId}/reopen-settled", $body);

        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id LIMIT 1 FOR UPDATE');
            $cStmt->execute([':id' => $caseId, ':org_id' => $orgId]);
            $case = $cStmt->fetch();
            if (!$case) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'Case not found.');
            }
            AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);

            if ($case['case_status'] !== 'ALREADY_PAID' && $case['settlement_status'] !== 'CONFIRMED_SETTLED') {
                $pdo->rollBack();
                Http::error(409, 'INVALID_CASE_STATE', 'Only ALREADY_PAID or CONFIRMED_SETTLED cases can be explicitly reopened.');
            }

            $prevCaseStatus = (string)$case['case_status'];
            $prevSettlementStatus = (string)$case['settlement_status'];

            $ohCheck = $pdo->prepare('SELECT 1 FROM case_ownership_history WHERE case_id = :cid LIMIT 1');
            $ohCheck->execute([':cid' => $caseId]);
            $hadPriorOwnership = (bool)$ohCheck->fetchColumn();

            $pdo->prepare('UPDATE case_settlements SET is_active = 0 WHERE case_id = :cid AND is_active = 1')
                ->execute([':cid' => $caseId]);

            $nextCaseStatus = $case['current_owner_id'] !== null
                ? 'ACTIVE'
                : ($hadPriorOwnership ? 'READY_TO_ASSIGN' : 'UNASSIGNED');

            $sumStmt = $pdo->prepare("SELECT COALESCE(SUM(amount), 0.00) FROM payment_transactions WHERE case_id = :cid AND decision_status = 'PAID'");
            $sumStmt->execute([':cid' => $caseId]);
            $paidTotal = (float)$sumStmt->fetchColumn();
            $fc = (float)$case['approximate_foreclosure_amount'];
            $nextSettlementStatus = 'UNSETTLED';
            if ($paidTotal > 0.0) {
                $nextSettlementStatus = ($fc > 0.0 && $paidTotal >= $fc) ? 'PENDING_CONFIRMATION' : 'PARTIAL_PAID';
            }

            $nowUtc = gmdate('Y-m-d H:i:s.000000');
            $pdo->prepare(
                'UPDATE cases
                 SET case_status = :cs, settlement_status = :ss, is_locked = 0, row_version = row_version + 1, updated_at = :ts
                 WHERE id = :cid AND organization_id = :org_id'
            )->execute([
                ':cs' => $nextCaseStatus,
                ':ss' => $nextSettlementStatus,
                ':ts' => $nowUtc,
                ':cid' => $caseId,
                ':org_id' => $orgId,
            ]);

            $pdo->prepare(
                "INSERT INTO case_status_history
                 (organization_id, client_id, case_id, from_case_status, to_case_status, from_settlement_status, to_settlement_status, changed_by, reason, source_event)
                 VALUES (:org_id, :cid, :case_id, :fcs, :tcs, :fss, :tss, :uid, :reason, 'SETTLED_CASE_REOPENED')"
            )->execute([
                ':org_id' => $orgId,
                ':cid' => (int)$case['client_id'],
                ':case_id' => $caseId,
                ':fcs' => $prevCaseStatus,
                ':tcs' => $nextCaseStatus,
                ':fss' => $prevSettlementStatus,
                ':tss' => $nextSettlementStatus,
                ':uid' => $actorId,
                ':reason' => "Management reopened settled case: {$reason}",
            ]);

            AuditService::log(
                $pdo,
                $orgId,
                (int)$case['client_id'],
                $actorId,
                'MANAGEMENT',
                'SETTLED_CASE_REOPENED',
                'case',
                (string)$caseId,
                [
                    'case_status' => $prevCaseStatus,
                    'settlement_status' => $prevSettlementStatus,
                    'is_locked' => true,
                ],
                [
                    'case_status' => $nextCaseStatus,
                    'settlement_status' => $nextSettlementStatus,
                    'is_locked' => false,
                    'reason' => $reason,
                ]
            );

            $payload = [
                'case_id' => $caseId,
                'agreement_id' => (string)$case['agreement_id'],
                'case_status' => $nextCaseStatus,
                'settlement_status' => $nextSettlementStatus,
                'is_locked' => false,
                'reopened_at' => gmdate('c'),
            ];
            if ($idemKey !== null) {
                Http::storeIdempotency($pdo, $orgId, $actorId, "POST /api/v1/cases/{$caseId}/reopen-settled", $idemKey, $body, 200, ['ok' => true, 'data' => $payload]);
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
