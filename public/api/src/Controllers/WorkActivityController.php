<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AllocationEngine;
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

    public static function fetchOpenCallSessionsByCaseIds(PDO $pdo, int $orgId, int $userId, array $caseIds): array
    {
        $ids = array_values(array_unique(array_filter(array_map('intval', $caseIds), static fn(int $v): bool => $v > 0)));
        if ($ids === []) {
            return [[], []];
        }
        $inSql = implode(',', $ids);
        $stmt = $pdo->prepare(
            "SELECT * FROM case_call_sessions
             WHERE organization_id = :org_id AND user_id = :uid AND status = 'OPEN' AND case_id IN ({$inSql})
             ORDER BY started_at DESC, id DESC"
        );
        $stmt->execute([':org_id' => $orgId, ':uid' => $userId]);
        $slotsByCase = [];
        $sessionByCase = [];
        foreach ($stmt->fetchAll() as $cs) {
            $cid = (int)$cs['case_id'];
            if (!isset($slotsByCase[$cid])) {
                $slotsByCase[$cid] = [];
            }
            $slot = strtoupper((string)$cs['phone_slot']);
            if (!in_array($slot, $slotsByCase[$cid], true)) {
                $slotsByCase[$cid][] = $slot;
            }
            if (!isset($sessionByCase[$cid])) {
                $sessionByCase[$cid] = $cs;
            }
        }
        return [$slotsByCase, $sessionByCase];
    }

    public static function applyStrictPhoneMasking(array &$row, array $revealedSlots = [], ?array $openSession = null): void
    {
        $slots = array_values(array_unique(array_map(static fn($s) => strtoupper((string)$s), $revealedSlots)));
        $maskedMain = self::maskPhone(isset($row['mobile_number']) ? (string)$row['mobile_number'] : null) ?? '';
        $maskedR1 = self::maskPhone(isset($row['ref1_mobile']) ? (string)$row['ref1_mobile'] : null);
        $maskedR2 = self::maskPhone(isset($row['ref2_mobile']) ? (string)$row['ref2_mobile'] : null);
        $maskedAlt = self::maskPhone(isset($row['alternate_mobile']) ? (string)$row['alternate_mobile'] : null);

        $row['masked_mobile_number'] = $maskedMain;
        $row['masked_ref1_mobile'] = $maskedR1;
        $row['masked_ref2_mobile'] = $maskedR2;
        $row['masked_alternate_mobile'] = $maskedAlt;

        if (!in_array('MAIN', $slots, true)) {
            $row['mobile_number'] = $maskedMain;
        }
        if (array_key_exists('ref1_mobile', $row) && !in_array('REF1', $slots, true)) {
            $row['ref1_mobile'] = $maskedR1;
        }
        if (array_key_exists('ref2_mobile', $row) && !in_array('REF2', $slots, true)) {
            $row['ref2_mobile'] = $maskedR2;
        }
        if (array_key_exists('alternate_mobile', $row) && !in_array('ALT', $slots, true)) {
            $row['alternate_mobile'] = $maskedAlt;
        }
        if (array_key_exists('co_borrower_mobile', $row)) {
            $row['co_borrower_mobile'] = self::maskPhone($row['co_borrower_mobile'] !== null ? (string)$row['co_borrower_mobile'] : null);
        }
        if (array_key_exists('guarantor_mobile', $row)) {
            $row['guarantor_mobile'] = self::maskPhone($row['guarantor_mobile'] !== null ? (string)$row['guarantor_mobile'] : null);
        }

        $row['revealed_slots'] = $slots;
        $row['phone_revealed'] = $slots !== [];
        $row['is_phone_masked'] = !in_array('MAIN', $slots, true);
        if ($openSession !== null || array_key_exists('active_call_session', $row)) {
            $row['active_call_session'] = $openSession;
        }
    }

    public static function computeFilterSummary(PDO $pdo, int $orgId, array $rows): array
    {
        $paidStmt = $pdo->prepare(
            "SELECT DISTINCT case_id FROM payment_transactions WHERE organization_id = :org_id AND decision_status = 'PAID'"
        );
        $paidStmt->execute([':org_id' => $orgId]);
        $paidCaseIds = array_flip(array_map('intval', $paidStmt->fetchAll(PDO::FETCH_COLUMN)));

        $fbTodayStmt = $pdo->prepare(
            "SELECT DISTINCT case_id FROM case_feedback
             WHERE organization_id = :org_id
               AND DATE(CONVERT_TZ(created_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))"
        );
        $fbTodayStmt->execute([':org_id' => $orgId]);
        $fbTodayCaseIds = array_flip(array_map('intval', $fbTodayStmt->fetchAll(PDO::FETCH_COLUMN)));
        $todayIst = gmdate('Y-m-d', time() + 19800);

        $totalPosP = 0;
        $paidCases = 0;
        $paidPosP = 0;
        $unpaidCases = 0;
        $unpaidPosP = 0;
        $assignedCases = 0;
        $assignedPosP = 0;
        $unassignedCases = 0;
        $unassignedPosP = 0;
        $feedbackTodayCases = 0;

        $bucketMap = [];
        $cityMap = [];
        $fbMap = [];

        foreach ($rows as $c) {
            $cid = (int)($c['id'] ?? $c['case_id'] ?? 0);
            $posP = AllocationEngine::toPaise((string)($c['principal_outstanding'] ?? '0.00'));
            $totalPosP += $posP;

            $isPaid = isset($paidCaseIds[$cid])
                || (($c['case_status'] ?? '') === 'ALREADY_PAID')
                || (($c['settlement_status'] ?? '') === 'CONFIRMED_SETTLED');
            if ($isPaid) {
                $paidCases++;
                $paidPosP += $posP;
            } else {
                $unpaidCases++;
                $unpaidPosP += $posP;
            }

            if (($c['current_owner_id'] ?? null) !== null && (int)$c['current_owner_id'] > 0) {
                $assignedCases++;
                $assignedPosP += $posP;
            } else {
                $unassignedCases++;
                $unassignedPosP += $posP;
            }

            $lastFbAt = (string)($c['last_feedback_at'] ?? '');
            $lastFbIst = '';
            if ($lastFbAt !== '') {
                $ts = strtotime($lastFbAt . (str_contains($lastFbAt, 'Z') || str_contains($lastFbAt, '+') ? '' : ' UTC'));
                if ($ts !== false) {
                    $lastFbIst = gmdate('Y-m-d', $ts + 19800);
                }
            }
            if (isset($fbTodayCaseIds[$cid]) || ($lastFbIst !== '' && $lastFbIst === $todayIst)) {
                $feedbackTodayCases++;
            }

            $bKey = trim((string)($c['bucket'] ?? '')) ?: 'Unknown';
            if (!isset($bucketMap[$bKey])) {
                $bucketMap[$bKey] = [
                    'count' => 0,
                    'posP' => 0,
                    'paid_count' => 0,
                    'unpaid_count' => 0,
                    'cities' => [],
                ];
            }
            $bucketMap[$bKey]['count']++;
            $bucketMap[$bKey]['posP'] += $posP;
            if ($isPaid) {
                $bucketMap[$bKey]['paid_count']++;
            } else {
                $bucketMap[$bKey]['unpaid_count']++;
            }

            $cityKey = trim((string)($c['city'] ?? '')) ?: 'Unknown';
            if (!isset($bucketMap[$bKey]['cities'][$cityKey])) {
                $bucketMap[$bKey]['cities'][$cityKey] = ['count' => 0, 'posP' => 0];
            }
            $bucketMap[$bKey]['cities'][$cityKey]['count']++;
            $bucketMap[$bKey]['cities'][$cityKey]['posP'] += $posP;

            if (!isset($cityMap[$cityKey])) {
                $cityMap[$cityKey] = ['count' => 0, 'posP' => 0];
            }
            $cityMap[$cityKey]['count']++;
            $cityMap[$cityKey]['posP'] += $posP;

            $fbKey = trim((string)($c['last_standard_feedback'] ?? '')) ?: 'Never Called';
            if (!isset($fbMap[$fbKey])) {
                $fbMap[$fbKey] = ['count' => 0, 'posP' => 0];
            }
            $fbMap[$fbKey]['count']++;
            $fbMap[$fbKey]['posP'] += $posP;
        }

        ksort($bucketMap, SORT_STRING);
        $byBucket = [];
        foreach ($bucketMap as $bucket => $val) {
            $citiesList = [];
            foreach ($val['cities'] as $city => $cv) {
                $citiesList[] = [
                    'city' => $city,
                    'count' => $cv['count'],
                    'pos' => AllocationEngine::paiseToDecimal($cv['posP']),
                    '_posP' => $cv['posP'],
                ];
            }
            usort($citiesList, static fn(array $a, array $b): int => ($b['count'] <=> $a['count']) ?: strcmp($a['city'], $b['city']));
            foreach ($citiesList as &$cl) {
                unset($cl['_posP']);
            }
            unset($cl);
            $byBucket[] = [
                'bucket' => $bucket,
                'count' => $val['count'],
                'pos' => AllocationEngine::paiseToDecimal($val['posP']),
                'paid_count' => $val['paid_count'],
                'unpaid_count' => $val['unpaid_count'],
                'cities' => $citiesList,
            ];
        }

        $byCity = [];
        foreach ($cityMap as $city => $val) {
            $byCity[] = ['city' => $city, 'count' => $val['count'], 'pos' => AllocationEngine::paiseToDecimal($val['posP'])];
        }
        usort($byCity, static fn(array $a, array $b): int => ($b['count'] <=> $a['count']) ?: strcmp($a['city'], $b['city']));

        $byFeedback = [];
        foreach ($fbMap as $label => $val) {
            $byFeedback[] = ['label' => $label, 'count' => $val['count'], 'pos' => AllocationEngine::paiseToDecimal($val['posP'])];
        }
        usort($byFeedback, static fn(array $a, array $b): int => ($b['count'] <=> $a['count']) ?: strcmp($a['label'], $b['label']));

        return [
            'total_cases' => count($rows),
            'total_pos' => AllocationEngine::paiseToDecimal($totalPosP),
            'paid_cases' => $paidCases,
            'paid_pos' => AllocationEngine::paiseToDecimal($paidPosP),
            'unpaid_cases' => $unpaidCases,
            'unpaid_pos' => AllocationEngine::paiseToDecimal($unpaidPosP),
            'assigned_cases' => $assignedCases,
            'assigned_pos' => AllocationEngine::paiseToDecimal($assignedPosP),
            'unassigned_cases' => $unassignedCases,
            'unassigned_pos' => AllocationEngine::paiseToDecimal($unassignedPosP),
            'feedback_today_cases' => $feedbackTodayCases,
            'by_bucket' => $byBucket,
            'by_city' => $byCity,
            'by_feedback' => $byFeedback,
        ];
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
        $hasActiveCaseKey = array_key_exists('active_case_id', $body);
        $activeCaseId = $hasActiveCaseKey && $body['active_case_id'] !== null ? (int)$body['active_case_id'] : null;

        $curStmt = $pdo->prepare(
            'SELECT * FROM user_work_sessions WHERE organization_id = :org_id AND user_id = :uid AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1'
        );
        $curStmt->execute([':org_id' => $orgId, ':uid' => $uid]);
        $current = $curStmt->fetch();

        if ($hasActiveCaseKey && $current) {
            if ($activeCaseId === null || $activeCaseId <= 0) {
                $pdo->prepare('UPDATE user_work_sessions SET active_case_id = NULL, active_case_opened_at = NULL WHERE id = :id')
                    ->execute([':id' => $current['id']]);
            } else {
                $cChk = $pdo->prepare('SELECT id, current_owner_id FROM cases WHERE id = :cid AND organization_id = :org_id LIMIT 1');
                $cChk->execute([':cid' => $activeCaseId, ':org_id' => $orgId]);
                $caseMatch = $cChk->fetch();
                if ($caseMatch && ($ctx['role_code'] === 'MANAGEMENT' || (int)$caseMatch['current_owner_id'] === $uid)) {
                    $pdo->prepare('UPDATE user_work_sessions SET active_case_id = :acid, active_case_opened_at = UTC_TIMESTAMP(6) WHERE id = :id')
                        ->execute([':acid' => $activeCaseId, ':id' => $current['id']]);
                }
            }
        }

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
                'INSERT INTO user_work_sessions (organization_id, user_id, state, reason, active_case_id, active_case_opened_at)
                 VALUES (:org_id, :uid, :st, :rsn, :acid, :ac_at)'
            )->execute([
                ':org_id' => $orgId,
                ':uid' => $uid,
                ':st' => $state,
                ':rsn' => $finalReason,
                ':acid' => $hasActiveCaseKey && $activeCaseId ? $activeCaseId : ($current['active_case_id'] ?? null),
                ':ac_at' => $hasActiveCaseKey && $activeCaseId ? gmdate('Y-m-d H:i:s') : ($current['active_case_opened_at'] ?? null),
            ]);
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

            $openCallStmt = $pdo->prepare(
                "SELECT ccs.*, c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding
                 FROM case_call_sessions ccs
                 INNER JOIN cases c ON c.id = ccs.case_id
                 WHERE ccs.organization_id = :org_id AND ccs.user_id = :uid AND ccs.status = 'OPEN'
                 ORDER BY ccs.started_at DESC LIMIT 1"
            );
            $openCallStmt->execute([':org_id' => $orgId, ':uid' => $eid]);
            $openCall = $openCallStmt->fetch() ?: null;

            $activeCaseObj = null;
            if ($openCall) {
                $activeCaseObj = [
                    'case_id' => (int)$openCall['case_id'],
                    'agreement_id' => (string)$openCall['agreement_id'],
                    'customer_name' => (string)$openCall['customer_name'],
                    'city' => (string)$openCall['city'],
                    'bucket' => (string)$openCall['bucket'],
                    'principal_outstanding' => (string)$openCall['principal_outstanding'],
                    'opened_at' => (string)$openCall['started_at'],
                ];
            } elseif (!empty($cur['active_case_id'])) {
                $acStmt = $pdo->prepare('SELECT id, agreement_id, customer_name, city, bucket, principal_outstanding FROM cases WHERE id = :id LIMIT 1');
                $acStmt->execute([':id' => (int)$cur['active_case_id']]);
                $ac = $acStmt->fetch();
                if ($ac) {
                    $activeCaseObj = [
                        'case_id' => (int)$ac['id'],
                        'agreement_id' => (string)$ac['agreement_id'],
                        'customer_name' => (string)$ac['customer_name'],
                        'city' => (string)$ac['city'],
                        'bucket' => (string)$ac['bucket'],
                        'principal_outstanding' => (string)$ac['principal_outstanding'],
                        'opened_at' => (string)($cur['active_case_opened_at'] ?? $cur['started_at']),
                    ];
                }
            }

            $pCntStmt = $pdo->prepare(
                "SELECT COUNT(*) FROM management_pings WHERE organization_id = :org_id AND from_user_id = :uid AND status IN ('OPEN','ACKNOWLEDGED')"
            );
            $pCntStmt->execute([':org_id' => $orgId, ':uid' => $eid]);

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
                'active_case' => $activeCaseObj,
                'active_call' => $openCall ? [
                    'session_id' => (int)$openCall['id'],
                    'case_id' => (int)$openCall['case_id'],
                    'agreement_id' => (string)$openCall['agreement_id'],
                    'customer_name' => (string)$openCall['customer_name'],
                    'slot' => (string)$openCall['phone_slot'],
                    'started_at' => (string)$openCall['started_at'],
                    'elapsed_seconds' => max(0, $now - (int)strtotime((string)$openCall['started_at'])),
                ] : null,
                'open_pings_count' => (int)$pCntStmt->fetchColumn(),
            ];
        }

        $pingStmt = $pdo->prepare(
            "SELECT mp.*, c.customer_name, c.city, c.bucket, c.principal_outstanding,
                    u.full_name AS from_user_name, u.employee_code AS from_employee_code
             FROM management_pings mp
             LEFT JOIN cases c ON c.id = mp.case_id
             LEFT JOIN users u ON u.id = mp.from_user_id
             WHERE mp.organization_id = :org_id AND mp.status <> 'RESOLVED'
             ORDER BY mp.created_at DESC, mp.id DESC
             LIMIT 30"
        );
        $pingStmt->execute([':org_id' => $orgId]);
        $openPings = $pingStmt->fetchAll();

        $movement = [];
        $shStmt = $pdo->prepare(
            "SELECT sh.id, sh.source_event, sh.case_id, sh.from_case_status, sh.to_case_status, sh.reason, sh.created_at,
                    c.agreement_id, COALESCE(u.full_name, 'System') AS actor_name
             FROM case_status_history sh
             LEFT JOIN cases c ON c.id = sh.case_id
             LEFT JOIN users u ON u.id = sh.changed_by
             WHERE sh.organization_id = :org_id
             ORDER BY sh.created_at DESC LIMIT 30"
        );
        $shStmt->execute([':org_id' => $orgId]);
        foreach ($shStmt->fetchAll() as $sh) {
            $movement[] = [
                'id' => 'sh-' . $sh['id'],
                'event_type' => (string)$sh['source_event'],
                'actor_name' => (string)$sh['actor_name'],
                'case_id' => (int)$sh['case_id'],
                'agreement_id' => $sh['agreement_id'] ?? null,
                'summary' => ($sh['agreement_id'] ?? ('Case #' . $sh['case_id'])) . ': ' . ($sh['from_case_status'] ?? 'NEW') . ' -> ' . $sh['to_case_status'] . ($sh['reason'] ? " ({$sh['reason']})" : ''),
                'created_at' => (string)$sh['created_at'],
            ];
        }

        $csLogStmt = $pdo->prepare(
            "SELECT cs.id, cs.phone_slot, cs.masked_number, cs.case_id, cs.duration_seconds, cs.status, cs.started_at,
                    c.agreement_id, COALESCE(u.full_name, 'Executive') AS actor_name
             FROM case_call_sessions cs
             LEFT JOIN cases c ON c.id = cs.case_id
             LEFT JOIN users u ON u.id = cs.user_id
             WHERE cs.organization_id = :org_id
             ORDER BY cs.started_at DESC LIMIT 30"
        );
        $csLogStmt->execute([':org_id' => $orgId]);
        foreach ($csLogStmt->fetchAll() as $cs) {
            $movement[] = [
                'id' => 'cs-' . $cs['id'],
                'event_type' => 'CALL_' . $cs['phone_slot'] . '_' . $cs['status'],
                'actor_name' => (string)$cs['actor_name'],
                'case_id' => (int)$cs['case_id'],
                'agreement_id' => $cs['agreement_id'] ?? null,
                'summary' => "Dialed {$cs['phone_slot']} ({$cs['masked_number']}) on " . ($cs['agreement_id'] ?? ('Case #' . $cs['case_id'])) . ($cs['duration_seconds'] ? " · {$cs['duration_seconds']}s" : ' · Live'),
                'created_at' => (string)$cs['started_at'],
            ];
        }

        foreach ($openPings as $p) {
            $movement[] = [
                'id' => 'ping-' . $p['id'],
                'event_type' => 'PING_' . $p['status'],
                'actor_name' => (string)($p['from_user_name'] ?? 'Executive'),
                'case_id' => (int)$p['case_id'],
                'agreement_id' => (string)$p['agreement_id'],
                'summary' => "[{$p['category']}] {$p['agreement_id']}: {$p['note']}",
                'created_at' => (string)$p['created_at'],
            ];
        }

        usort($movement, static fn(array $a, array $b): int => strcmp((string)$b['created_at'], (string)$a['created_at']));

        Http::success([
            'executives' => $rows,
            'open_pings' => $openPings,
            'movement_timeline' => array_slice($movement, 0, 60),
        ]);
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
