<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AllocationEngine;
use Mahavtaar\Services\EmiAnalyticsService;
use Mahavtaar\Support\Http;
use PDO;

final class TelecallingController
{
    public static function queue(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        [$page, $perPage, $offset] = Http::pagination();
        $orgId = (int)$ctx['organization_id'];

        $where = ['c.organization_id = :org_id'];
        $params = [':org_id' => $orgId];

        if ($ctx['role_code'] !== 'MANAGEMENT') {
            $ids = $ctx['authorized_client_ids']
                ? implode(',', array_map('intval', $ctx['authorized_client_ids']))
                : '0';
            $where[] = "c.client_id IN ({$ids})";
            $where[] = 'c.current_owner_id = :self_uid';
            $params[':self_uid'] = (int)$ctx['user_id'];
        } else {
            $clientId = (int)($_GET['client_id'] ?? 0);
            if ($clientId > 0) {
                AuthMiddleware::assertClientScope($ctx, $clientId);
                $where[] = 'c.client_id = :client_id';
                $params[':client_id'] = $clientId;
            }
            $ownerId = (int)($_GET['owner_id'] ?? 0);
            if ($ownerId > 0) {
                $where[] = 'c.current_owner_id = :owner_id';
                $params[':owner_id'] = $ownerId;
            }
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
        $q = trim((string)($_GET['q'] ?? ''));
        if ($q !== '') {
            $where[] = "(c.agreement_id LIKE :q OR c.customer_name LIKE :q OR RIGHT(COALESCE(c.mobile_number, ''), 4) LIKE :q OR c.ref1_name LIKE :q OR c.ref2_name LIKE :q OR u.full_name LIKE :q)";
            $params[':q'] = '%' . $q . '%';
        }

        $fbToday = in_array(strtolower(trim((string)($_GET['feedback_today'] ?? ''))), ['1', 'true'], true);
        $fbByMeToday = in_array(strtolower(trim((string)($_GET['feedback_by_me_today'] ?? ''))), ['1', 'true'], true);
        if ($fbToday || $fbByMeToday) {
            if ($fbByMeToday) {
                $where[] = "EXISTS (SELECT 1 FROM case_feedback cf_td WHERE cf_td.case_id = c.id AND cf_td.organization_id = c.organization_id AND cf_td.user_id = :fb_me_uid AND DATE(CONVERT_TZ(cf_td.created_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30')))";
                $params[':fb_me_uid'] = (int)$ctx['user_id'];
            } else {
                $where[] = "(EXISTS (SELECT 1 FROM case_feedback cf_td WHERE cf_td.case_id = c.id AND cf_td.organization_id = c.organization_id AND DATE(CONVERT_TZ(cf_td.created_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))) OR (c.last_feedback_at IS NOT NULL AND DATE(CONVERT_TZ(c.last_feedback_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))))";
            }
        }

        $paymentState = strtoupper(trim((string)($_GET['payment_state'] ?? '')));
        if ($paymentState === 'PAID') {
            $where[] = "(c.case_status = 'ALREADY_PAID' OR c.settlement_status = 'CONFIRMED_SETTLED')";
        } elseif ($paymentState === 'UNPAID') {
            $where[] = "c.case_status <> 'ALREADY_PAID' AND c.settlement_status <> 'CONFIRMED_SETTLED' AND c.case_status <> 'RESTRICTED'";
        }

        $whereSql = implode(' AND ', $where);
        $stmt = $pdo->prepare(
            "SELECT
               c.*, cl.name AS client_name, cl.code AS client_code,
               u.full_name AS owner_name, u.employee_code AS owner_code,
               (SELECT COUNT(*) FROM case_feedback cf WHERE cf.case_id = c.id) AS feedback_attempts_count,
               (SELECT cf2.next_follow_up_at FROM case_feedback cf2 WHERE cf2.case_id = c.id ORDER BY cf2.created_at DESC, cf2.id DESC LIMIT 1) AS next_follow_up_at,
               (SELECT COUNT(*) FROM case_ownership_history coh2 WHERE coh2.case_id = c.id) AS owner_count
             FROM cases c
             INNER JOIN clients cl ON cl.id = c.client_id
             LEFT JOIN users u ON u.id = c.current_owner_id
             WHERE {$whereSql}"
        );
        $stmt->execute($params);
        $all = $stmt->fetchAll();

        $paidStmt = $pdo->prepare(
            "SELECT DISTINCT case_id FROM payment_transactions WHERE organization_id = :org_id AND decision_status = 'PAID'"
        );
        $paidStmt->execute([':org_id' => $orgId]);
        $paidCaseSet = array_flip(array_map('intval', $paidStmt->fetchAll(PDO::FETCH_COLUMN)));

        $rowIds = array_map(static fn(array $r): int => (int)$r['id'], $all);
        [$openSlotsMap, $openSessionMap] = WorkActivityController::fetchOpenCallSessionsByCaseIds(
            $pdo,
            $orgId,
            (int)$ctx['user_id'],
            $rowIds
        );

        $totalScoped = count($all);
        $neverCalled = 0;
        $followUpDue = 0;
        $ptpCount = 0;
        $rnrOrNcCount = 0;
        $holdCount = 0;
        $releaseTagged = 0;
        $all3Unreachable = 0;
        $mainNcRefReachable = 0;

        $dueCutoff = time() + 86400;
        foreach ($all as &$row) {
            $cid = (int)$row['id'];
            $row['id'] = $cid;
            $row['client_id'] = (int)$row['client_id'];
            $row['current_owner_id'] = $row['current_owner_id'] !== null ? (int)$row['current_owner_id'] : null;
            $row['is_locked'] = (bool)$row['is_locked'];
            $row['feedback_attempts_count'] = (int)($row['feedback_attempts_count'] ?? 0);
            $row['owner_count'] = (int)($row['owner_count'] ?? 0);

            WorkActivityController::applyStrictPhoneMasking(
                $row,
                $openSlotsMap[$cid] ?? [],
                $openSessionMap[$cid] ?? null
            );

            $combo = EmiAnalyticsService::classifyCaseReachability($row);
            $row['reachability_combo'] = $combo;

            $isNever = empty($row['last_standard_feedback']) && empty($row['last_feedback_at']);
            if ($isNever) $neverCalled++;
            $std = (string)($row['last_standard_feedback'] ?? '');
            $ftype = (string)($row['last_feedback_type'] ?? '');
            if ($std === 'PTP' || $std === 'Multiple PTP') $ptpCount++;
            if ($std === 'RNR' || $std === 'Non Contactable') $rnrOrNcCount++;
            if ($ftype === 'Hold') $holdCount++;
            if ($ftype === 'Release') $releaseTagged++;
            if ($combo === 'ALL_3_UNREACHABLE') $all3Unreachable++;
            if ($combo === 'MAIN_NC_REF_REACHABLE') $mainNcRefReachable++;

            $isDue = false;
            if (!empty($row['next_follow_up_at'])) {
                $ts = strtotime((string)$row['next_follow_up_at']);
                if ($ts !== false && $ts <= $dueCutoff) {
                    $isDue = true;
                    $followUpDue++;
                }
            }
            $row['_is_never'] = $isNever;
            $row['_is_due'] = $isDue;
        }
        unset($row);

        $fbFilter = strtoupper(trim((string)($_GET['feedback_filter'] ?? 'ALL')));
        $filtered = array_values(array_filter($all, static function (array $r) use ($fbFilter): bool {
            $std = (string)($r['last_standard_feedback'] ?? '');
            $ftype = (string)($r['last_feedback_type'] ?? '');
            $combo = (string)($r['reachability_combo'] ?? '');
            return match ($fbFilter) {
                'NEVER_CALLED' => $r['_is_never'],
                'FOLLOW_UP_DUE' => $r['_is_due'],
                'PTP' => ($std === 'PTP' || $std === 'Multiple PTP'),
                'RNR' => ($std === 'RNR'),
                'NON_CONTACTABLE' => ($std === 'Non Contactable'),
                'ALL_3_UNREACHABLE' => ($combo === 'ALL_3_UNREACHABLE'),
                'MAIN_NC_REF_REACHABLE' => ($combo === 'MAIN_NC_REF_REACHABLE'),
                'MAIN_NC_REF_PENDING' => ($combo === 'MAIN_NC_REF_PENDING'),
                'MAIN_REACHABLE' => ($combo === 'MAIN_REACHABLE'),
                'HOLD' => ($ftype === 'Hold'),
                'RELEASE' => ($ftype === 'Release'),
                default => true,
            };
        }));

        $sortKey = trim((string)($_GET['sort'] ?? 'priority'));
        $sortOrder = strtolower((string)($_GET['order'] ?? 'desc')) === 'asc' ? 1 : -1;

        usort($filtered, static function (array $a, array $b) use ($sortKey, $sortOrder, $paidCaseSet): int {
            if ($sortKey === '' || $sortKey === 'priority') {
                $an = $a['_is_never'] ? 0 : 1;
                $bn = $b['_is_never'] ? 0 : 1;
                if ($an !== $bn) return $an <=> $bn;
                $ad = $a['_is_due'] ? 0 : 1;
                $bd = $b['_is_due'] ? 0 : 1;
                if ($ad !== $bd) return $ad <=> $bd;
            } elseif (in_array($sortKey, ['principal_outstanding', 'emi_amount', 'approximate_foreclosure_amount'], true)) {
                $diff = AllocationEngine::toPaise((string)$a[$sortKey]) <=> AllocationEngine::toPaise((string)$b[$sortKey]);
                if ($diff !== 0) return $diff * $sortOrder;
            } elseif (in_array($sortKey, ['agreement_id', 'customer_name', 'city', 'bucket', 'updated_at'], true)) {
                $cmp = strcmp((string)($a[$sortKey] ?? ''), (string)($b[$sortKey] ?? ''));
                if ($cmp !== 0) return $cmp * $sortOrder;
            } elseif ($sortKey === 'last_feedback_at') {
                $av = (string)($a['last_feedback_at'] ?? '');
                $bv = (string)($b['last_feedback_at'] ?? '');
                if ($av !== $bv) {
                    if ($av === '') return 1;
                    if ($bv === '') return -1;
                    return strcmp($av, $bv) * $sortOrder;
                }
            } elseif (in_array($sortKey, ['last_standard_feedback', 'last_feedback_type', 'last_availability'], true)) {
                $av = trim((string)($a[$sortKey] ?? ''));
                $bv = trim((string)($b[$sortKey] ?? ''));
                if ($av !== $bv) {
                    if ($av === '') return 1;
                    if ($bv === '') return -1;
                    return strcasecmp($av, $bv) * $sortOrder;
                }
            } elseif ($sortKey === 'paid_status') {
                $ap = (isset($paidCaseSet[(int)$a['id']]) || $a['case_status'] === 'ALREADY_PAID' || $a['settlement_status'] === 'CONFIRMED_SETTLED') ? 1 : 0;
                $bp = (isset($paidCaseSet[(int)$b['id']]) || $b['case_status'] === 'ALREADY_PAID' || $b['settlement_status'] === 'CONFIRMED_SETTLED') ? 1 : 0;
                if ($ap !== $bp) return ($ap - $bp) * $sortOrder;
            }
            $posCmp = AllocationEngine::toPaise((string)$b['principal_outstanding']) <=> AllocationEngine::toPaise((string)$a['principal_outstanding']);
            if ($posCmp !== 0) return $posCmp;
            return strcmp((string)$a['agreement_id'], (string)$b['agreement_id']);
        });

        $totPosPaise = 0;
        foreach ($filtered as &$r) {
            $totPosPaise += AllocationEngine::toPaise((string)$r['principal_outstanding']);
            unset($r['_is_never'], $r['_is_due']);
        }
        unset($r);

        $filterSummary = WorkActivityController::computeFilterSummary($pdo, $orgId, $filtered);

        Http::success([
            'summary' => [
                'total_scoped' => $totalScoped,
                'never_called' => $neverCalled,
                'follow_up_due' => $followUpDue,
                'ptp_count' => $ptpCount,
                'rnr_or_non_contactable' => $rnrOrNcCount,
                'hold_count' => $holdCount,
                'release_tagged' => $releaseTagged,
                'all_3_unreachable' => $all3Unreachable,
                'main_nc_ref_reachable' => $mainNcRefReachable,
            ],
            'rows' => array_slice($filtered, $offset, $perPage),
        ], [
            'page' => $page,
            'per_page' => $perPage,
            'total' => count($filtered),
            'total_pos' => AllocationEngine::paiseToDecimal($totPosPaise),
            'filter_summary' => $filterSummary,
        ]);
    }
}
