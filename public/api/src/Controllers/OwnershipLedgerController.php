<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use DateTimeImmutable;
use DateTimeZone;
use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AllocationEngine;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Services\EmiAnalyticsService;
use Mahavtaar\Services\SimpleXlsxBuilder;
use Mahavtaar\Support\Http;
use PDO;

final class OwnershipLedgerController
{
    private static function formatIstDisplay(?string $utc): string
    {
        if ($utc === null || trim($utc) === '') {
            return '';
        }
        try {
            $dt = new DateTimeImmutable($utc, new DateTimeZone('UTC'));
            $ist = $dt->setTimezone(new DateTimeZone('Asia/Kolkata'));
            return $ist->format('Y-m-d H:i') . ' IST';
        } catch (\Throwable) {
            return $utc;
        }
    }

    private static function toIstDate(?string $utc): string
    {
        if ($utc === null || trim($utc) === '') {
            return '';
        }
        try {
            $dt = new DateTimeImmutable($utc, new DateTimeZone('UTC'));
            return $dt->setTimezone(new DateTimeZone('Asia/Kolkata'))->format('Y-m-d');
        } catch (\Throwable) {
            return '';
        }
    }

    private static function calcDays(string $fromUtc, ?string $toUtc): int
    {
        try {
            $start = new DateTimeImmutable($fromUtc, new DateTimeZone('UTC'));
            $end = $toUtc ? new DateTimeImmutable($toUtc, new DateTimeZone('UTC')) : new DateTimeImmutable('now', new DateTimeZone('UTC'));
            $diff = $end->getTimestamp() - $start->getTimestamp();
            return max(0, intdiv($diff, 86400));
        } catch (\Throwable) {
            return 0;
        }
    }

    public static function buildLedgerDataset(PDO $pdo, array $ctx, array $query): array
    {
        $orgId = (int)$ctx['organization_id'];
        $where = ['c.organization_id = :org_id'];
        $params = [':org_id' => $orgId];

        $clientId = (int)($query['client_id'] ?? 0);
        if ($clientId > 0) {
            AuthMiddleware::assertClientScope($ctx, $clientId);
            $where[] = 'c.client_id = :cid';
            $params[':cid'] = $clientId;
        }
        if (!empty($query['city'])) {
            $where[] = 'c.city = :city';
            $params[':city'] = trim((string)$query['city']);
        }
        if (!empty($query['bucket'])) {
            $where[] = 'c.bucket = :bucket';
            $params[':bucket'] = trim((string)$query['bucket']);
        }

        $whereSql = implode(' AND ', $where);
        $cStmt = $pdo->prepare(
            "SELECT c.id, c.client_id, cl.name AS client_name, c.agreement_id, c.customer_name, c.mobile_number,
                    c.city, c.bucket, c.case_status, c.settlement_status, c.principal_outstanding, c.emi_amount,
                    c.current_owner_id, u.full_name AS current_owner_name, u.employee_code AS current_owner_code
             FROM cases c
             INNER JOIN clients cl ON cl.id = c.client_id
             LEFT JOIN users u ON u.id = c.current_owner_id
             WHERE {$whereSql}"
        );
        $cStmt->execute($params);
        $cases = $cStmt->fetchAll();

        $citiesSet = [];
        $bucketsSet = [];
        $caseMap = [];
        foreach ($cases as $c) {
            $citiesSet[(string)$c['city']] = true;
            $bucketsSet[(string)$c['bucket']] = true;
            $caseMap[(int)$c['id']] = $c;
        }
        $cities = array_keys($citiesSet);
        sort($cities);
        $buckets = array_keys($bucketsSet);
        sort($buckets);

        $eStmt = $pdo->prepare(
            "SELECT u.id, u.full_name, u.employee_code
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             WHERE u.organization_id = :org_id AND r.code = 'EMPLOYEE'
             ORDER BY u.full_name ASC"
        );
        $eStmt->execute([':org_id' => $orgId]);
        $executives = $eStmt->fetchAll();

        // Fetch ownership history intervals
        $ohByCase = [];
        if ($caseMap !== []) {
            $ohStmt = $pdo->prepare(
                "SELECT coh.id, coh.case_id, coh.owner_id, coh.assigned_at, coh.released_at, coh.assignment_type,
                        u.full_name AS executive_name, u.employee_code
                 FROM case_ownership_history coh
                 INNER JOIN cases c ON c.id = coh.case_id
                 INNER JOIN users u ON u.id = coh.owner_id
                 WHERE {$whereSql}
                 ORDER BY coh.assigned_at ASC, coh.id ASC"
            );
            $ohStmt->execute($params);
            foreach ($ohStmt->fetchAll() as $oh) {
                $ohByCase[(int)$oh['case_id']][] = $oh;
            }
        }

        // Fetch paid payments per case & per interval
        $paidByCase = [];
        $paidByOh = [];
        if ($caseMap !== []) {
            $pStmt = $pdo->prepare(
                "SELECT pt.case_id, pt.ownership_history_id, pt.payment_type, pt.amount
                 FROM payment_transactions pt
                 INNER JOIN cases c ON c.id = pt.case_id
                 WHERE {$whereSql} AND pt.decision_status = 'PAID'"
            );
            $pStmt->execute($params);
            foreach ($pStmt->fetchAll() as $pt) {
                $cid = (int)$pt['case_id'];
                $amtP = AllocationEngine::toPaise((string)$pt['amount']);
                $paidByCase[$cid] = ($paidByCase[$cid] ?? 0) + $amtP;
                if ($pt['ownership_history_id'] !== null) {
                    $ohid = (int)$pt['ownership_history_id'];
                    if (!isset($paidByOh[$ohid])) {
                        $paidByOh[$ohid] = ['DAC' => 0, 'ECS' => 0, 'SPECIAL' => 0];
                    }
                    $ptype = (string)$pt['payment_type'];
                    if (isset($paidByOh[$ohid][$ptype])) {
                        $paidByOh[$ohid][$ptype] += $amtP;
                    }
                }
            }
        }

        $execFilter = (int)($query['executive_id'] ?? 0);
        $assignTypeFilter = strtoupper(trim((string)($query['assignment_type'] ?? '')));
        $dateFrom = preg_match('/^\d{4}-\d{2}-\d{2}$/', trim((string)($query['date_from'] ?? ''))) === 1 ? trim((string)$query['date_from']) : null;
        $dateTo = preg_match('/^\d{4}-\d{2}-\d{2}$/', trim((string)($query['date_to'] ?? ''))) === 1 ? trim((string)$query['date_to']) : null;
        $qLower = strtolower(trim((string)($query['q'] ?? '')));

        $caseRowsAll = [];
        foreach ($cases as $c) {
            $cid = (int)$c['id'];
            $intervals = $ohByCase[$cid] ?? [];
            $formattedIntervals = [];
            $currentOh = null;
            $chainParts = [];

            foreach ($intervals as $oh) {
                $ohid = (int)$oh['id'];
                $sums = $paidByOh[$ohid] ?? ['DAC' => 0, 'ECS' => 0, 'SPECIAL' => 0];
                $totP = $sums['DAC'] + $sums['ECS'] + $sums['SPECIAL'];
                $assignedIst = self::formatIstDisplay((string)$oh['assigned_at']);
                $releasedIst = $oh['released_at'] !== null ? self::formatIstDisplay((string)$oh['released_at']) : 'Active Now';
                $state = $oh['released_at'] === null ? 'OPEN' : 'CLOSED';
                $item = [
                    'interval_id' => $ohid,
                    'interval_ref' => 'OH-' . $ohid,
                    'case_id' => $cid,
                    'agreement_id' => (string)$c['agreement_id'],
                    'customer_name' => (string)$c['customer_name'],
                    'city' => (string)$c['city'],
                    'bucket' => (string)$c['bucket'],
                    'client_name' => (string)$c['client_name'],
                    'executive_id' => (int)$oh['owner_id'],
                    'executive_name' => (string)$oh['executive_name'],
                    'employee_code' => (string)$oh['employee_code'],
                    'assignment_type' => (string)$oh['assignment_type'],
                    'assigned_at' => (string)$oh['assigned_at'],
                    'released_at' => $oh['released_at'] !== null ? (string)$oh['released_at'] : null,
                    'assigned_ist' => $assignedIst,
                    'released_ist' => $releasedIst,
                    'duration_days' => self::calcDays((string)$oh['assigned_at'], $oh['released_at'] !== null ? (string)$oh['released_at'] : null),
                    'interval_dac' => AllocationEngine::paiseToDecimal($sums['DAC']),
                    'interval_ecs' => AllocationEngine::paiseToDecimal($sums['ECS']),
                    'interval_special' => AllocationEngine::paiseToDecimal($sums['SPECIAL']),
                    'interval_total_paid' => AllocationEngine::paiseToDecimal($totP),
                    'state' => $state,
                ];
                $formattedIntervals[] = $item;
                if ($state === 'OPEN') {
                    $currentOh = $item;
                }
                $chainParts[] = $item['executive_name'] . ' (' . substr($assignedIst, 0, 10) . ')';
            }

            $chain = implode(' → ', $chainParts);

            // Apply secondary filters
            if ($execFilter > 0) {
                $hitExec = false;
                foreach ($formattedIntervals as $iv) {
                    if ($iv['executive_id'] === $execFilter) { $hitExec = true; break; }
                }
                if (!$hitExec) continue;
            }
            if ($assignTypeFilter !== '') {
                $hitType = false;
                foreach ($formattedIntervals as $iv) {
                    if ($iv['assignment_type'] === $assignTypeFilter) { $hitType = true; break; }
                }
                if (!$hitType) continue;
            }
            if ($dateFrom !== null || $dateTo !== null) {
                $hitDate = false;
                foreach ($formattedIntervals as $iv) {
                    $d = self::toIstDate($iv['assigned_at']);
                    if ($d === '') continue;
                    if ($dateFrom !== null && $d < $dateFrom) continue;
                    if ($dateTo !== null && $d > $dateTo) continue;
                    $hitDate = true;
                    break;
                }
                if (!$hitDate) continue;
            }
            if ($qLower !== '') {
                $maskedQMob = WorkActivityController::maskPhone($c['mobile_number'] ?? null) ?? '';
                $haystack = strtolower(
                    $c['agreement_id'] . ' ' . $c['customer_name'] . ' ' . $maskedQMob . ' ' .
                    ($c['current_owner_name'] ?? '') . ' ' . $chain
                );
                if (!str_contains($haystack, $qLower)) {
                    continue;
                }
            }

            $caseRowsAll[] = [
                'case_id' => $cid,
                'agreement_id' => (string)$c['agreement_id'],
                'customer_name' => (string)$c['customer_name'],
                'mobile_number' => WorkActivityController::maskPhone((string)$c['mobile_number']) ?? '',
                'city' => (string)$c['city'],
                'bucket' => (string)$c['bucket'],
                'client_id' => (int)$c['client_id'],
                'client_name' => (string)$c['client_name'],
                'case_status' => (string)$c['case_status'],
                'settlement_status' => (string)$c['settlement_status'],
                'principal_outstanding' => (string)$c['principal_outstanding'],
                'emi_amount' => (string)$c['emi_amount'],
                'owner_count' => count($formattedIntervals),
                'never_assigned' => count($formattedIntervals) === 0,
                'current_owner_id' => $c['current_owner_id'] !== null ? (int)$c['current_owner_id'] : null,
                'current_owner_name' => $c['current_owner_name'] !== null ? (string)$c['current_owner_name'] : null,
                'current_owner_code' => $c['current_owner_code'] !== null ? (string)$c['current_owner_code'] : null,
                'first_assigned_at' => $formattedIntervals[0]['assigned_at'] ?? null,
                'current_assigned_at' => $currentOh['assigned_at'] ?? null,
                'days_with_current_owner' => $currentOh['duration_days'] ?? 0,
                'prior_owners_chain' => $chain,
                'total_paid' => AllocationEngine::paiseToDecimal($paidByCase[$cid] ?? 0),
                'intervals' => $formattedIntervals,
            ];
        }

        $neverAssignedCount = 0;
        $singleOwnerCount = 0;
        $multiOwnerCount = 0;
        $totalIntervals = 0;
        $openIntervals = 0;
        $closedIntervals = 0;
        $totalPosPaise = 0;

        foreach ($caseRowsAll as $r) {
            $totalPosPaise += AllocationEngine::toPaise($r['principal_outstanding']);
            if ($r['owner_count'] === 0) $neverAssignedCount++;
            elseif ($r['owner_count'] === 1) $singleOwnerCount++;
            else $multiOwnerCount++;
            foreach ($r['intervals'] as $iv) {
                $totalIntervals++;
                if ($iv['state'] === 'OPEN') $openIntervals++;
                else $closedIntervals++;
            }
        }

        $ownershipFilter = strtoupper(trim((string)($query['ownership_filter'] ?? 'ALL')));
        $filteredCases = array_values(array_filter($caseRowsAll, static function (array $r) use ($ownershipFilter): bool {
            if ($ownershipFilter === 'NEVER_ASSIGNED') return $r['owner_count'] === 0;
            if ($ownershipFilter === 'SINGLE_OWNER') return $r['owner_count'] === 1;
            if ($ownershipFilter === 'MULTI_OWNER') return $r['owner_count'] >= 2;
            return true;
        }));

        usort($filteredCases, static function (array $a, array $b): int {
            if ($b['owner_count'] !== $a['owner_count']) return $b['owner_count'] <=> $a['owner_count'];
            return AllocationEngine::toPaise($b['principal_outstanding']) <=> AllocationEngine::toPaise($a['principal_outstanding']);
        });

        $filteredIntervals = [];
        foreach ($filteredCases as $r) {
            foreach ($r['intervals'] as $iv) {
                if ($execFilter > 0 && $iv['executive_id'] !== $execFilter) continue;
                if ($assignTypeFilter !== '' && $iv['assignment_type'] !== $assignTypeFilter) continue;
                if ($dateFrom !== null || $dateTo !== null) {
                    $d = self::toIstDate($iv['assigned_at']);
                    if ($d === '') continue;
                    if ($dateFrom !== null && $d < $dateFrom) continue;
                    if ($dateTo !== null && $d > $dateTo) continue;
                }
                $filteredIntervals[] = $iv;
            }
        }
        usort($filteredIntervals, static function (array $a, array $b): int {
            $cmp = strcmp($b['assigned_at'], $a['assigned_at']);
            if ($cmp !== 0) return $cmp;
            return $b['interval_id'] <=> $a['interval_id'];
        });

        $view = strtolower(trim((string)($query['view'] ?? 'cases'))) === 'intervals' ? 'intervals' : 'cases';

        return [
            'view' => $view,
            'summary' => [
                'total_cases' => count($caseRowsAll),
                'never_assigned_cases' => $neverAssignedCount,
                'single_owner_cases' => $singleOwnerCount,
                'multi_owner_cases' => $multiOwnerCount,
                'total_intervals' => $totalIntervals,
                'open_intervals' => $openIntervals,
                'closed_intervals' => $closedIntervals,
                'total_pos' => AllocationEngine::paiseToDecimal($totalPosPaise),
            ],
            'facets' => [
                'cities' => $cities,
                'buckets' => $buckets,
                'executives' => $executives,
            ],
            'case_rows' => $filteredCases,
            'interval_rows' => $filteredIntervals,
        ];
    }

    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $data = self::buildLedgerDataset($pdo, $ctx, $_GET);
        [$page, $perPage, $offset] = Http::pagination();
        $rows = $data['view'] === 'intervals' ? $data['interval_rows'] : $data['case_rows'];
        $total = count($rows);

        Http::success([
            'view' => $data['view'],
            'summary' => $data['summary'],
            'facets' => $data['facets'],
            'rows' => array_slice($rows, $offset, $perPage),
        ], [
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
        ]);
    }

    public static function exportCsv(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $data = self::buildLedgerDataset($pdo, $ctx, $_GET);
        $view = $data['view'];
        $filename = 'mahavtaar_ownership_' . $view . '_' . gmdate('Ymd_His') . '.csv';
        $rows = $view === 'intervals' ? $data['interval_rows'] : $data['case_rows'];

        $pdo->prepare(
            'INSERT INTO export_logs (organization_id, user_id, export_type, filters_json, row_count, file_name, request_id)
             VALUES (:org_id, :uid, :etype, :fjson, :cnt, :fname, :rid)'
        )->execute([
            ':org_id' => $ctx['organization_id'],
            ':uid' => $ctx['user_id'],
            ':etype' => 'OWNERSHIP_LEDGER_' . strtoupper($view),
            ':fjson' => json_encode($_GET, JSON_UNESCAPED_UNICODE),
            ':cnt' => count($rows),
            ':fname' => $filename,
            ':rid' => Http::requestId(),
        ]);

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            isset($_GET['client_id']) && (int)$_GET['client_id'] > 0 ? (int)$_GET['client_id'] : null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'OWNERSHIP_LEDGER_EXPORTED',
            'ownership_ledger',
            $view,
            null,
            ['file_name' => $filename, 'row_count' => count($rows)]
        );

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . $filename . '"');
        $out = fopen('php://output', 'wb');
        fwrite($out, "\xEF\xBB\xBF");

        if ($view === 'intervals') {
            fputcsv($out, [
                'Interval Ref', 'Agreement ID', 'Customer Name', 'Client', 'City', 'Bucket',
                'Executive Name', 'Employee Code', 'Assignment Type', 'Held From (IST)',
                'Held To (IST)', 'Days Held', 'Interval DAC', 'Interval ECS', 'Interval SPECIAL',
                'Interval Total Paid', 'State',
            ]);
            foreach ($rows as $r) {
                fputcsv($out, [
                    $r['interval_ref'], $r['agreement_id'], $r['customer_name'], $r['client_name'], $r['city'], $r['bucket'],
                    $r['executive_name'], $r['employee_code'], $r['assignment_type'], $r['assigned_ist'],
                    $r['released_ist'], $r['duration_days'], $r['interval_dac'], $r['interval_ecs'], $r['interval_special'],
                    $r['interval_total_paid'], $r['state'],
                ]);
            }
        } else {
            fputcsv($out, [
                'Agreement ID', 'Customer Name', 'Mobile Number', 'Client', 'City', 'Bucket',
                'Case Status', 'Settlement Status', 'Owners Count', 'Never Assigned',
                'Current Owner', 'Current Owner Code', 'First Assigned (UTC)', 'Current Since (UTC)',
                'Days With Current Owner', 'Prior Owners Chain', 'Principal Outstanding', 'EMI Amount', 'Total Paid',
            ]);
            foreach ($rows as $r) {
                fputcsv($out, [
                    $r['agreement_id'], $r['customer_name'], $r['mobile_number'], $r['client_name'], $r['city'], $r['bucket'],
                    $r['case_status'], $r['settlement_status'], $r['owner_count'], $r['never_assigned'] ? 'YES' : 'NO',
                    $r['current_owner_name'] ?? 'Unassigned', $r['current_owner_code'] ?? '', $r['first_assigned_at'] ?? '',
                    $r['current_assigned_at'] ?? '', $r['days_with_current_owner'], $r['prior_owners_chain'],
                    $r['principal_outstanding'], $r['emi_amount'], $r['total_paid'],
                ]);
            }
        }
        fclose($out);
        exit;
    }

    public static function buildPivotMasterRows(PDO $pdo, array $ctx, array $query): array
    {
        $orgId = (int)$ctx['organization_id'];
        $where = ['c.organization_id = :org_id'];
        $params = [':org_id' => $orgId];

        $clientId = (int)($query['client_id'] ?? 0);
        if ($clientId > 0) {
            AuthMiddleware::assertClientScope($ctx, $clientId);
            $where[] = 'c.client_id = :cid';
            $params[':cid'] = $clientId;
        }
        $assignmentState = strtoupper(trim((string)($query['assignment_state'] ?? 'ALL')));
        if ($assignmentState === 'ASSIGNED') {
            $where[] = 'c.current_owner_id IS NOT NULL';
        } elseif ($assignmentState === 'UNASSIGNED') {
            $where[] = 'c.current_owner_id IS NULL';
        }
        if (!empty($query['bucket'])) {
            $where[] = 'c.bucket = :bucket';
            $params[':bucket'] = trim((string)$query['bucket']);
        }
        if (!empty($query['city'])) {
            $where[] = 'c.city = :city';
            $params[':city'] = trim((string)$query['city']);
        }
        $execId = (int)($query['executive_id'] ?? 0);
        if ($execId > 0 && $assignmentState === 'ASSIGNED') {
            $where[] = 'c.current_owner_id = :eid';
            $params[':eid'] = $execId;
        }
        $stdFb = trim((string)($query['standard_feedback'] ?? ''));
        if ($stdFb !== '') {
            if ($stdFb === 'NEVER_CALLED') {
                $where[] = '(c.last_standard_feedback IS NULL OR c.last_standard_feedback = "") AND c.last_feedback_at IS NULL';
            } else {
                $where[] = 'c.last_standard_feedback = :std_fb';
                $params[':std_fb'] = $stdFb;
            }
        }
        $ncReason = trim((string)($query['non_contactable_reason'] ?? ''));
        if ($ncReason !== '') {
            $where[] = 'c.last_non_contactable_reason = :nc_reason';
            $params[':nc_reason'] = $ncReason;
        }
        $availFilter = trim((string)($query['availability'] ?? ''));
        if ($availFilter !== '') {
            $where[] = 'c.last_availability = :avail_f';
            $params[':avail_f'] = $availFilter;
        }
        $fbTypeFilter = trim((string)($query['feedback_type'] ?? ''));
        if ($fbTypeFilter !== '') {
            $where[] = 'c.last_feedback_type = :fb_type_f';
            $params[':fb_type_f'] = $fbTypeFilter;
        }
        $ref1Fb = trim((string)($query['ref1_standard_feedback'] ?? ''));
        if ($ref1Fb !== '') {
            if ($ref1Fb === 'NO_FEEDBACK') {
                $where[] = '(c.last_ref1_standard_feedback IS NULL OR c.last_ref1_standard_feedback = "")';
            } else {
                $where[] = 'c.last_ref1_standard_feedback = :ref1_fb';
                $params[':ref1_fb'] = $ref1Fb;
            }
        }
        $ref2Fb = trim((string)($query['ref2_standard_feedback'] ?? ''));
        if ($ref2Fb !== '') {
            if ($ref2Fb === 'NO_FEEDBACK') {
                $where[] = '(c.last_ref2_standard_feedback IS NULL OR c.last_ref2_standard_feedback = "")';
            } else {
                $where[] = 'c.last_ref2_standard_feedback = :ref2_fb';
                $params[':ref2_fb'] = $ref2Fb;
            }
        }

        $whereSql = implode(' AND ', $where);
        $rulesIndex = EmiAnalyticsService::loadRulesIndex($pdo, $orgId);

        $cStmt = $pdo->prepare(
            "SELECT c.*, cl.name AS client_name, u.full_name AS owner_name, u.employee_code AS owner_code,
                    (SELECT COUNT(*) FROM case_ownership_history coh1 WHERE coh1.case_id = c.id) AS owner_count,
                    (SELECT MIN(coh2.assigned_at) FROM case_ownership_history coh2 WHERE coh2.case_id = c.id) AS first_assigned_at,
                    (SELECT coh3.assigned_at FROM case_ownership_history coh3 WHERE coh3.case_id = c.id AND coh3.released_at IS NULL LIMIT 1) AS held_since,
                    (SELECT GROUP_CONCAT(uo.full_name ORDER BY coh4.assigned_at ASC, coh4.id ASC SEPARATOR ' -> ')
                     FROM case_ownership_history coh4 INNER JOIN users uo ON uo.id = coh4.owner_id WHERE coh4.case_id = c.id) AS prior_owners_chain,
                    CASE WHEN EXISTS (
                        SELECT 1 FROM payment_transactions pt_x
                        WHERE pt_x.case_id = c.id
                          AND (pt_x.decision_status = 'PENDING_REVIEW'
                               OR pt_x.attribution_status IN ('EXCEPTION_NO_OWNER','EXCEPTION_AMBIGUOUS','EXCEPTION_NO_TIMESTAMP'))
                    ) THEN 1 ELSE 0 END AS has_open_exception
             FROM cases c
             INNER JOIN clients cl ON cl.id = c.client_id
             LEFT JOIN users u ON u.id = c.current_owner_id
             WHERE {$whereSql}
             ORDER BY c.principal_outstanding DESC, c.agreement_id ASC"
        );
        $cStmt->execute($params);
        $cases = $cStmt->fetchAll();

        $payWhere = [$whereSql, "pt.decision_status = 'PAID'"];
        $payParams = $params;
        if (!empty($query['date_from']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$query['date_from']) === 1) {
            $payWhere[] = "CONVERT_TZ(pt.payment_ts, '+00:00', '+05:30') >= :df";
            $payParams[':df'] = trim((string)$query['date_from']) . ' 00:00:00';
        }
        if (!empty($query['date_to']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$query['date_to']) === 1) {
            $payWhere[] = "CONVERT_TZ(pt.payment_ts, '+00:00', '+05:30') <= :dt";
            $payParams[':dt'] = trim((string)$query['date_to']) . ' 23:59:59';
        }

        $pStmt = $pdo->prepare(
            "SELECT pt.case_id, pt.payment_type, pt.amount, pt.decision_status
             FROM payment_transactions pt
             INNER JOIN cases c ON c.id = pt.case_id
             WHERE " . implode(' AND ', $payWhere)
        );
        $pStmt->execute($payParams);
        $txByCase = [];
        foreach ($pStmt->fetchAll() as $pt) {
            $txByCase[(int)$pt['case_id']][] = $pt;
        }

        $reachComboFilter = strtoupper(trim((string)($query['reachability_combo'] ?? '')));
        $payStateFilter = strtoupper(trim((string)($query['payment_state'] ?? 'ALL')));
        $rows = [];
        foreach ($cases as $c) {
            $combo = EmiAnalyticsService::classifyCaseReachability($c);
            if ($reachComboFilter !== '' && $combo !== $reachComboFilter) continue;
            $isPaid = ((string)$c['case_status'] === 'ALREADY_PAID' || (string)$c['settlement_status'] === 'CONFIRMED_SETTLED');
            $isUnc = !$isPaid && ((string)$c['case_status'] === 'RESTRICTED' || !empty($c['has_open_exception']));
            $payState = $isPaid ? 'PAID' : ($isUnc ? 'UNCLASSIFIED' : 'UNPAID');
            if ($payStateFilter === 'PAID' && !$isPaid) continue;
            if ($payStateFilter === 'UNPAID' && ($isPaid || $isUnc)) continue;
            if (($payStateFilter === 'UNCLASSIFIED' || $payStateFilter === 'PENDING_UNKNOWN') && !$isUnc) continue;

            $eval = EmiAnalyticsService::evaluateCase($c, $txByCase[(int)$c['id']] ?? [], $rulesIndex);
            $posBand = EmiAnalyticsService::getPosBand(AllocationEngine::toPaise((string)$c['principal_outstanding']));
            $emiBand = EmiAnalyticsService::getEmiBand(AllocationEngine::toPaise((string)$c['emi_amount']));
            $ownerCount = (int)$c['owner_count'];

            $rows[] = [
                'agreement_id' => (string)$c['agreement_id'],
                'client_name' => (string)$c['client_name'],
                'customer_name' => (string)$c['customer_name'],
                'mobile_number' => WorkActivityController::maskPhone((string)$c['mobile_number']) ?? '',
                'ref1_name' => (string)($c['ref1_name'] ?? ''),
                'ref1_mobile' => WorkActivityController::maskPhone($c['ref1_mobile'] ?? null) ?? '',
                'ref2_name' => (string)($c['ref2_name'] ?? ''),
                'ref2_mobile' => WorkActivityController::maskPhone($c['ref2_mobile'] ?? null) ?? '',
                'city' => (string)$c['city'],
                'bucket' => (string)$c['bucket'],
                'assignment_status' => $c['current_owner_id'] !== null ? 'ASSIGNED' : 'UNASSIGNED',
                'current_owner_name' => $c['owner_name'] !== null ? (string)$c['owner_name'] : 'Unassigned',
                'current_owner_code' => (string)($c['owner_code'] ?? ''),
                'owner_count' => $ownerCount,
                'never_assigned_flag' => $ownerCount === 0 ? 'YES' : 'NO',
                'first_assigned_date_ist' => self::toIstDate($c['first_assigned_at'] !== null ? (string)$c['first_assigned_at'] : null),
                'current_since_date_ist' => self::toIstDate($c['held_since'] !== null ? (string)$c['held_since'] : null),
                'prior_owners_chain' => (string)($c['prior_owners_chain'] ?? ''),
                'payment_state' => $payState,
                'case_status' => (string)$c['case_status'],
                'settlement_status' => (string)$c['settlement_status'],
                'availability' => (string)($c['last_availability'] ?? ''),
                'standard_feedback' => (string)($c['last_standard_feedback'] ?? ''),
                'non_contactable_reason' => (string)($c['last_non_contactable_reason'] ?? ''),
                'detailed_feedback' => (string)($c['last_feedback_text'] ?? ''),
                'ref1_availability' => (string)($c['last_ref1_availability'] ?? ''),
                'ref1_standard_feedback' => (string)($c['last_ref1_standard_feedback'] ?? ''),
                'ref1_non_contactable_reason' => (string)($c['last_ref1_non_contactable_reason'] ?? ''),
                'ref1_detailed_feedback' => (string)($c['last_ref1_feedback'] ?? ''),
                'ref2_availability' => (string)($c['last_ref2_availability'] ?? ''),
                'ref2_standard_feedback' => (string)($c['last_ref2_standard_feedback'] ?? ''),
                'ref2_non_contactable_reason' => (string)($c['last_ref2_non_contactable_reason'] ?? ''),
                'ref2_detailed_feedback' => (string)($c['last_ref2_feedback'] ?? ''),
                'reachability_combo' => $combo,
                'feedback_type' => (string)($c['last_feedback_type'] ?? ''),
                'last_feedback_ist' => self::toIstDate($c['last_feedback_at'] !== null ? (string)$c['last_feedback_at'] : null),
                'pos_range_band' => str_replace(['₹', '–'], ['', '-'], $posBand['label']),
                'emi_range_band' => str_replace(['₹', '–', '≤'], ['', '-', '<='], $emiBand['label']),
                'emi_amount' => (string)$c['emi_amount'],
                'principal_outstanding' => (string)$c['principal_outstanding'],
                'approximate_foreclosure_amount' => (string)$c['approximate_foreclosure_amount'],
                'dac_paid' => $eval['dac_paid'],
                'ecs_paid' => $eval['ecs_paid'],
                'special_paid' => $eval['special_paid'],
                'total_paid' => $eval['total_paid_amount'],
                'remaining_pos' => $eval['remaining_pos'],
                'remaining_foreclosure' => $eval['remaining_foreclosure'],
                'total_emis' => $eval['total_emis'],
                'qualifies_main_paid' => $eval['qualifies_main_paid'] ? 'YES' : 'NO',
                'qualifies_team_paid' => $eval['qualifies_team_paid'] ? 'YES' : 'NO',
                'qualifies_main_rollback' => $eval['qualifies_main_rollback'] ? 'YES' : 'NO',
                'qualifies_team_rollback' => $eval['qualifies_team_rollback'] ? 'YES' : 'NO',
            ];
        }
        return $rows;
    }

    public static function exportPivotMasterCsv(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $rows = self::buildPivotMasterRows($pdo, $ctx, $_GET);
        $filename = 'mahavtaar_pivot_master_' . gmdate('Ymd_His') . '.csv';

        $pdo->prepare(
            "INSERT INTO export_logs (organization_id, user_id, export_type, filters_json, row_count, file_name, request_id)
             VALUES (:org_id, :uid, 'PIVOT_MASTER_CSV', :fjson, :cnt, :fname, :rid)"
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
            isset($_GET['client_id']) && (int)$_GET['client_id'] > 0 ? (int)$_GET['client_id'] : null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'PIVOT_MASTER_EXPORTED',
            'pivot_export',
            $filename,
            null,
            ['row_count' => count($rows)]
        );

        $headers = [
            'agreement_id', 'client_name', 'customer_name', 'mobile_number',
            'ref1_name', 'ref1_mobile', 'ref2_name', 'ref2_mobile',
            'city', 'bucket',
            'assignment_status', 'current_owner_name', 'current_owner_code', 'owner_count', 'never_assigned_flag',
            'first_assigned_date_ist', 'current_since_date_ist', 'prior_owners_chain',
            'payment_state', 'case_status', 'settlement_status',
            'availability', 'standard_feedback', 'non_contactable_reason', 'detailed_feedback',
            'ref1_availability', 'ref1_standard_feedback', 'ref1_non_contactable_reason', 'ref1_detailed_feedback',
            'ref2_availability', 'ref2_standard_feedback', 'ref2_non_contactable_reason', 'ref2_detailed_feedback',
            'reachability_combo', 'feedback_type', 'last_feedback_ist',
            'pos_range_band', 'emi_range_band',
            'emi_amount', 'principal_outstanding', 'approximate_foreclosure_amount',
            'dac_paid', 'ecs_paid', 'special_paid', 'total_paid', 'remaining_pos', 'remaining_foreclosure',
            'total_emis', 'qualifies_main_paid', 'qualifies_team_paid', 'qualifies_main_rollback', 'qualifies_team_rollback',
        ];

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . $filename . '"');
        $out = fopen('php://output', 'wb');
        fwrite($out, "\xEF\xBB\xBF");
        fputcsv($out, $headers);
        foreach ($rows as $r) {
            $line = [];
            foreach ($headers as $h) {
                $line[] = $r[$h] ?? '';
            }
            fputcsv($out, $line);
        }
        fclose($out);
        exit;
    }

    public static function exportMisWorkbookXlsx(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $orgId = (int)$ctx['organization_id'];
        $query = $_GET;

        $where = ['c.organization_id = :org_id'];
        $params = [':org_id' => $orgId];

        $clientId = (int)($query['client_id'] ?? 0);
        if ($clientId > 0) {
            AuthMiddleware::assertClientScope($ctx, $clientId);
            $where[] = 'c.client_id = :cid';
            $params[':cid'] = $clientId;
        }
        $assignmentState = strtoupper(trim((string)($query['assignment_state'] ?? 'ALL')));
        if ($assignmentState === 'ASSIGNED') {
            $where[] = 'c.current_owner_id IS NOT NULL';
        } elseif ($assignmentState === 'UNASSIGNED') {
            $where[] = 'c.current_owner_id IS NULL';
        }
        if (!empty($query['bucket'])) {
            $where[] = 'c.bucket = :bucket';
            $params[':bucket'] = trim((string)$query['bucket']);
        }
        if (!empty($query['city'])) {
            $where[] = 'c.city = :city';
            $params[':city'] = trim((string)$query['city']);
        }
        $execId = (int)($query['executive_id'] ?? 0);
        if ($execId > 0 && $assignmentState === 'ASSIGNED') {
            $where[] = 'c.current_owner_id = :eid';
            $params[':eid'] = $execId;
        }
        $payState = strtoupper(trim((string)($query['payment_state'] ?? 'ALL')));
        if ($payState === 'PAID') {
            $where[] = "(c.case_status = 'ALREADY_PAID' OR c.settlement_status = 'CONFIRMED_SETTLED')";
        } elseif ($payState === 'UNPAID') {
            $where[] = "c.case_status <> 'ALREADY_PAID' AND c.settlement_status <> 'CONFIRMED_SETTLED' AND c.case_status <> 'RESTRICTED'";
        }

        $whereSql = implode(' AND ', $where);
        $payDateClauses = [];
        $payDateParams = [];
        if (!empty($query['date_from']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$query['date_from']) === 1) {
            $payDateClauses[] = "CONVERT_TZ(pt.payment_ts, '+00:00', '+05:30') >= :df";
            $payDateParams[':df'] = trim((string)$query['date_from']) . ' 00:00:00';
        }
        if (!empty($query['date_to']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$query['date_to']) === 1) {
            $payDateClauses[] = "CONVERT_TZ(pt.payment_ts, '+00:00', '+05:30') <= :dt";
            $payDateParams[':dt'] = trim((string)$query['date_to']) . ' 23:59:59';
        }

        $bundle = EmiAnalyticsService::computeBundle($pdo, $orgId, $whereSql, $params, $payDateClauses, $payDateParams, $query);
        $masterRowsAssoc = self::buildPivotMasterRows($pdo, $ctx, $query);

        $kStmt = $pdo->prepare(
            "SELECT
               SUM(CASE WHEN c.current_owner_id IS NOT NULL THEN 1 ELSE 0 END) AS assigned_cases,
               SUM(CASE WHEN c.current_owner_id IS NULL THEN 1 ELSE 0 END) AS unassigned_cases,
               SUM(CASE WHEN (c.case_status = 'ALREADY_PAID' OR c.settlement_status = 'CONFIRMED_SETTLED') THEN 1 ELSE 0 END) AS paid_cases
             FROM cases c WHERE {$whereSql}"
        );
        $kStmt->execute($params);
        $kRow = $kStmt->fetch() ?: [];
        $bs = $bundle['banking_summary'];
        $totalCases = (int)($bs['total_cases'] ?? 0);
        $paidCases = (int)($kRow['paid_cases'] ?? 0);

        $summaryRows = [
            ['Total Cases', $totalCases, 'Portfolio'],
            ['Assigned Cases', (int)($kRow['assigned_cases'] ?? 0), 'Portfolio'],
            ['Unassigned Cases', (int)($kRow['unassigned_cases'] ?? 0), 'Portfolio'],
            ['Paid Cases', $paidCases, 'Portfolio'],
            ['Unpaid Cases', max(0, $totalCases - $paidCases), 'Portfolio'],
            ['Total POS', $bs['total_pos'], 'Exposure'],
            ['Total Approx Foreclosure', $bs['total_approx_foreclosure'], 'Exposure'],
            ['DAC Collection (Paid)', $bs['dac_collection'], 'Collections (Isolated)'],
            ['ECS Collection (Paid)', $bs['ecs_collection'], 'Collections (Isolated)'],
            ['SPECIAL Collection (Paid)', $bs['special_collection'], 'Collections (Isolated)'],
            ['Total Paid Collection (DAC+ECS+SPECIAL)', $bs['total_paid_collection'], 'Collections (Combined)'],
            ['Remaining POS', $bs['total_remaining_pos'], 'Collections (Combined)'],
            ['Remaining Foreclosure', $bs['total_remaining_foreclosure'], 'Collections (Combined)'],
            ['Total EMIs (Total / EMI)', $bs['total_emis_sum'], 'Resolution'],
            ['Main Paid %', $bs['main_paid_pct'], 'Resolution'],
            ['Team Paid %', $bs['team_paid_pct'], 'Resolution'],
            ['Main Rollback %', $bs['main_rollback_pct'], 'Resolution'],
            ['Team Rollback %', $bs['team_rollback_pct'], 'Resolution'],
        ];

        $cityHeaders = [
            'priority_rank', 'city', 'case_count', 'assigned_cases', 'assigned_pct', 'unassigned_cases',
            'paid_cases', 'unpaid_cases', 'total_pos', 'dac_collection', 'ecs_collection', 'special_collection',
            'total_paid_collection', 'total_remaining_pos', 'total_emis_sum',
            'main_paid_pct', 'team_paid_pct', 'main_rollback_pct', 'team_rollback_pct',
        ];
        $cityRows = [];
        foreach ($bundle['city_performance'] as $c) {
            $row = [];
            foreach ($cityHeaders as $h) $row[] = $c[$h] ?? '';
            $cityRows[] = $row;
        }

        $execHeaders = [
            'employee_code', 'executive_name', 'city', 'assigned_status', 'case_count', 'paid_cases', 'unpaid_cases',
            'total_pos', 'dac_collection', 'ecs_collection', 'special_collection', 'total_paid_collection',
            'total_emis_sum', 'full_emis_count', 'team_paid_pct', 'team_rollback_pct',
            'calls_logged', 'calls_today_ist', 'contactable_pct', 'ptps_logged', 'ptps_converted',
            'ptp_conversion_pct', 'overdue_followups', 'personal_target_name', 'personal_target_pos',
            'personal_needed_pos', 'personal_drr',
        ];
        $execRows = [];
        foreach ($bundle['team_performance'] as $e) {
            $pt = $e['personal_target_evaluations'][0] ?? null;
            $execRows[] = [
                $e['employee_code'], $e['executive_name'], $e['city'] ?? '',
                !empty($e['is_assigned']) ? 'ASSIGNED' : 'UNASSIGNED',
                $e['case_count'], $e['paid_cases'], $e['unpaid_cases'],
                $e['total_pos'], $e['dac_collection'], $e['ecs_collection'], $e['special_collection'],
                $e['total_paid_collection'], $e['total_emis_sum'], $e['full_emis_count'],
                $e['team_paid_pct'], $e['team_rollback_pct'],
                $e['calls_logged'] ?? 0, $e['calls_today_ist'] ?? 0, $e['contactable_pct'] ?? '0.00',
                $e['ptps_logged'] ?? 0, $e['ptps_converted'] ?? 0, $e['ptp_conversion_pct'] ?? '0.00',
                $e['overdue_followups'] ?? 0,
                $pt['target_name'] ?? '', $pt['target_pos'] ?? '', $pt['team_needed_pos'] ?? '', $pt['team_drr'] ?? '',
            ];
        }

        $fbHeaders = [
            'dimension', 'category_key', 'label', 'case_count', 'case_pct',
            'total_pos', 'pos_pct', 'paid_cases', 'paid_pos', 'unpaid_cases', 'unpaid_pos',
        ];
        $fbRows = [];
        $fa = $bundle['feedback_analytics'];
        $fbDims = [
            'Main Feedback' => $fa['by_main_standard'] ?? [],
            'REF 1 Feedback' => $fa['by_ref1_standard'] ?? [],
            'REF 2 Feedback' => $fa['by_ref2_standard'] ?? [],
            'Reachability Combo' => $fa['by_reachability_combo'] ?? [],
            'Non Contactable Reasons' => $fa['by_non_contactable_reason'] ?? [],
            'Action Type' => $fa['by_feedback_type'] ?? [],
            'Availability' => $fa['by_availability'] ?? [],
        ];
        foreach ($fbDims as $dimLabel => $list) {
            foreach ($list as $r) {
                $fbRows[] = [
                    $dimLabel, $r['category_key'], $r['label'], $r['case_count'], $r['case_pct'],
                    $r['total_pos'], $r['pos_pct'], $r['paid_cases'], $r['paid_pos'], $r['unpaid_cases'], $r['unpaid_pos'],
                ];
            }
        }

        $masterHeaders = [
            'agreement_id', 'client_name', 'customer_name', 'mobile_number',
            'ref1_name', 'ref1_mobile', 'ref2_name', 'ref2_mobile',
            'city', 'bucket',
            'assignment_status', 'current_owner_name', 'current_owner_code', 'owner_count', 'never_assigned_flag',
            'first_assigned_date_ist', 'current_since_date_ist', 'prior_owners_chain',
            'payment_state', 'case_status', 'settlement_status',
            'availability', 'standard_feedback', 'non_contactable_reason', 'detailed_feedback',
            'ref1_availability', 'ref1_standard_feedback', 'ref1_non_contactable_reason', 'ref1_detailed_feedback',
            'ref2_availability', 'ref2_standard_feedback', 'ref2_non_contactable_reason', 'ref2_detailed_feedback',
            'reachability_combo', 'feedback_type', 'last_feedback_ist',
            'pos_range_band', 'emi_range_band',
            'emi_amount', 'principal_outstanding', 'approximate_foreclosure_amount',
            'dac_paid', 'ecs_paid', 'special_paid', 'total_paid', 'remaining_pos', 'remaining_foreclosure',
            'total_emis', 'qualifies_main_paid', 'qualifies_team_paid', 'qualifies_main_rollback', 'qualifies_team_rollback',
        ];
        $masterRows = [];
        foreach ($masterRowsAssoc as $mr) {
            $line = [];
            foreach ($masterHeaders as $h) $line[] = $mr[$h] ?? '';
            $masterRows[] = $line;
        }

        $binary = SimpleXlsxBuilder::buildBinary([
            ['name' => 'Summary & KPIs', 'headers' => ['metric', 'value', 'category'], 'rows' => $summaryRows],
            ['name' => 'City Performance', 'headers' => $cityHeaders, 'rows' => $cityRows],
            ['name' => 'Executive Scorecard', 'headers' => $execHeaders, 'rows' => $execRows],
            ['name' => 'Feedback Categories', 'headers' => $fbHeaders, 'rows' => $fbRows],
            ['name' => 'Master Case Data', 'headers' => $masterHeaders, 'rows' => $masterRows],
        ]);

        $filename = 'mahavtaar_mis_workbook_' . gmdate('Y-m-d') . '.xlsx';
        $pdo->prepare(
            "INSERT INTO export_logs (organization_id, user_id, export_type, filters_json, row_count, file_name, request_id)
             VALUES (:org_id, :uid, 'MIS_WORKBOOK_XLSX', :fjson, :cnt, :fname, :rid)"
        )->execute([
            ':org_id' => $orgId,
            ':uid' => $ctx['user_id'],
            ':fjson' => json_encode($query, JSON_UNESCAPED_UNICODE),
            ':cnt' => count($masterRows),
            ':fname' => $filename,
            ':rid' => Http::requestId(),
        ]);

        AuditService::log(
            $pdo,
            $orgId,
            $clientId > 0 ? $clientId : null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'MIS_WORKBOOK_XLSX_EXPORTED',
            'mis_workbook',
            $filename,
            null,
            ['master_rows' => count($masterRows), 'city_rows' => count($cityRows), 'exec_rows' => count($execRows)]
        );

        header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        header('Content-Disposition: attachment; filename="' . $filename . '"');
        header('Content-Length: ' . strlen($binary));
        echo $binary;
        exit;
    }
}
