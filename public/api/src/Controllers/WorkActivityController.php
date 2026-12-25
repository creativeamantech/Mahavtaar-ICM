<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Support\Http;
use PDO;

final class WorkActivityController
{
    public static function maskPhone(?string $raw): ?string
    {
        if ($raw === null || trim($raw) === '') return null;
        $digits = trim($raw);
        if (strlen($digits) <= 4) return 'XXXX';
        return str_repeat('X', max(4, strlen($digits) - 4)) . substr($digits, -4);
    }

    public static function revealPhone(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();
        $slot = strtoupper(trim((string)($body['slot'] ?? 'MAIN')));
        if (!in_array($slot, ['MAIN', 'REF1', 'REF2', 'ALT'], true)) {
            $slot = 'MAIN';
        }

        $stmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $stmt->execute([':id' => $caseId, ':org_id' => $ctx['organization_id']]);
        $case = $stmt->fetch();
        if (!$case) {
            Http::error(404, 'CASE_NOT_FOUND', 'Case record not found.');
        }

        AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);
        if ($ctx['role_code'] !== 'MANAGEMENT' && (int)$case['current_owner_id'] !== (int)$ctx['user_id']) {
            Http::error(403, 'FORBIDDEN_CASE_ACCESS', 'You can only reveal numbers for cases assigned to you.');
        }

        $phoneNumber = match ($slot) {
            'REF1' => $case['ref1_mobile'] ?? null,
            'REF2' => $case['ref2_mobile'] ?? null,
            'ALT' => $case['alternate_mobile'] ?? null,
            default => $case['mobile_number'] ?? null,
        };
        if ($phoneNumber === null || trim((string)$phoneNumber) === '') {
            Http::error(422, 'NO_NUMBER_ON_SLOT', "No mobile number stored for slot {$slot}.");
        }

        $masked = self::maskPhone((string)$phoneNumber) ?? 'XXXX';

        $pdo->prepare(
            "INSERT INTO case_call_sessions (organization_id, client_id, case_id, user_id, phone_slot, masked_number, status)
             VALUES (:org_id, :cid, :case_id, :uid, :slot, :masked, 'OPEN')"
        )->execute([
            ':org_id' => $ctx['organization_id'],
            ':cid' => $case['client_id'],
            ':case_id' => $caseId,
            ':uid' => $ctx['user_id'],
            ':slot' => $slot,
            ':masked' => $masked,
        ]);
        $sessionId = (int)$pdo->lastInsertId();

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            (int)$case['client_id'],
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'PHONE_NUMBER_REVEALED_CALL_STARTED',
            'case',
            (string)$caseId,
            null,
            ['session_id' => $sessionId, 'slot' => $slot, 'masked_number' => $masked]
        );

        Http::success([
            'session_id' => $sessionId,
            'case_id' => $caseId,
            'slot' => $slot,
            'phone_number' => (string)$phoneNumber,
            'masked_number' => $masked,
            'started_at' => gmdate('Y-m-d\TH:i:s.000\Z'),
        ], null, 201);
    }

    public static function getWorkMode(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $orgId = (int)$ctx['organization_id'];
        $uid = (int)$ctx['user_id'];

        $curStmt = $pdo->prepare(
            'SELECT * FROM user_work_sessions WHERE organization_id = :org_id AND user_id = :uid AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1'
        );
        $curStmt->execute([':org_id' => $orgId, ':uid' => $uid]);
        $current = $curStmt->fetch() ?: null;

        if (!$current) {
            $pdo->prepare(
                "INSERT INTO user_work_sessions (organization_id, user_id, state, reason) VALUES (:org_id, :uid, 'WORKING', 'Shift Started')"
            )->execute([':org_id' => $orgId, ':uid' => $uid]);
            $curStmt->execute([':org_id' => $orgId, ':uid' => $uid]);
            $current = $curStmt->fetch() ?: null;
        }

        $todaySql = "DATE(CONVERT_TZ(started_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))";
        $sStmt = $pdo->prepare("SELECT * FROM user_work_sessions WHERE organization_id = :org_id AND user_id = :uid AND {$todaySql}");
        $sStmt->execute([':org_id' => $orgId, ':uid' => $uid]);

        $workingSec = 0;
        $breakSec = 0;
        $idleSec = 0;
        $now = time();
        foreach ($sStmt->fetchAll() as $row) {
            $dur = $row['duration_seconds'] !== null
                ? (int)$row['duration_seconds']
                : max(0, $now - (int)strtotime((string)$row['started_at']));
            if ($row['state'] === 'WORKING') $workingSec += $dur;
            elseif ($row['state'] === 'ON_BREAK') $breakSec += $dur;
            elseif ($row['state'] === 'IDLE') $idleSec += $dur;
        }

        $cStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM case_call_sessions
             WHERE organization_id = :org_id AND user_id = :uid
               AND DATE(CONVERT_TZ(started_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))"
        );
        $cStmt->execute([':org_id' => $orgId, ':uid' => $uid]);
        $callsToday = (int)$cStmt->fetchColumn();

        $fbStmt = $pdo->prepare(
            "SELECT COUNT(*) AS cnt,
                    AVG(NULLIF(call_duration_seconds, 0)) AS avg_call,
                    AVG(NULLIF(feedback_gap_seconds, 0)) AS avg_gap
             FROM case_feedback
             WHERE organization_id = :org_id AND user_id = :uid
               AND DATE(CONVERT_TZ(created_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))"
        );
        $fbStmt->execute([':org_id' => $orgId, ':uid' => $uid]);
        $fbAgg = $fbStmt->fetch() ?: [];

        Http::success([
            'state' => $current['state'] ?? 'WORKING',
            'current_session' => $current,
            'today' => [
                'working_seconds' => $workingSec,
                'break_seconds' => $breakSec,
                'idle_seconds' => $idleSec,
                'calls_revealed_today' => $callsToday,
                'feedback_submitted_today' => (int)($fbAgg['cnt'] ?? 0),
                'avg_call_duration_seconds' => $fbAgg['avg_call'] !== null ? (int)round((float)$fbAgg['avg_call']) : null,
                'avg_feedback_gap_seconds' => $fbAgg['avg_gap'] !== null ? (int)round((float)$fbAgg['avg_gap']) : null,
            ],
        ]);
    }

    public static function setWorkMode(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();
        $orgId = (int)$ctx['organization_id'];
        $uid = (int)$ctx['user_id'];
        $state = strtoupper(trim((string)($body['state'] ?? 'WORKING')));
        if (!in_array($state, ['WORKING', 'ON_BREAK', 'IDLE'], true)) {
            Http::error(422, 'VALIDATION_ERROR', 'State must be WORKING, ON_BREAK, or IDLE.');
        }
        $reason = trim((string)($body['reason'] ?? ''));
        $heartbeat = !empty($body['heartbeat']);

        $curStmt = $pdo->prepare(
            'SELECT * FROM user_work_sessions WHERE organization_id = :org_id AND user_id = :uid AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1'
        );
        $curStmt->execute([':org_id' => $orgId, ':uid' => $uid]);
        $current = $curStmt->fetch();

        if ($heartbeat && $current && $current['state'] === $state) {
            $pdo->prepare('UPDATE user_work_sessions SET last_heartbeat_at = UTC_TIMESTAMP(6) WHERE id = :id')
                ->execute([':id' => $current['id']]);
            Http::success(['state' => $state, 'session' => $current]);
        }

        if ($current && $current['state'] === $state && ($reason === '' || $reason === (string)($current['reason'] ?? ''))) {
            Http::success(['state' => $state, 'session' => $current]);
        }

        $pdo->beginTransaction();
        try {
            if ($current) {
                $pdo->prepare(
                    'UPDATE user_work_sessions
                     SET ended_at = UTC_TIMESTAMP(6),
                         duration_seconds = GREATEST(1, TIMESTAMPDIFF(SECOND, started_at, UTC_TIMESTAMP(6)))
                     WHERE id = :id'
                )->execute([':id' => $current['id']]);
            }

            $defaultReason = match ($state) {
                'ON_BREAK' => 'Tea / Short Break',
                'IDLE' => 'No user activity detected (Auto-Idle)',
                default => 'Active Work Resumed',
            };
            $finalReason = $reason !== '' ? $reason : $defaultReason;

            $pdo->prepare(
                'INSERT INTO user_work_sessions (organization_id, user_id, state, reason) VALUES (:org_id, :uid, :st, :rsn)'
            )->execute([':org_id' => $orgId, ':uid' => $uid, ':st' => $state, ':rsn' => $finalReason]);
            $newId = (int)$pdo->lastInsertId();

            AuditService::log(
                $pdo,
                $orgId,
                null,
                $uid,
                (string)$ctx['role_code'],
                'USER_WORK_STATE_CHANGED',
                'user_work_session',
                (string)$newId,
                $current ? ['state' => $current['state']] : null,
                ['state' => $state, 'reason' => $finalReason]
            );

            $pdo->commit();
            $curStmt->execute([':org_id' => $orgId, ':uid' => $uid]);
            Http::success(['state' => $state, 'session' => $curStmt->fetch()]);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function monitor(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);
        $orgId = (int)$ctx['organization_id'];

        $uStmt = $pdo->prepare(
            "SELECT u.id, u.full_name, u.employee_code, u.city
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             WHERE u.organization_id = :org_id AND r.code = 'EMPLOYEE' AND u.status = 'ACTIVE'
             ORDER BY u.full_name ASC"
        );
        $uStmt->execute([':org_id' => $orgId]);
        $employees = $uStmt->fetchAll();

        $todaySql = "DATE(CONVERT_TZ(started_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))";
        $now = time();
        $rows = [];
        foreach ($employees as $emp) {
            $eid = (int)$emp['id'];
            $curStmt = $pdo->prepare('SELECT * FROM user_work_sessions WHERE organization_id = :org_id AND user_id = :uid AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1');
            $curStmt->execute([':org_id' => $orgId, ':uid' => $eid]);
            $cur = $curStmt->fetch() ?: null;

            $sStmt = $pdo->prepare("SELECT * FROM user_work_sessions WHERE organization_id = :org_id AND user_id = :uid AND {$todaySql}");
            $sStmt->execute([':org_id' => $orgId, ':uid' => $eid]);
            $wSec = 0; $bSec = 0; $iSec = 0;
            foreach ($sStmt->fetchAll() as $s) {
                $dur = $s['duration_seconds'] !== null ? (int)$s['duration_seconds'] : max(0, $now - (int)strtotime((string)$s['started_at']));
                if ($s['state'] === 'WORKING') $wSec += $dur;
                elseif ($s['state'] === 'ON_BREAK') $bSec += $dur;
                elseif ($s['state'] === 'IDLE') $iSec += $dur;
            }

            $cStmt = $pdo->prepare("SELECT COUNT(*) FROM case_call_sessions WHERE organization_id = :org_id AND user_id = :uid AND {$todaySql}");
            $cStmt->execute([':org_id' => $orgId, ':uid' => $eid]);
            $callsToday = (int)$cStmt->fetchColumn();

            $fbStmt = $pdo->prepare(
                "SELECT COUNT(*) AS cnt, MAX(created_at) AS last_fb,
                        AVG(NULLIF(call_duration_seconds, 0)) AS avg_call,
                        AVG(NULLIF(feedback_gap_seconds, 0)) AS avg_gap
                 FROM case_feedback
                 WHERE organization_id = :org_id AND user_id = :uid
                   AND DATE(CONVERT_TZ(created_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))"
            );
            $fbStmt->execute([':org_id' => $orgId, ':uid' => $eid]);
            $fb = $fbStmt->fetch() ?: [];

            $rows[] = [
                'user_id' => $eid,
                'full_name' => $emp['full_name'],
                'employee_code' => $emp['employee_code'],
                'city' => $emp['city'],
                'current_state' => $cur['state'] ?? 'OFFLINE',
                'current_reason' => $cur['reason'] ?? null,
                'state_since' => $cur['started_at'] ?? null,
                'working_seconds_today' => $wSec,
                'break_seconds_today' => $bSec,
                'idle_seconds_today' => $iSec,
                'calls_revealed_today' => $callsToday,
                'feedback_count_today' => (int)($fb['cnt'] ?? 0),
                'last_feedback_at' => $fb['last_fb'] ?? null,
                'avg_call_duration_seconds' => $fb['avg_call'] !== null ? (int)round((float)$fb['avg_call']) : null,
                'avg_feedback_gap_seconds' => $fb['avg_gap'] !== null ? (int)round((float)$fb['avg_gap']) : null,
            ];
        }

        Http::success(['executives' => $rows]);
    }

    public static function masterPivot(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);
        $orgId = (int)$ctx['organization_id'];

        $clientId = (int)($_GET['client_id'] ?? 0);
        if ($clientId > 0) {
            AuthMiddleware::assertClientScope($ctx, $clientId);
        }
        $bucketFilter = trim((string)($_GET['bucket'] ?? ''));
        $sizeFilter = strtoupper(trim((string)($_GET['size_class'] ?? 'ALL')));
        $rangeFilter = strtoupper(trim((string)($_GET['pos_range'] ?? 'ALL')));

        $allowedIds = $ctx['authorized_client_ids']
            ? implode(',', array_map('intval', $ctx['authorized_client_ids']))
            : '0';

        $where = ["c.organization_id = :org_id", "c.client_id IN ({$allowedIds})"];
        $params = [':org_id' => $orgId];
        if ($clientId > 0) {
            $where[] = 'c.client_id = :cid';
            $params[':cid'] = $clientId;
        }
        if ($bucketFilter !== '') {
            $where[] = 'c.bucket = :bkt';
            $params[':bkt'] = $bucketFilter;
        }

        $sql = "SELECT c.*,
                       COALESCE(cs.small_case_pos_limit, 25000.00) AS small_case_pos_limit,
                       COALESCE(cs.small_case_emi_limit, 5000.00) AS small_case_emi_limit,
                       COALESCE(cs.small_case_rule_mode, 'AND') AS small_case_rule_mode
                FROM cases c
                LEFT JOIN client_settings cs ON cs.client_id = c.client_id AND cs.organization_id = c.organization_id
                WHERE " . implode(' AND ', $where);
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $all = $stmt->fetchAll();

        $paidCheck = $pdo->prepare("SELECT DISTINCT case_id FROM payment_transactions WHERE organization_id = :org_id AND decision_status = 'PAID'");
        $paidCheck->execute([':org_id' => $orgId]);
        $paidTxIds = array_flip(array_map('intval', $paidCheck->fetchAll(PDO::FETCH_COLUMN)));

        $isSmall = static function (array $r): bool {
            $posLim = (float)($r['small_case_pos_limit'] ?? 25000);
            $emiLim = (float)($r['small_case_emi_limit'] ?? 5000);
            $mode = strtoupper((string)($r['small_case_rule_mode'] ?? 'AND'));
            $pos = (float)$r['principal_outstanding'];
            $emi = (float)$r['emi_amount'];
            $posOk = $posLim > 0 ? $pos <= $posLim : true;
            $emiOk = $emiLim > 0 ? $emi <= $emiLim : true;
            if ($mode === 'OR') return ($posLim > 0 && $pos <= $posLim) || ($emiLim > 0 && $emi <= $emiLim);
            return $posOk && $emiOk;
        };
        $getRangeKey = static function (float $pos): string {
            if ($pos <= 10000) return '0_10K';
            if ($pos <= 25000) return '10K_25K';
            if ($pos <= 50000) return '25K_50K';
            if ($pos <= 100000) return '50K_1L';
            if ($pos <= 500000) return '1L_5L';
            return '5L_PLUS';
        };

        $filtered = [];
        foreach ($all as $r) {
            $small = $isSmall($r);
            if ($sizeFilter === 'SMALL' && !$small) continue;
            if ($sizeFilter === 'LARGE' && $small) continue;
            $rk = $getRangeKey((float)$r['principal_outstanding']);
            if ($rangeFilter !== 'ALL' && $rangeFilter !== '' && $rk !== $rangeFilter) continue;
            $r['_is_small'] = $small;
            $r['_range_key'] = $rk;
            $r['_is_paid'] = isset($paidTxIds[(int)$r['id']]) || $r['case_status'] === 'ALREADY_PAID' || $r['settlement_status'] === 'CONFIRMED_SETTLED';
            $filtered[] = $r;
        }

        $sumPos = static function (array $list): string {
            $tot = 0.0;
            foreach ($list as $item) $tot += (float)$item['principal_outstanding'];
            return number_format($tot, 2, '.', '');
        };

        $assignedActive = array_filter($filtered, fn($r) => $r['current_owner_id'] !== null && !$r['_is_paid']);
        $unassignedRem = array_filter($filtered, fn($r) => $r['current_owner_id'] === null && !$r['_is_paid']);
        $freshUnassigned = array_filter($unassignedRem, fn($r) => $r['case_status'] === 'UNASSIGNED');
        $readyPool = array_filter($unassignedRem, fn($r) => $r['case_status'] === 'READY_TO_ASSIGN');
        $releaseReq = array_filter($filtered, fn($r) => $r['case_status'] === 'RELEASE_REQUESTED');
        $paidClosed = array_filter($filtered, fn($r) => $r['_is_paid']);
        $smallList = array_filter($filtered, fn($r) => $r['_is_small']);
        $largeList = array_filter($filtered, fn($r) => !$r['_is_small']);

        $sample = $filtered[0] ?? $all[0] ?? null;
        $smallRuleSummary = $sample
            ? 'POS ≤ ₹' . number_format((float)$sample['small_case_pos_limit'], 0) . ' ' . $sample['small_case_rule_mode'] . ' EMI ≤ ₹' . number_format((float)$sample['small_case_emi_limit'], 0)
            : 'POS ≤ ₹25,000 AND EMI ≤ ₹5,000';

        $bucketMap = [];
        foreach ($filtered as $r) {
            $b = (string)$r['bucket'];
            $bucketMap[$b][] = $r;
        }
        ksort($bucketMap);
        $bucketPivot = [];
        foreach ($bucketMap as $b => $list) {
            $sm = count(array_filter($list, fn($r) => $r['_is_small']));
            $bucketPivot[] = [
                'bucket' => $b,
                'total_cases' => count($list),
                'total_pos' => $sumPos($list),
                'unassigned_cases' => count(array_filter($list, fn($r) => $r['current_owner_id'] === null && !$r['_is_paid'] && $r['case_status'] === 'UNASSIGNED')),
                'ready_pool_cases' => count(array_filter($list, fn($r) => $r['current_owner_id'] === null && !$r['_is_paid'] && $r['case_status'] === 'READY_TO_ASSIGN')),
                'active_pending_cases' => count(array_filter($list, fn($r) => $r['current_owner_id'] !== null && !$r['_is_paid'])),
                'release_requested_cases' => count(array_filter($list, fn($r) => $r['case_status'] === 'RELEASE_REQUESTED')),
                'closed_paid_cases' => count(array_filter($list, fn($r) => $r['_is_paid'])),
                'small_cases' => $sm,
                'large_cases' => count($list) - $sm,
            ];
        }

        $rangeDefs = [
            '0_10K' => '₹0 – ₹10,000 (Micro)',
            '10K_25K' => '₹10,001 – ₹25,000 (Small)',
            '25K_50K' => '₹25,001 – ₹50,000 (Lower-Mid)',
            '50K_1L' => '₹50,001 – ₹1,00,000 (Mid)',
            '1L_5L' => '₹1,00,001 – ₹5,00,000 (High Value)',
            '5L_PLUS' => '> ₹5,00,000 (Top Value / HNI)',
        ];
        $sizeRanges = [];
        foreach ($rangeDefs as $rk => $lbl) {
            $list = array_filter($filtered, fn($r) => $r['_range_key'] === $rk);
            $sizeRanges[] = [
                'range_key' => $rk,
                'label' => $lbl,
                'case_count' => count($list),
                'total_pos' => $sumPos($list),
                'pending_count' => count(array_filter($list, fn($r) => $r['current_owner_id'] !== null && !$r['_is_paid'])),
                'closed_paid_count' => count(array_filter($list, fn($r) => $r['_is_paid'])),
                'unassigned_count' => count(array_filter($list, fn($r) => $r['current_owner_id'] === null && !$r['_is_paid'])),
                'small_rule_matched_count' => count(array_filter($list, fn($r) => $r['_is_small'])),
            ];
        }

        $dSql = "SELECT DATE_FORMAT(CONVERT_TZ(coh.assigned_at, '+00:00', '+05:30'), '%Y-%m-%d') AS date_ist,
                        COUNT(DISTINCT coh.case_id) AS assigned_cases,
                        COALESCE(SUM(c.principal_outstanding), 0.00) AS assigned_pos,
                        COUNT(DISTINCT coh.assignment_batch_id) AS batches_count,
                        COUNT(DISTINCT coh.owner_id) AS executives_count
                 FROM case_ownership_history coh
                 INNER JOIN cases c ON c.id = coh.case_id
                 WHERE " . implode(' AND ', $where) . "
                 GROUP BY date_ist
                 ORDER BY date_ist DESC
                 LIMIT 30";
        $dStmt = $pdo->prepare($dSql);
        $dStmt->execute($params);
        $dateAssignments = array_map(static function (array $r): array {
            return [
                'date_ist' => (string)$r['date_ist'],
                'assigned_cases' => (int)$r['assigned_cases'],
                'assigned_pos' => number_format((float)$r['assigned_pos'], 2, '.', ''),
                'batches_count' => (int)$r['batches_count'],
                'executives_count' => (int)$r['executives_count'],
            ];
        }, $dStmt->fetchAll());

        Http::success([
            'funnel' => [
                'total_uploaded' => count($filtered),
                'total_uploaded_pos' => $sumPos($filtered),
                'assigned_active' => count($assignedActive),
                'assigned_active_pos' => $sumPos($assignedActive),
                'unassigned_remaining' => count($unassignedRem),
                'unassigned_remaining_pos' => $sumPos($unassignedRem),
                'fresh_unassigned' => count($freshUnassigned),
                'ready_to_assign' => count($readyPool),
                'release_requested' => count($releaseReq),
                'already_paid_or_settled' => count($paidClosed),
                'already_paid_pos' => $sumPos($paidClosed),
                'small_cases_count' => count($smallList),
                'small_cases_pos' => $sumPos($smallList),
                'large_cases_count' => count($largeList),
                'large_cases_pos' => $sumPos($largeList),
            ],
            'small_rule_summary' => $smallRuleSummary,
            'bucket_pivot' => $bucketPivot,
            'size_ranges' => $sizeRanges,
            'date_assignments' => $dateAssignments,
        ]);
    }
}
