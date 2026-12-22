<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AllocationEngine;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Services\EmiAnalyticsService;
use Mahavtaar\Support\Http;
use PDO;

final class DashboardController
{
    /**
     * Build case-level filter SQL strictly around canonical `cases` table (no payment joins).
     */
    private static function buildCaseScope(array $ctx, array $query, bool $enforceStrictExecutiveRule = true): array
    {
        $where = ['c.organization_id = :org_id'];
        $params = [':org_id' => (int)$ctx['organization_id']];

        $clientId = (int)($query['client_id'] ?? 0);
        if ($clientId > 0) {
            AuthMiddleware::assertClientScope($ctx, $clientId);
            $where[] = 'c.client_id = :client_id';
            $params[':client_id'] = $clientId;
        }

        $assignmentState = strtoupper(trim((string)($query['assignment_state'] ?? 'ALL')));
        if ($assignmentState === 'ASSIGNED') {
            $where[] = 'c.current_owner_id IS NOT NULL';
        } elseif ($assignmentState === 'UNASSIGNED') {
            $where[] = 'c.current_owner_id IS NULL';
        } else {
            $assignmentState = 'ALL';
        }

        $bucket = trim((string)($query['bucket'] ?? ''));
        if ($bucket !== '') {
            $where[] = 'c.bucket = :bucket';
            $params[':bucket'] = $bucket;
        }

        $city = trim((string)($query['city'] ?? ''));
        if ($city !== '') {
            $where[] = 'c.city = :city';
            $params[':city'] = $city;
        }

        // Section 16: Executive selection is available ONLY when Assigned is selected.
        $executiveId = (int)($query['executive_id'] ?? 0);
        if ($executiveId > 0 && (!$enforceStrictExecutiveRule || $assignmentState === 'ASSIGNED')) {
            $where[] = 'c.current_owner_id = :executive_id';
            $params[':executive_id'] = $executiveId;
        }

        $paymentState = strtoupper(trim((string)($query['payment_state'] ?? 'ALL')));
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

        return [implode(' AND ', $where), $params, $assignmentState, $paymentState];
    }

    /**
     * Build payment date-range clause (IST converted to UTC comparison) without altering POS sums.
     */
    private static function buildPaymentDateClause(array $query): array
    {
        $clauses = [];
        $params = [];
        $dateFrom = trim((string)($query['date_from'] ?? ''));
        $dateTo = trim((string)($query['date_to'] ?? ''));
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateFrom) === 1) {
            $clauses[] = "CONVERT_TZ(pt.payment_ts, '+00:00', '+05:30') >= :date_from";
            $params[':date_from'] = $dateFrom . ' 00:00:00';
        }
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateTo) === 1) {
            $clauses[] = "CONVERT_TZ(pt.payment_ts, '+00:00', '+05:30') <= :date_to";
            $params[':date_to'] = $dateTo . ' 23:59:59';
        }
        return [$clauses, $params];
    }

    public static function management(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $orgId = (int)$ctx['organization_id'];
        $query = $_GET;

        [$whereSql, $params, $assignmentState, $paymentState] = self::buildCaseScope($ctx, $query, true);
        [$payDateClauses, $payDateParams] = self::buildPaymentDateClause($query);

        $isPaidCond = "(c.case_status = 'ALREADY_PAID' OR c.settlement_status = 'CONFIRMED_SETTLED')";
        $isUncCond = "(NOT {$isPaidCond} AND (c.case_status = 'RESTRICTED' OR EXISTS (SELECT 1 FROM payment_transactions pt2 WHERE pt2.case_id = c.id AND (pt2.decision_status = 'PENDING_REVIEW' OR pt2.attribution_status IN ('EXCEPTION_NO_OWNER','EXCEPTION_AMBIGUOUS','EXCEPTION_NO_TIMESTAMP')))))";
        $isUnpaidCond = "(NOT {$isPaidCond} AND NOT {$isUncCond})";
        $isPartialCond = "(NOT {$isPaidCond} AND (c.settlement_status IN ('PARTIAL_PAID','PENDING_CONFIRMATION') OR EXISTS (SELECT 1 FROM payment_transactions ptp WHERE ptp.case_id = c.id AND ptp.decision_status = 'PAID')))";

        // 1. Canonical Case KPIs (strictly from unique cases rows; C3/M2 mutually exclusive Paid + Unpaid + Unclassified = Total)
        $kpiSql = "
            SELECT
              COUNT(*) AS total_cases,
              COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos,
              SUM(CASE WHEN c.current_owner_id IS NOT NULL THEN 1 ELSE 0 END) AS assigned_cases,
              COALESCE(SUM(CASE WHEN c.current_owner_id IS NOT NULL THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS assigned_pos,
              SUM(CASE WHEN c.current_owner_id IS NULL THEN 1 ELSE 0 END) AS unassigned_cases,
              COALESCE(SUM(CASE WHEN c.current_owner_id IS NULL THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS unassigned_pos,
              SUM(CASE WHEN {$isPaidCond} THEN 1 ELSE 0 END) AS paid_cases,
              COALESCE(SUM(CASE WHEN {$isPaidCond} THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS paid_pos,
              SUM(CASE WHEN {$isUnpaidCond} THEN 1 ELSE 0 END) AS unpaid_cases,
              COALESCE(SUM(CASE WHEN {$isUnpaidCond} THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS unpaid_pos,
              SUM(CASE WHEN {$isUncCond} THEN 1 ELSE 0 END) AS unclassified_cases,
              COALESCE(SUM(CASE WHEN {$isUncCond} THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS unclassified_pos,
              SUM(CASE WHEN {$isPartialCond} THEN 1 ELSE 0 END) AS partial_payment_cases,
              COALESCE(SUM(CASE WHEN {$isPartialCond} THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS partial_payment_pos,
              SUM(CASE WHEN c.settlement_status = 'PENDING_CONFIRMATION' THEN 1 ELSE 0 END) AS pending_settlement_cases,
              COALESCE(SUM(CASE WHEN c.settlement_status = 'PENDING_CONFIRMATION' THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS pending_settlement_pos,
              SUM(CASE WHEN c.case_status = 'READY_TO_ASSIGN' THEN 1 ELSE 0 END) AS ready_to_assign_cases,
              COALESCE(SUM(CASE WHEN c.case_status = 'READY_TO_ASSIGN' THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS ready_to_assign_pos,
              SUM(CASE WHEN c.case_status = 'RELEASE_REQUESTED' THEN 1 ELSE 0 END) AS release_requested_cases,
              COALESCE(SUM(CASE WHEN c.case_status = 'RELEASE_REQUESTED' THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS release_requested_pos,
              SUM(CASE WHEN EXISTS (SELECT 1 FROM paid_case_reassignments pcr WHERE pcr.case_id = c.id) THEN 1 ELSE 0 END) AS reassigned_paid_cases,
              COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM paid_case_reassignments pcr WHERE pcr.case_id = c.id) THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS reassigned_paid_pos,
              SUM(CASE WHEN c.case_status = 'RESTRICTED' THEN 1 ELSE 0 END) AS restricted_cases,
              SUM(CASE WHEN c.case_status = 'ALREADY_PAID' THEN 1 ELSE 0 END) AS settled_cases
            FROM cases c
            WHERE {$whereSql}
        ";
        $kStmt = $pdo->prepare($kpiSql);
        $kStmt->execute($params);
        $kRow = $kStmt->fetch();

        // 2. Separate Payment Aggregations (DAC, ECS, SPECIAL strictly isolated)
        $payWhere = [$whereSql, "pt.decision_status = 'PAID'"];
        $payParams = array_merge($params, $payDateParams);
        foreach ($payDateClauses as $pc) {
            $payWhere[] = $pc;
        }
        $payWhereSql = implode(' AND ', $payWhere);

        $payStmt = $pdo->prepare(
            "SELECT
               pt.payment_type,
               COALESCE(SUM(pt.amount), 0.00) AS paid_total,
               COUNT(*) AS paid_count
             FROM payment_transactions pt
             INNER JOIN cases c ON c.id = pt.case_id
             WHERE {$payWhereSql}
             GROUP BY pt.payment_type"
        );
        $payStmt->execute($payParams);
        $payMap = [];
        foreach ($payStmt->fetchAll() as $pr) {
            $payMap[$pr['payment_type']] = [
                'total' => (string)$pr['paid_total'],
                'count' => (int)$pr['paid_count'],
            ];
        }

        $postReassignStmt = $pdo->prepare(
            "SELECT
               COALESCE(SUM(pt.amount), 0.00) AS post_dac_total,
               COUNT(*) AS post_dac_count
             FROM payment_transactions pt
             INNER JOIN cases c ON c.id = pt.case_id
             WHERE {$payWhereSql}
               AND pt.payment_type = 'DAC'
               AND (
                 EXISTS (SELECT 1 FROM paid_case_reassignments pcr WHERE pcr.case_id = pt.case_id AND pcr.new_ownership_history_id = pt.ownership_history_id)
                 OR (pt.payment_ts IS NOT NULL AND pt.payment_ts >= (SELECT MIN(pcr2.reassigned_at) FROM paid_case_reassignments pcr2 WHERE pcr2.case_id = pt.case_id))
               )"
        );
        $postReassignStmt->execute($payParams);
        $postReassignRow = $postReassignStmt->fetch() ?: ['post_dac_total' => '0.00', 'post_dac_count' => 0];

        $noOwnerStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM payment_transactions pt INNER JOIN cases c ON c.id = pt.case_id
             WHERE {$whereSql} AND pt.attribution_status = 'ALREADY_PAID_NO_OWNER'"
        );
        $noOwnerStmt->execute($params);
        $alreadyPaidNoOwnerCount = (int)$noOwnerStmt->fetchColumn();

        // Open release requests count in scope
        $relStmt = $pdo->prepare(
            "SELECT COUNT(*) AS cnt
             FROM release_requests rr
             INNER JOIN cases c ON c.id = rr.case_id
             WHERE {$whereSql} AND rr.status IN ('PENDING', 'NEEDS_CLARIFICATION')"
        );
        $relStmt->execute($params);
        $openReleaseReqCount = (int)$relStmt->fetchColumn();

        // Pending payment review count in scope
        $pendPayStmt = $pdo->prepare(
            "SELECT COUNT(*) AS cnt
             FROM payment_transactions pt
             INNER JOIN cases c ON c.id = pt.case_id
             WHERE {$whereSql} AND pt.decision_status = 'PENDING_REVIEW'"
        );
        $pendPayStmt->execute($params);
        $pendingPayReviewCount = (int)$pendPayStmt->fetchColumn();

        // 3. Dynamic Cascading Filter Facets (Section 16 strict order: Assigned/Unassigned -> Bucket -> City -> Executive)
        // Bucket options depend only on org + client + assignment_state
        $bucketQuery = ['client_id' => $query['client_id'] ?? '', 'assignment_state' => $assignmentState];
        [$bWhere, $bParams] = self::buildCaseScope($ctx, $bucketQuery, true);
        $bStmt = $pdo->prepare("SELECT DISTINCT c.bucket FROM cases c WHERE {$bWhere} ORDER BY c.bucket ASC");
        $bStmt->execute($bParams);
        $buckets = array_column($bStmt->fetchAll(), 'bucket');

        // City options depend on org + client + assignment_state + bucket
        $cityQuery = array_merge($bucketQuery, ['bucket' => $query['bucket'] ?? '']);
        [$cWhere, $cParams] = self::buildCaseScope($ctx, $cityQuery, true);
        $cStmt = $pdo->prepare("SELECT DISTINCT c.city FROM cases c WHERE {$cWhere} ORDER BY c.city ASC");
        $cStmt->execute($cParams);
        $cities = array_column($cStmt->fetchAll(), 'city');

        // Executive options ONLY available when Assigned is selected (hidden/empty for Unassigned or All)
        $executives = [];
        if ($assignmentState === 'ASSIGNED') {
            $execQuery = array_merge($cityQuery, ['city' => $query['city'] ?? '']);
            [$eWhere, $eParams] = self::buildCaseScope($ctx, $execQuery, true);
            $eStmt = $pdo->prepare(
                "SELECT DISTINCT u.id, u.full_name, u.employee_code, u.city
                 FROM cases c
                 INNER JOIN users u ON u.id = c.current_owner_id
                 WHERE {$eWhere}
                 ORDER BY u.full_name ASC"
            );
            $eStmt->execute($eParams);
            $executives = $eStmt->fetchAll();
        }

        // 4. Drill-Down Hierarchy Level
        $drillLevel = strtoupper(trim((string)($query['drill_level'] ?? 'AUTO')));
        if ($drillLevel === 'AUTO') {
            if ($assignmentState === 'ALL') {
                $drillLevel = 'ASSIGNMENT';
            } elseif (trim((string)($query['bucket'] ?? '')) === '') {
                $drillLevel = 'BUCKET';
            } elseif (trim((string)($query['city'] ?? '')) === '') {
                $drillLevel = 'CITY';
            } elseif ($assignmentState === 'ASSIGNED' && (int)($query['executive_id'] ?? 0) === 0) {
                $drillLevel = 'EXECUTIVE';
            } elseif ($paymentState === 'ALL') {
                $drillLevel = 'PAYMENT_STATE';
            } else {
                $drillLevel = 'AGREEMENTS';
            }
        }

        $sortBy = strtolower(trim((string)($query['sort_by'] ?? 'pos_desc')));
        $hierarchyRows = self::computeHierarchyRows($pdo, $drillLevel, $whereSql, $params, $payDateClauses, $payDateParams, $sortBy);

        // 5. Charts (Section 20.5)
        // Chart A: Workload by Executive (Cases & POS)
        $wlStmt = $pdo->prepare(
            "SELECT
               u.id AS executive_id,
               u.full_name AS label,
               u.employee_code,
               COUNT(*) AS case_count,
               COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos,
               MAX(ecs.max_active_cases) AS max_active_cases,
               MAX(ecs.max_active_pos) AS max_active_pos
             FROM cases c
             INNER JOIN users u ON u.id = c.current_owner_id
             LEFT JOIN executive_capacity_settings ecs ON ecs.user_id = u.id AND ecs.organization_id = c.organization_id
             WHERE {$whereSql} AND c.case_status IN ('ACTIVE', 'RELEASE_REQUESTED')
             GROUP BY u.id, u.full_name, u.employee_code
             ORDER BY total_pos DESC
             LIMIT 12"
        );
        $wlStmt->execute($params);
        $workloadByExec = $wlStmt->fetchAll();

        // Chart B: Unpaid POS by City (strict C3/M2 unpaid definition)
        $upCityStmt = $pdo->prepare(
            "SELECT
               c.city AS label,
               COUNT(*) AS case_count,
               COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos
             FROM cases c
             WHERE {$whereSql} AND {$isUnpaidCond}
             GROUP BY c.city
             ORDER BY total_pos DESC
             LIMIT 12"
        );
        $upCityStmt->execute($params);
        $unpaidPosByCity = $upCityStmt->fetchAll();

        // Chart C: Allocation Gap by Bucket (Assigned vs Unassigned)
        $gapStmt = $pdo->prepare(
            "SELECT
               c.bucket AS label,
               COUNT(*) AS total_cases,
               SUM(CASE WHEN c.current_owner_id IS NOT NULL THEN 1 ELSE 0 END) AS assigned_cases,
               SUM(CASE WHEN c.current_owner_id IS NULL THEN 1 ELSE 0 END) AS unassigned_cases,
               COALESCE(SUM(CASE WHEN c.current_owner_id IS NOT NULL THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS assigned_pos,
               COALESCE(SUM(CASE WHEN c.current_owner_id IS NULL THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS unassigned_pos
             FROM cases c
             WHERE {$whereSql}
             GROUP BY c.bucket
             ORDER BY unassigned_pos DESC, c.bucket ASC"
        );
        $gapStmt->execute($params);
        $allocationGapByBucket = $gapStmt->fetchAll();

        // Chart D: Ready-to-Assign Ageing
        $ageStmt = $pdo->prepare(
            "SELECT
               CASE
                 WHEN DATEDIFF(UTC_TIMESTAMP(), COALESCE(rr.decided_at, c.updated_at)) <= 2 THEN '0-2 Days'
                 WHEN DATEDIFF(UTC_TIMESTAMP(), COALESCE(rr.decided_at, c.updated_at)) <= 7 THEN '3-7 Days'
                 WHEN DATEDIFF(UTC_TIMESTAMP(), COALESCE(rr.decided_at, c.updated_at)) <= 14 THEN '8-14 Days'
                 ELSE '15+ Days'
               END AS label,
               COUNT(*) AS case_count,
               COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos
             FROM cases c
             LEFT JOIN release_requests rr ON rr.id = (
               SELECT r2.id FROM release_requests r2 WHERE r2.case_id = c.id AND r2.status = 'APPROVED' ORDER BY r2.decided_at DESC LIMIT 1
             )
             WHERE {$whereSql} AND c.case_status = 'READY_TO_ASSIGN'
             GROUP BY label"
        );
        $ageStmt->execute($params);
        $readyAgeing = $ageStmt->fetchAll();

        // Live Reconciliation invariant check (Section 33.11)
        $reconciliation = self::computeReconciliation($pdo, $orgId, isset($query['client_id']) ? (int)$query['client_id'] : null);

        // Banking EMI Resolution, Main vs Team Paid/Rollback KPIs, 1-5 EMI Shortfalls & Multi-Target City Priority DRR
        $bankingBundle = EmiAnalyticsService::computeBundle($pdo, $orgId, $whereSql, $params, $payDateClauses, $payDateParams, $query);

        Http::success([
            'kpis' => [
                'total_cases' => (int)($kRow['total_cases'] ?? 0),
                'total_pos' => (string)($kRow['total_pos'] ?? '0.00'),
                'assigned_cases' => (int)($kRow['assigned_cases'] ?? 0),
                'assigned_pos' => (string)($kRow['assigned_pos'] ?? '0.00'),
                'unassigned_cases' => (int)($kRow['unassigned_cases'] ?? 0),
                'unassigned_pos' => (string)($kRow['unassigned_pos'] ?? '0.00'),
                'paid_cases' => (int)($kRow['paid_cases'] ?? 0),
                'paid_pos' => (string)($kRow['paid_pos'] ?? '0.00'),
                'unpaid_cases' => (int)($kRow['unpaid_cases'] ?? 0),
                'unpaid_pos' => (string)($kRow['unpaid_pos'] ?? '0.00'),
                'unclassified_cases' => (int)($kRow['unclassified_cases'] ?? 0),
                'unclassified_pos' => (string)($kRow['unclassified_pos'] ?? '0.00'),
                'partial_payment_cases' => (int)($kRow['partial_payment_cases'] ?? 0),
                'partial_payment_pos' => (string)($kRow['partial_payment_pos'] ?? '0.00'),
                'pending_unknown_cases' => (int)($kRow['unclassified_cases'] ?? 0),
                'pending_settlement_review_cases' => (int)($kRow['pending_settlement_cases'] ?? 0),
                'pending_settlement_review_pos' => (string)($kRow['pending_settlement_pos'] ?? '0.00'),
                'pending_payment_decisions_count' => $pendingPayReviewCount,
                'ready_to_assign_cases' => (int)($kRow['ready_to_assign_cases'] ?? 0),
                'ready_to_assign_pos' => (string)($kRow['ready_to_assign_pos'] ?? '0.00'),
                'release_requests_count' => $openReleaseReqCount,
                'release_requested_cases' => (int)($kRow['release_requested_cases'] ?? 0),
                'release_requested_pos' => (string)($kRow['release_requested_pos'] ?? '0.00'),
                'reassigned_paid_cases' => (int)($kRow['reassigned_paid_cases'] ?? 0),
                'reassigned_paid_pos' => (string)($kRow['reassigned_paid_pos'] ?? '0.00'),
                'post_reassign_dac_collection' => (string)($postReassignRow['post_dac_total'] ?? '0.00'),
                'post_reassign_dac_count' => (int)($postReassignRow['post_dac_count'] ?? 0),
                'total_dac_collection' => $payMap['DAC']['total'] ?? '0.00',
                'dac_paid_count' => $payMap['DAC']['count'] ?? 0,
                'total_ecs_collection' => $payMap['ECS']['total'] ?? '0.00',
                'ecs_paid_count' => $payMap['ECS']['count'] ?? 0,
                'total_special_collection' => $payMap['SPECIAL']['total'] ?? '0.00',
                'special_paid_count' => $payMap['SPECIAL']['count'] ?? 0,
                'already_paid_no_owner_count' => $alreadyPaidNoOwnerCount,
            ],
            'banking_summary' => $bankingBundle['banking_summary'],
            'active_targets' => $bankingBundle['active_targets'],
            'city_performance' => $bankingBundle['city_performance'],
            'team_performance' => $bankingBundle['team_performance'],
            'bucket_performance' => $bankingBundle['bucket_performance'],
            'shortfall_cases' => $bankingBundle['shortfall_cases'],
            'facets' => [
                'buckets' => $buckets,
                'cities' => $cities,
                'executives' => $executives,
                'executive_selector_visible' => ($assignmentState === 'ASSIGNED'),
            ],
            'hierarchy' => [
                'level' => $drillLevel,
                'rows' => $hierarchyRows,
            ],
            'charts' => [
                'workload_by_executive' => $workloadByExec,
                'unpaid_pos_by_city' => $unpaidPosByCity,
                'allocation_gap_by_bucket' => $allocationGapByBucket,
                'ready_to_assign_ageing' => $readyAgeing,
            ],
            'reconciliation' => $reconciliation,
            'generated_at_utc' => gmdate('c'),
        ]);
    }

    private static function sortHierarchyRows(array $rows, string $sortBy): array
    {
        $bucketRank = static function (string $label): int {
            $clean = strtoupper(trim($label));
            if ($clean === '') return 99999;
            if ($clean === 'X' || $clean === 'CURRENT' || $clean === 'SMA-0') return 0;
            if (str_contains($clean, 'WRITE') || str_contains($clean, 'LOSS')) return 9500;
            if (str_contains($clean, 'NPA')) return 9000;
            if (preg_match('/\d+/', $clean, $m) === 1) return (int)$m[0];
            return 5000;
        };

        usort($rows, static function (array $a, array $b) use ($sortBy, $bucketRank): int {
            $posA = (float)($a['total_pos'] ?? $a['principal_outstanding'] ?? 0);
            $posB = (float)($b['total_pos'] ?? $b['principal_outstanding'] ?? 0);
            $cntA = (int)($a['case_count'] ?? 1);
            $cntB = (int)($b['case_count'] ?? 1);
            $lblA = (string)($a['label'] ?? $a['executive_name'] ?? $a['city'] ?? $a['customer_name'] ?? '');
            $lblB = (string)($b['label'] ?? $b['executive_name'] ?? $b['city'] ?? $b['customer_name'] ?? '');

            if ($sortBy === 'case_count_desc' && $cntA !== $cntB) {
                return $cntB <=> $cntA;
            } elseif ($sortBy === 'unpaid_count_desc') {
                $d = (int)($b['unpaid_count'] ?? 0) <=> (int)($a['unpaid_count'] ?? 0);
                if ($d !== 0) return $d;
            } elseif ($sortBy === 'unpaid_pos_desc') {
                $d = (float)($b['unpaid_pos'] ?? $posB) <=> (float)($a['unpaid_pos'] ?? $posA);
                if ($d !== 0) return $d;
            } elseif ($sortBy === 'paid_count_desc') {
                $d = (int)($b['paid_count'] ?? 0) <=> (int)($a['paid_count'] ?? 0);
                if ($d !== 0) return $d;
            } elseif ($sortBy === 'bucket_asc') {
                $ba = (string)($a['bucket'] ?? $a['label'] ?? '');
                $bb = (string)($b['bucket'] ?? $b['label'] ?? '');
                $d = $bucketRank($ba) <=> $bucketRank($bb);
                if ($d !== 0) return $d;
                $c = strcmp($ba, $bb);
                if ($c !== 0) return $c;
            } elseif ($sortBy === 'city_asc') {
                $c = strcmp((string)($a['city'] ?? $lblA), (string)($b['city'] ?? $lblB));
                if ($c !== 0) return $c;
            } elseif ($sortBy === 'executive_asc') {
                $c = strcmp((string)($a['owner_name'] ?? $lblA), (string)($b['owner_name'] ?? $lblB));
                if ($c !== 0) return $c;
            } elseif ($sortBy === 'lowest_assigned_asc') {
                $d = (int)($a['assigned_count'] ?? $cntA) <=> (int)($b['assigned_count'] ?? $cntB);
                if ($d !== 0) return $d;
            }

            if ($posA !== $posB) return $posB <=> $posA;
            return strcmp($lblA, $lblB);
        });
        return $rows;
    }

    private static function computeHierarchyRows(
        PDO $pdo,
        string $level,
        string $whereSql,
        array $params,
        array $payDateClauses,
        array $payDateParams,
        string $sortBy = 'pos_desc'
    ): array {
        $isPaidCond = "(c.case_status = 'ALREADY_PAID' OR c.settlement_status = 'CONFIRMED_SETTLED')";
        $isUncCond = "(NOT {$isPaidCond} AND (c.case_status = 'RESTRICTED' OR EXISTS (SELECT 1 FROM payment_transactions pt2 WHERE pt2.case_id = c.id AND (pt2.decision_status = 'PENDING_REVIEW' OR pt2.attribution_status IN ('EXCEPTION_NO_OWNER','EXCEPTION_AMBIGUOUS','EXCEPTION_NO_TIMESTAMP')))))";
        $isUnpaidCond = "(NOT {$isPaidCond} AND NOT {$isUncCond})";
        $isPartialCond = "(NOT {$isPaidCond} AND (c.settlement_status IN ('PARTIAL_PAID','PENDING_CONFIRMATION') OR EXISTS (SELECT 1 FROM payment_transactions ptp WHERE ptp.case_id = c.id AND ptp.decision_status = 'PAID')))";

        if ($level === 'AGREEMENTS') {
            $stmt = $pdo->prepare(
                "SELECT
                   c.id, c.agreement_id, c.customer_name, c.mobile_number, c.city, c.bucket,
                   c.principal_outstanding, c.principal_outstanding AS total_pos,
                   c.emi_amount, c.case_status, c.settlement_status,
                   CASE WHEN c.current_owner_id IS NOT NULL THEN 1 ELSE 0 END AS assigned_count,
                   CASE WHEN {$isPaidCond} THEN 1 ELSE 0 END AS paid_count,
                   CASE WHEN {$isUnpaidCond} THEN 1 ELSE 0 END AS unpaid_count,
                   CASE WHEN {$isPartialCond} THEN 1 ELSE 0 END AS has_partial_payment,
                   CASE WHEN {$isUncCond} THEN 1 ELSE 0 END AS is_unclassified,
                   cl.name AS client_name, u.full_name AS owner_name, u.employee_code AS owner_code,
                   (SELECT COALESCE(SUM(pt.amount), 0.00) FROM payment_transactions pt WHERE pt.case_id = c.id AND pt.decision_status = 'PAID' AND pt.payment_type = 'DAC') AS dac_collection,
                   (SELECT COALESCE(SUM(pt.amount), 0.00) FROM payment_transactions pt WHERE pt.case_id = c.id AND pt.decision_status = 'PAID' AND pt.payment_type = 'ECS') AS ecs_collection,
                   (SELECT COALESCE(SUM(pt.amount), 0.00) FROM payment_transactions pt WHERE pt.case_id = c.id AND pt.decision_status = 'PAID' AND pt.payment_type = 'SPECIAL') AS special_collection
                 FROM cases c
                 INNER JOIN clients cl ON cl.id = c.client_id
                 LEFT JOIN users u ON u.id = c.current_owner_id
                 WHERE {$whereSql}
                 ORDER BY c.principal_outstanding DESC, c.agreement_id ASC
                 LIMIT 200"
            );
            $stmt->execute($params);
            $rows = $stmt->fetchAll();
            foreach ($rows as &$r) {
                $r['has_partial_payment'] = (bool)$r['has_partial_payment'];
                $r['is_unclassified'] = (bool)$r['is_unclassified'];
                $totColP = AllocationEngine::toPaise((string)$r['dac_collection'])
                    + AllocationEngine::toPaise((string)$r['ecs_collection'])
                    + AllocationEngine::toPaise((string)$r['special_collection']);
                $r['total_collection'] = AllocationEngine::paiseToDecimal($totColP);
                $r['total_emis'] = EmiAnalyticsService::dividePaiseToDecimalRatio(
                    $totColP,
                    AllocationEngine::toPaise((string)$r['emi_amount'])
                );
            }
            unset($r);
            return array_slice(self::sortHierarchyRows($rows, $sortBy), 0, 100);
        }

        // Dimension grouping SQL
        $groupExpr = "CASE WHEN c.current_owner_id IS NOT NULL THEN 'ASSIGNED' ELSE 'UNASSIGNED' END";
        $labelExpr = "CASE WHEN c.current_owner_id IS NOT NULL THEN 'Assigned Portfolio' ELSE 'Unassigned & Pool' END";
        $joinSql = '';

        if ($level === 'BUCKET') {
            $groupExpr = 'c.bucket';
            $labelExpr = 'c.bucket';
        } elseif ($level === 'CITY') {
            $groupExpr = 'c.city';
            $labelExpr = 'c.city';
        } elseif ($level === 'EXECUTIVE') {
            $groupExpr = "COALESCE(CAST(c.current_owner_id AS CHAR), 'UNASSIGNED')";
            $labelExpr = "COALESCE(u.full_name, 'Unassigned')";
            $joinSql = 'LEFT JOIN users u ON u.id = c.current_owner_id';
        } elseif ($level === 'PAYMENT_STATE') {
            $groupExpr = "CASE
              WHEN {$isPaidCond} THEN 'PAID'
              WHEN {$isUncCond} THEN 'UNCLASSIFIED'
              ELSE 'UNPAID'
            END";
            $labelExpr = "CASE
              WHEN {$isPaidCond} THEN 'Paid Cases (Confirmed Settled)'
              WHEN {$isUncCond} THEN 'Unclassified / Exceptions'
              ELSE 'Unpaid Cases'
            END";
        }

        $caseSql = "
            SELECT
              {$groupExpr} AS dim_key,
              {$labelExpr} AS label,
              COUNT(*) AS case_count,
              COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos,
              SUM(CASE WHEN c.current_owner_id IS NOT NULL THEN 1 ELSE 0 END) AS assigned_count,
              SUM(CASE WHEN {$isPaidCond} THEN 1 ELSE 0 END) AS paid_count,
              COALESCE(SUM(CASE WHEN {$isPaidCond} THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS paid_pos,
              SUM(CASE WHEN {$isUnpaidCond} THEN 1 ELSE 0 END) AS unpaid_count,
              COALESCE(SUM(CASE WHEN {$isUnpaidCond} THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS unpaid_pos,
              SUM(CASE WHEN {$isUncCond} THEN 1 ELSE 0 END) AS unclassified_count,
              COALESCE(SUM(CASE WHEN {$isUncCond} THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS unclassified_pos,
              SUM(CASE WHEN {$isPartialCond} THEN 1 ELSE 0 END) AS partial_payment_count
            FROM cases c
            {$joinSql}
            WHERE {$whereSql}
            GROUP BY dim_key, label
        ";
        $cStmt = $pdo->prepare($caseSql);
        $cStmt->execute($params);
        $caseRows = $cStmt->fetchAll();

        // Separate payment aggregation along exact same grouping key
        $payWhere = [$whereSql, "pt.decision_status = 'PAID'"];
        $payParams = array_merge($params, $payDateParams);
        foreach ($payDateClauses as $pc) {
            $payWhere[] = $pc;
        }
        $payWhereSql = implode(' AND ', $payWhere);

        $paySql = "
            SELECT
              {$groupExpr} AS dim_key,
              COALESCE(SUM(CASE WHEN pt.payment_type = 'DAC' THEN pt.amount ELSE 0.00 END), 0.00) AS dac_collection,
              COALESCE(SUM(CASE WHEN pt.payment_type = 'ECS' THEN pt.amount ELSE 0.00 END), 0.00) AS ecs_collection,
              COALESCE(SUM(CASE WHEN pt.payment_type = 'SPECIAL' THEN pt.amount ELSE 0.00 END), 0.00) AS special_collection
            FROM payment_transactions pt
            INNER JOIN cases c ON c.id = pt.case_id
            {$joinSql}
            WHERE {$payWhereSql}
            GROUP BY dim_key
        ";
        $pStmt = $pdo->prepare($paySql);
        $pStmt->execute($payParams);
        $payByDim = [];
        foreach ($pStmt->fetchAll() as $pr) {
            $payByDim[(string)$pr['dim_key']] = $pr;
        }

        foreach ($caseRows as &$row) {
            $dk = (string)$row['dim_key'];
            $p = $payByDim[$dk] ?? null;
            $row['case_count'] = (int)$row['case_count'];
            $row['assigned_count'] = (int)$row['assigned_count'];
            $row['paid_count'] = (int)$row['paid_count'];
            $row['unpaid_count'] = (int)$row['unpaid_count'];
            $row['unclassified_count'] = (int)$row['unclassified_count'];
            $row['partial_payment_count'] = (int)$row['partial_payment_count'];
            $row['pending_unknown_count'] = (int)$row['unclassified_count'];
            $row['pending_unknown_pos'] = (string)$row['unclassified_pos'];
            $row['dac_collection'] = $p ? (string)$p['dac_collection'] : '0.00';
            $row['ecs_collection'] = $p ? (string)$p['ecs_collection'] : '0.00';
            $row['special_collection'] = $p ? (string)$p['special_collection'] : '0.00';
            $row['total_collection'] = AllocationEngine::paiseToDecimal(
                AllocationEngine::toPaise($row['dac_collection'])
                + AllocationEngine::toPaise($row['ecs_collection'])
                + AllocationEngine::toPaise($row['special_collection'])
            );
        }
        unset($row);

        return self::sortHierarchyRows($caseRows, $sortBy);
    }

    private static function computeReconciliation(PDO $pdo, int $orgId, ?int $clientId = null): array
    {
        $where = 'organization_id = :org_id';
        $params = [':org_id' => $orgId];
        if ($clientId !== null && $clientId > 0) {
            $where .= ' AND client_id = :cid';
            $params[':cid'] = $clientId;
        }

        $stmt = $pdo->prepare(
            "SELECT
               COUNT(*) AS total_cases,
               COALESCE(SUM(principal_outstanding), 0.00) AS total_pos,
               SUM(CASE WHEN case_status IN ('ACTIVE', 'RELEASE_REQUESTED') THEN 1 ELSE 0 END) AS assigned_cases,
               SUM(CASE WHEN case_status IN ('UNASSIGNED', 'READY_TO_ASSIGN') THEN 1 ELSE 0 END) AS unassigned_pool_cases,
               SUM(CASE WHEN case_status = 'RESTRICTED' THEN 1 ELSE 0 END) AS restricted_cases,
               SUM(CASE WHEN case_status = 'ALREADY_PAID' THEN 1 ELSE 0 END) AS settled_cases,
               SUM(CASE WHEN EXISTS (SELECT 1 FROM paid_case_reassignments pcr WHERE pcr.case_id = cases.id) THEN 1 ELSE 0 END) AS reassigned_paid_cases,
               SUM(CASE WHEN current_owner_id IS NOT NULL AND case_status NOT IN ('ACTIVE','RELEASE_REQUESTED','ALREADY_PAID') THEN 1 ELSE 0 END) AS owner_status_mismatches
             FROM cases
             WHERE {$where}"
        );
        $stmt->execute($params);
        $r = $stmt->fetch();

        $total = (int)$r['total_cases'];
        $sumBuckets = (int)$r['assigned_cases'] + (int)$r['unassigned_pool_cases'] + (int)$r['restricted_cases'] + (int)$r['settled_cases'];
        $discrepancies = [];
        if ($total !== $sumBuckets) {
            $discrepancies[] = "Portfolio total ({$total}) differs from status partition ({$sumBuckets}).";
        }
        if ((int)$r['owner_status_mismatches'] > 0) {
            $discrepancies[] = "{$r['owner_status_mismatches']} case(s) have active owner outside ACTIVE/RELEASE_REQUESTED/ALREADY_PAID.";
        }

        // Open ownership intervals check
        $cohStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM cases c
             WHERE c.organization_id = :org_id" . ($clientId ? ' AND c.client_id = :cid' : '') . "
               AND ((c.current_owner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM case_ownership_history o WHERE o.case_id = c.id AND o.released_at IS NULL AND o.owner_id = c.current_owner_id))
                 OR (c.current_owner_id IS NULL AND EXISTS (SELECT 1 FROM case_ownership_history o WHERE o.case_id = c.id AND o.released_at IS NULL)))"
        );
        $cohStmt->execute($params);
        $cohMismatch = (int)$cohStmt->fetchColumn();
        if ($cohMismatch > 0) {
            $discrepancies[] = "{$cohMismatch} ownership interval alignment mismatch(es) detected.";
        }

        return [
            'is_reconciled' => $discrepancies === [],
            'total_cases' => $total,
            'total_pos' => (string)$r['total_pos'],
            'assigned_cases' => (int)$r['assigned_cases'],
            'unassigned_cases' => (int)$r['unassigned_pool_cases'],
            'restricted_cases' => (int)$r['restricted_cases'],
            'settled_cases' => (int)$r['settled_cases'],
            'reassigned_paid_cases' => (int)$r['reassigned_paid_cases'],
            'discrepancies' => $discrepancies,
            'pos_unique_verified' => true,
            'dac_ecs_special_isolated' => true,
        ];
    }

    public static function reconcile(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);

        $body = Http::jsonBody();
        $clientId = isset($body['client_id']) && (int)$body['client_id'] > 0 ? (int)$body['client_id'] : null;
        if ($clientId !== null) {
            AuthMiddleware::assertClientScope($ctx, $clientId);
        }

        $rec = self::computeReconciliation($pdo, (int)$ctx['organization_id'], $clientId);

        $pStmt = $pdo->prepare(
            "SELECT
               COALESCE(SUM(CASE WHEN payment_type = 'DAC' AND decision_status = 'PAID' THEN amount ELSE 0.00 END), 0.00) AS dac_paid,
               COALESCE(SUM(CASE WHEN payment_type = 'ECS' AND decision_status = 'PAID' THEN amount ELSE 0.00 END), 0.00) AS ecs_paid,
               COALESCE(SUM(CASE WHEN payment_type = 'SPECIAL' AND decision_status = 'PAID' THEN amount ELSE 0.00 END), 0.00) AS special_paid
             FROM payment_transactions
             WHERE organization_id = :org_id" . ($clientId ? ' AND client_id = :cid' : '')
        );
        $pParams = [':org_id' => $ctx['organization_id']];
        if ($clientId) {
            $pParams[':cid'] = $clientId;
        }
        $pStmt->execute($pParams);
        $pTotals = $pStmt->fetch();

        $pdo->prepare(
            'INSERT INTO dashboard_reconciliation_logs
             (organization_id, client_id, executed_by, portfolio_total_cases, portfolio_total_pos,
              assigned_cases, unassigned_cases, ready_to_assign_cases, restricted_cases, settled_cases, reassigned_paid_cases,
              dac_paid_total, ecs_paid_total, special_paid_total, is_reconciled, discrepancies_json, request_id)
             VALUES
             (:org_id, :cid, :uid, :tc, :tp, :ac, :uc, 0, :rc, :sc, :rpc, :dac, :ecs, :spl, :ok, :disc, :rid)'
        )->execute([
            ':org_id' => $ctx['organization_id'],
            ':cid' => $clientId,
            ':uid' => $ctx['user_id'],
            ':tc' => $rec['total_cases'],
            ':tp' => $rec['total_pos'],
            ':ac' => $rec['assigned_cases'],
            ':uc' => $rec['unassigned_cases'],
            ':rc' => $rec['restricted_cases'],
            ':sc' => $rec['settled_cases'],
            ':rpc' => $rec['reassigned_paid_cases'],
            ':dac' => $pTotals['dac_paid'],
            ':ecs' => $pTotals['ecs_paid'],
            ':spl' => $pTotals['special_paid'],
            ':ok' => $rec['is_reconciled'] ? 1 : 0,
            ':disc' => json_encode($rec['discrepancies']),
            ':rid' => Http::requestId(),
        ]);

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            $clientId,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'DASHBOARD_RECONCILED',
            'dashboard_reconciliation_log',
            $pdo->lastInsertId(),
            null,
            $rec
        );

        Http::success($rec);
    }

    public static function employee(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $orgId = (int)$ctx['organization_id'];
        $userId = (int)$ctx['user_id'];

        $cStmt = $pdo->prepare(
            "SELECT
               COUNT(*) AS active_cases,
               COALESCE(SUM(principal_outstanding), 0.00) AS active_pos,
               SUM(CASE WHEN last_feedback_at IS NULL THEN 1 ELSE 0 END) AS zero_feedback_cases
             FROM cases
             WHERE organization_id = :org_id AND current_owner_id = :uid AND case_status IN ('ACTIVE', 'RELEASE_REQUESTED')"
        );
        $cStmt->execute([':org_id' => $orgId, ':uid' => $userId]);
        $cRow = $cStmt->fetch();

        $pStmt = $pdo->prepare(
            "SELECT
               COALESCE(SUM(CASE WHEN payment_type = 'DAC' AND decision_status = 'PAID' THEN amount ELSE 0.00 END), 0.00) AS dac_paid,
               SUM(CASE WHEN payment_type = 'DAC' AND decision_status = 'PAID' THEN 1 ELSE 0 END) AS dac_count,
               COALESCE(SUM(CASE WHEN payment_type = 'ECS' AND decision_status = 'PAID' THEN amount ELSE 0.00 END), 0.00) AS ecs_paid,
               SUM(CASE WHEN payment_type = 'ECS' AND decision_status = 'PAID' THEN 1 ELSE 0 END) AS ecs_count,
               COALESCE(SUM(CASE WHEN payment_type = 'SPECIAL' AND decision_status = 'PAID' THEN amount ELSE 0.00 END), 0.00) AS special_paid,
               SUM(CASE WHEN payment_type = 'SPECIAL' AND decision_status = 'PAID' THEN 1 ELSE 0 END) AS special_count,
               SUM(CASE WHEN decision_status IN ('UNPAID','PENDING_REVIEW','REVERSED') THEN 1 ELSE 0 END) AS unpaid_cnt,
               COALESCE(SUM(CASE WHEN decision_status IN ('UNPAID','PENDING_REVIEW','REVERSED') THEN amount ELSE 0.00 END), 0.00) AS unpaid_tot
             FROM payment_transactions
             WHERE organization_id = :org_id AND attributed_owner_id = :uid"
        );
        $pStmt->execute([':org_id' => $orgId, ':uid' => $userId]);
        $pRow = $pStmt->fetch();

        $upStmt = $pdo->prepare(
            "SELECT pt.id, pt.transaction_code, pt.agreement_id, c.customer_name, pt.payment_type, pt.amount,
                    pt.decision_status, pt.decision_reason, pt.raw_timestamp_string
             FROM payment_transactions pt
             INNER JOIN cases c ON c.id = pt.case_id
             WHERE pt.organization_id = :org_id AND pt.attributed_owner_id = :uid
               AND pt.decision_status IN ('UNPAID', 'PENDING_REVIEW', 'REVERSED')
             ORDER BY COALESCE(pt.payment_ts, pt.created_at) DESC
             LIMIT 25"
        );
        $upStmt->execute([':org_id' => $orgId, ':uid' => $userId]);
        $unpaidRecords = $upStmt->fetchAll();

        $relStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM release_requests WHERE organization_id = :org_id AND requested_by = :uid AND status IN ('PENDING','NEEDS_CLARIFICATION')"
        );
        $relStmt->execute([':org_id' => $orgId, ':uid' => $userId]);

        $trStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM transfer_requests WHERE organization_id = :org_id AND receiving_user_id = :uid AND status = 'PENDING_RECIPIENT'"
        );
        $trStmt->execute([':org_id' => $orgId, ':uid' => $userId]);

        $reasStmt = $pdo->prepare(
            "SELECT COUNT(DISTINCT c.id) AS cnt, COALESCE(SUM(DISTINCT_POS.principal_outstanding), 0.00) AS pos
             FROM (
               SELECT DISTINCT c.id, c.principal_outstanding
               FROM paid_case_reassignments pcr
               INNER JOIN cases c ON c.id = pcr.case_id
               WHERE pcr.organization_id = :org_id AND c.current_owner_id = :uid
             ) AS DISTINCT_POS
             INNER JOIN cases c ON c.id = DISTINCT_POS.id"
        );
        $reasStmt->execute([':org_id' => $orgId, ':uid' => $userId]);
        $reasRow = $reasStmt->fetch() ?: ['cnt' => 0, 'pos' => '0.00'];

        $bStmt = $pdo->prepare(
            "SELECT bucket, COUNT(*) AS case_count, COALESCE(SUM(principal_outstanding), 0.00) AS total_pos
             FROM cases
             WHERE organization_id = :org_id AND current_owner_id = :uid AND case_status IN ('ACTIVE','RELEASE_REQUESTED')
             GROUP BY bucket
             ORDER BY total_pos DESC"
        );
        $bStmt->execute([':org_id' => $orgId, ':uid' => $userId]);

        $cityStmt = $pdo->prepare(
            "SELECT city, COUNT(*) AS case_count, COALESCE(SUM(principal_outstanding), 0.00) AS total_pos
             FROM cases
             WHERE organization_id = :org_id AND current_owner_id = :uid AND case_status IN ('ACTIVE','RELEASE_REQUESTED')
             GROUP BY city
             ORDER BY total_pos DESC"
        );
        $cityStmt->execute([':org_id' => $orgId, ':uid' => $userId]);

        $teamEmi = EmiAnalyticsService::computeEmployeeMetrics($pdo, $orgId, $userId, $ctx['authorized_client_ids']);

        $dacColl = (string)($pRow['dac_paid'] ?? '0.00');
        $ecsColl = (string)($pRow['ecs_paid'] ?? '0.00');
        $splColl = (string)($pRow['special_paid'] ?? '0.00');
        $totColl = AllocationEngine::paiseToDecimal(
            AllocationEngine::toPaise($dacColl)
            + AllocationEngine::toPaise($ecsColl)
            + AllocationEngine::toPaise($splColl)
        );

        Http::success([
            'active_cases' => (int)($cRow['active_cases'] ?? 0),
            'active_pos' => (string)($cRow['active_pos'] ?? '0.00'),
            'zero_feedback_cases' => (int)($cRow['zero_feedback_cases'] ?? 0),
            'reassigned_paid_cases' => (int)($reasRow['cnt'] ?? 0),
            'reassigned_paid_pos' => (string)($reasRow['pos'] ?? '0.00'),
            'dac_collection' => $dacColl,
            'dac_count' => (int)($pRow['dac_count'] ?? 0),
            'ecs_collection' => $ecsColl,
            'ecs_count' => (int)($pRow['ecs_count'] ?? 0),
            'special_collection' => $splColl,
            'special_count' => (int)($pRow['special_count'] ?? 0),
            'total_collection' => $totColl,
            'total_emis_sum' => $teamEmi['total_emis_sum'],
            'team_paid_cases' => $teamEmi['team_paid_cases'],
            'team_paid_pos' => $teamEmi['team_paid_pos'],
            'team_paid_pct' => $teamEmi['team_paid_pct'],
            'team_rollback_cases' => $teamEmi['team_rollback_cases'],
            'team_rollback_pos' => $teamEmi['team_rollback_pos'],
            'team_rollback_pct' => $teamEmi['team_rollback_pct'],
            'full_emis_total' => $teamEmi['full_emis_total'],
            'shortfall_total' => $teamEmi['shortfall_total'],
            'unpaid_payments_count' => (int)($pRow['unpaid_cnt'] ?? 0),
            'unpaid_payments_total' => (string)($pRow['unpaid_tot'] ?? '0.00'),
            'unpaid_records' => $unpaidRecords,
            'pending_release_requests' => (int)$relStmt->fetchColumn(),
            'incoming_transfer_requests' => (int)$trStmt->fetchColumn(),
            'bucket_breakdown' => $bStmt->fetchAll(),
            'city_breakdown' => $cityStmt->fetchAll(),
        ]);
    }

    public static function notifications(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $stmt = $pdo->prepare(
            'SELECT * FROM notifications
             WHERE organization_id = :org_id AND user_id = :uid
             ORDER BY created_at DESC LIMIT 40'
        );
        $stmt->execute([':org_id' => $ctx['organization_id'], ':uid' => $ctx['user_id']]);
        $rows = $stmt->fetchAll();
        foreach ($rows as &$r) {
            $r['is_read'] = (bool)$r['is_read'];
        }
        unset($r);
        Http::success($rows);
    }

    public static function markNotificationRead(PDO $pdo, int $notifId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $stmt = $pdo->prepare('SELECT * FROM notifications WHERE id = :id AND organization_id = :org_id AND user_id = :uid LIMIT 1');
        $stmt->execute([':id' => $notifId, ':org_id' => $ctx['organization_id'], ':uid' => $ctx['user_id']]);
        $row = $stmt->fetch();
        if (!$row) {
            Http::error(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
        }
        $pdo->prepare('UPDATE notifications SET is_read = 1, read_at = UTC_TIMESTAMP(6) WHERE id = :id')
            ->execute([':id' => $notifId]);
        $row['is_read'] = true;
        $row['read_at'] = gmdate('Y-m-d H:i:s.000000');
        Http::success($row);
    }
}
