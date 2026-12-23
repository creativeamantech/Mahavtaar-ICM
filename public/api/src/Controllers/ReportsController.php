<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AllocationEngine;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Services\EmiAnalyticsService;
use Mahavtaar\Support\Http;
use PDO;

final class ReportsController
{
    public const CATALOG = [
        ['key' => 'city_case_allocation', 'category' => 'Portfolio Allocation', 'title' => 'City-wise Case Allocation', 'description' => 'Unique case counts, POS, assigned vs unassigned split, and paid vs unpaid counts by city.', 'has_payment_columns' => false],
        ['key' => 'bucket_case_allocation', 'category' => 'Portfolio Allocation', 'title' => 'Bucket-wise Case Allocation', 'description' => 'Unique case counts and POS breakdown across delinquency buckets.', 'has_payment_columns' => false],
        ['key' => 'executive_case_allocation', 'category' => 'Portfolio Allocation', 'title' => 'Executive-wise Case Allocation', 'description' => 'Active cases, active POS, capacity caps, and utilization per active executive.', 'has_payment_columns' => false],
        ['key' => 'city_dac_collection', 'category' => 'DAC & Channel Collections', 'title' => 'City-wise DAC Collection', 'description' => 'Confirmed Paid DAC collection by city (ECS & SPECIAL excluded).', 'has_payment_columns' => true],
        ['key' => 'bucket_dac_collection', 'category' => 'DAC & Channel Collections', 'title' => 'Bucket-wise DAC Collection', 'description' => 'Confirmed Paid DAC collection by bucket (ECS & SPECIAL excluded).', 'has_payment_columns' => true],
        ['key' => 'executive_dac_collection', 'category' => 'DAC & Channel Collections', 'title' => 'Executive-wise DAC Collection', 'description' => 'Confirmed Paid DAC collection attributed via historical ownership timestamp intervals.', 'has_payment_columns' => true],
        ['key' => 'employee_city_collection', 'category' => 'DAC & Channel Collections', 'title' => 'Employee-wise City Collection', 'description' => 'Attributed collections by executive and city with DAC, ECS, and SPECIAL columns kept separate.', 'has_payment_columns' => true],
        ['key' => 'employee_bucket_collection', 'category' => 'DAC & Channel Collections', 'title' => 'Employee-wise Bucket Collection', 'description' => 'Attributed collections by executive and bucket with DAC, ECS, and SPECIAL columns kept separate.', 'has_payment_columns' => true],
        ['key' => 'city_bucket_collection', 'category' => 'DAC & Channel Collections', 'title' => 'City + Bucket Collection', 'description' => 'Combined case portfolio and separate DAC, ECS, SPECIAL collections by City & Bucket.', 'has_payment_columns' => true],
        ['key' => 'ecs_city_bucket', 'category' => 'DAC & Channel Collections', 'title' => 'ECS by City and Bucket', 'description' => 'Confirmed Paid, Pending, Unpaid, and Reversed ECS mandate amounts by City & Bucket.', 'has_payment_columns' => true],
        ['key' => 'special_city_bucket', 'category' => 'DAC & Channel Collections', 'title' => 'Special by City and Bucket', 'description' => 'Confirmed Paid, Pending, Unpaid, and Reversed SPECIAL scheme amounts by City & Bucket.', 'has_payment_columns' => true],
        ['key' => 'unpaid_city_bucket', 'category' => 'Portfolio Status & Lifecycle', 'title' => 'Unpaid Cases by City and Bucket', 'description' => 'Unique unpaid case count and unpaid POS grouped by City & Bucket.', 'has_payment_columns' => false],
        ['key' => 'paid_city_bucket', 'category' => 'Portfolio Status & Lifecycle', 'title' => 'Paid Cases by City and Bucket', 'description' => 'Unique paid case count and paid POS grouped by City & Bucket.', 'has_payment_columns' => false],
        ['key' => 'reassigned_paid_cases', 'category' => 'Portfolio Status & Lifecycle', 'title' => 'Reassigned Paid Cases', 'description' => 'Unique previously Paid cases reassigned for follow-up collection with unique POS and channel totals.', 'has_payment_columns' => true],
        ['key' => 'new_dac_after_reassignment', 'category' => 'DAC & Channel Collections', 'title' => 'New DAC Collection After Reassignment', 'description' => 'Confirmed Paid DAC receipts collected after reassignment, attributed by payment timestamp.', 'has_payment_columns' => true],
        ['key' => 'executive_historical_attribution', 'category' => 'DAC & Channel Collections', 'title' => 'Executive-wise Historical Payment Attribution', 'description' => 'Historical vs post-reassignment executive credit ledger with DAC, ECS, and SPECIAL kept separate.', 'has_payment_columns' => true],
        ['key' => 'released_by_executive', 'category' => 'Portfolio Status & Lifecycle', 'title' => 'Released Cases by Executive', 'description' => 'Release request volumes (Pending, Clarification, Approved, Rejected, Withdrawn) by executive.', 'has_payment_columns' => false],
        ['key' => 'ready_to_assign_ageing', 'category' => 'Portfolio Status & Lifecycle', 'title' => 'Ready-to-Assign Ageing', 'description' => 'Approved released pool cases grouped by ageing bucket (0–2d, 3–7d, 8–14d, 15+d) with POS.', 'has_payment_columns' => false],
        ['key' => 'ownership_duration', 'category' => 'Audit & Operational Analytics', 'title' => 'Ownership Duration', 'description' => 'Half-open ownership intervals [assigned_at, released_at) with exact duration days.', 'has_payment_columns' => false],
        ['key' => 'reassignment_history', 'category' => 'Audit & Operational Analytics', 'title' => 'Reassignment History', 'description' => 'Immutable audit ledger of Paid case reassignments with executive and ownership references.', 'has_payment_columns' => false],
        ['key' => 'transfer_history', 'category' => 'Audit & Operational Analytics', 'title' => 'Transfer History', 'description' => 'Batch and direct transfer request audit log with status, case count, and POS.', 'has_payment_columns' => false],
        ['key' => 'payment_attribution_history', 'category' => 'Audit & Operational Analytics', 'title' => 'Payment Attribution History', 'description' => 'Timestamp-based ownership attribution ledger and manual exception resolutions.', 'has_payment_columns' => true],
        ['key' => 'allocation_performance', 'category' => 'Audit & Operational Analytics', 'title' => 'Allocation Performance', 'description' => 'Committed allocation batches with algorithm, case count, POS, and spread metrics.', 'has_payment_columns' => false],
        ['key' => 'executive_workload_comparison', 'category' => 'Audit & Operational Analytics', 'title' => 'Executive Workload Comparison', 'description' => 'Active cases, active POS, capacity utilization %, and separate DAC/ECS/SPECIAL totals.', 'has_payment_columns' => true],
        ['key' => 'allocation_gap_analysis', 'category' => 'Audit & Operational Analytics', 'title' => 'Allocation Gap Analysis', 'description' => 'City + Bucket assignment penetration %, unassigned count/POS, and pool backlog.', 'has_payment_columns' => false],
        ['key' => 'city_emi_performance', 'category' => 'Banking EMI & DRR', 'title' => 'City Priority Main vs Team EMI Performance', 'description' => 'Cities sorted by Loan Count DESC showing Main Paid POS/%, Team Paid POS/%, and 2-EMI Rollback KPIs.', 'has_payment_columns' => true],
        ['key' => 'emi_shortfall_analysis', 'category' => 'Banking EMI & DRR', 'title' => '1-5 EMI Shortfall & Foreclosure Ledger', 'description' => 'Agreement-level POS, EMI, BCC/Penal, Approx Foreclosure, POS-capped Full EMIs, and 1-5 EMI Shortfall.', 'has_payment_columns' => true],
        ['key' => 'target_drr_tracker', 'category' => 'Banking EMI & DRR', 'title' => 'Multi-Target Needed POS & DRR Tracker', 'description' => 'Monthly target milestones evaluated per City priority row with Needed POS and Daily Run Rate (DRR).', 'has_payment_columns' => true],
        ['key' => 'pivot_master_portfolio', 'category' => 'Audit & Operational Analytics', 'title' => 'Excel Pivot-Ready Master Portfolio', 'description' => 'Flat 1-row-per-case dataset with POS/EMI size bands, owner handover counts, and separated DAC/ECS/SPECIAL.', 'has_payment_columns' => true],
    ];

    public static function catalog(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);
        Http::success(self::CATALOG);
    }

    public static function show(PDO $pdo, string $reportKey): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $meta = self::findReportMeta($reportKey);
        if (!$meta) {
            Http::error(404, 'REPORT_NOT_FOUND', 'Unknown report key.');
        }

        $result = self::buildReport($pdo, $ctx, $reportKey, $_GET);
        [$page, $perPage, $offset] = Http::pagination();
        $total = count($result['rows']);
        $pagedRows = array_slice($result['rows'], $offset, $perPage);

        Http::success([
            'report' => $meta,
            'columns' => $result['columns'],
            'rows' => $pagedRows,
            'summary' => $result['summary'],
            'chart' => $result['chart'],
        ], [
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
        ]);
    }

    public static function exportCsv(PDO $pdo, string $reportKey): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $meta = self::findReportMeta($reportKey);
        if (!$meta) {
            Http::error(404, 'REPORT_NOT_FOUND', 'Unknown report key.');
        }

        $result = self::buildReport($pdo, $ctx, $reportKey, $_GET);
        $filename = 'mahavtaar_report_' . $reportKey . '_' . gmdate('Ymd_His') . '.csv';

        $pdo->prepare(
            'INSERT INTO export_logs (organization_id, user_id, export_type, filters_json, row_count, file_name, request_id)
             VALUES (:org_id, :uid, :etype, :fjson, :cnt, :fname, :rid)'
        )->execute([
            ':org_id' => $ctx['organization_id'],
            ':uid' => $ctx['user_id'],
            ':etype' => 'REPORT_' . strtoupper($reportKey),
            ':fjson' => json_encode($_GET, JSON_UNESCAPED_UNICODE),
            ':cnt' => count($result['rows']),
            ':fname' => $filename,
            ':rid' => Http::requestId(),
        ]);

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            isset($_GET['client_id']) && (int)$_GET['client_id'] > 0 ? (int)$_GET['client_id'] : null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'REPORT_EXPORTED',
            'report',
            $reportKey,
            null,
            ['file_name' => $filename, 'row_count' => count($result['rows'])]
        );

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . $filename . '"');
        $out = fopen('php://output', 'wb');
        fputcsv($out, array_column($result['columns'], 'label'));
        foreach ($result['rows'] as $row) {
            $line = [];
            foreach ($result['columns'] as $col) {
                $line[] = $row[$col['key']] ?? '';
            }
            fputcsv($out, $line);
        }
        fclose($out);
        exit;
    }

    private static function findReportMeta(string $key): ?array
    {
        foreach (self::CATALOG as $item) {
            if ($item['key'] === $key) {
                return $item;
            }
        }
        return null;
    }

    private static function buildReport(PDO $pdo, array $ctx, string $key, array $query): array
    {
        $orgId = (int)$ctx['organization_id'];
        $clientId = (int)($query['client_id'] ?? 0);
        if ($clientId > 0) {
            AuthMiddleware::assertClientScope($ctx, $clientId);
        }

        $where = ['c.organization_id = :org_id'];
        $params = [':org_id' => $orgId];
        if ($clientId > 0) {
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

        $caseWhereSql = implode(' AND ', $where);

        $payDateSql = '';
        $payParams = [];
        if (!empty($query['date_from']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$query['date_from']) === 1) {
            $payDateSql .= " AND CONVERT_TZ(pt.payment_ts, '+00:00', '+05:30') >= :df";
            $payParams[':df'] = $query['date_from'] . ' 00:00:00';
        }
        if (!empty($query['date_to']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$query['date_to']) === 1) {
            $payDateSql .= " AND CONVERT_TZ(pt.payment_ts, '+00:00', '+05:30') <= :dt";
            $payParams[':dt'] = $query['date_to'] . ' 23:59:59';
        }

        $sortBy = strtolower(trim((string)($query['sort_by'] ?? 'pos_desc')));
        $isPaidCond = "(c.case_status = 'ALREADY_PAID' OR c.settlement_status = 'CONFIRMED_SETTLED')";
        $isUncCond = "(NOT {$isPaidCond} AND (c.case_status = 'RESTRICTED' OR EXISTS (SELECT 1 FROM payment_transactions pt2 WHERE pt2.case_id = c.id AND (pt2.decision_status = 'PENDING_REVIEW' OR pt2.attribution_status IN ('EXCEPTION_NO_OWNER','EXCEPTION_AMBIGUOUS','EXCEPTION_NO_TIMESTAMP')))))";
        $isUnpaidCond = "(NOT {$isPaidCond} AND NOT {$isUncCond})";

        // Case-dimension allocation & status reports
        if ($key === 'city_case_allocation' || $key === 'bucket_case_allocation') {
            $isCity = $key === 'city_case_allocation';
            $dimCol = $isCity ? 'c.city' : 'c.bucket';
            $dimLabel = $isCity ? 'City' : 'Bucket';
            $stmt = $pdo->prepare(
                "SELECT
                   {$dimCol} AS dimension,
                   COUNT(*) AS case_count,
                   COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos,
                   SUM(CASE WHEN c.current_owner_id IS NOT NULL THEN 1 ELSE 0 END) AS assigned_count,
                   COALESCE(SUM(CASE WHEN c.current_owner_id IS NOT NULL THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS assigned_pos,
                   SUM(CASE WHEN c.current_owner_id IS NULL THEN 1 ELSE 0 END) AS unassigned_count,
                   COALESCE(SUM(CASE WHEN c.current_owner_id IS NULL THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS unassigned_pos,
                   SUM(CASE WHEN {$isPaidCond} THEN 1 ELSE 0 END) AS paid_count,
                   SUM(CASE WHEN {$isUnpaidCond} THEN 1 ELSE 0 END) AS unpaid_count,
                   COALESCE(SUM(CASE WHEN {$isUnpaidCond} THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS unpaid_pos,
                   SUM(CASE WHEN {$isUncCond} THEN 1 ELSE 0 END) AS unclassified_count
                 FROM cases c
                 WHERE {$caseWhereSql}
                 GROUP BY {$dimCol}"
            );
            $stmt->execute($params);
            $rows = $stmt->fetchAll();
            $paramName = $isCity ? 'city' : 'bucket';
            foreach ($rows as &$r) {
                $r[$paramName] = $r['dimension'];
                $r['drill_route'] = '/cases?' . $paramName . '=' . urlencode((string)$r['dimension']);
            }
            unset($r);
            $rows = self::sortCategoryRows($rows, $sortBy);
            return [
                'columns' => [
                    ['key' => 'dimension', 'label' => $dimLabel, 'type' => 'text'],
                    ['key' => 'case_count', 'label' => 'Total Cases', 'type' => 'count'],
                    ['key' => 'total_pos', 'label' => 'Total POS (INR)', 'type' => 'currency'],
                    ['key' => 'assigned_count', 'label' => 'Assigned Cases', 'type' => 'count'],
                    ['key' => 'assigned_pos', 'label' => 'Assigned POS', 'type' => 'currency'],
                    ['key' => 'unassigned_count', 'label' => 'Unassigned Cases', 'type' => 'count'],
                    ['key' => 'unassigned_pos', 'label' => 'Unassigned POS', 'type' => 'currency'],
                    ['key' => 'paid_count', 'label' => 'Paid Cases', 'type' => 'count'],
                    ['key' => 'unpaid_count', 'label' => 'Unpaid Cases', 'type' => 'count'],
                    ['key' => 'unclassified_count', 'label' => 'Unclassified / Exceptions', 'type' => 'count'],
                ],
                'rows' => $rows,
                'summary' => self::summarizeCaseRows($rows),
                'chart' => ['type' => 'bar', 'xKey' => 'dimension', 'series' => [['key' => 'assigned_pos', 'label' => 'Assigned POS', 'color' => 'var(--pay-dac)'], ['key' => 'unassigned_pos', 'label' => 'Unassigned POS', 'color' => 'var(--pay-special)']]],
            ];
        }

        if ($key === 'executive_case_allocation' || $key === 'executive_workload_comparison') {
            $stmt = $pdo->prepare(
                "SELECT
                   u.id AS user_id,
                   u.full_name AS executive_name,
                   u.employee_code,
                   COALESCE(u.city, 'Multi-city') AS city,
                   COUNT(c.id) AS active_cases,
                   COALESCE(SUM(c.principal_outstanding), 0.00) AS active_pos,
                   MAX(ecs.max_active_cases) AS max_active_cases,
                   MAX(ecs.max_active_pos) AS max_active_pos
                 FROM users u
                 INNER JOIN roles r ON r.id = u.role_id
                 LEFT JOIN executive_capacity_settings ecs ON ecs.user_id = u.id AND ecs.organization_id = u.organization_id
                 LEFT JOIN cases c ON c.current_owner_id = u.id AND c.organization_id = u.organization_id AND c.case_status IN ('ACTIVE','RELEASE_REQUESTED')
                   " . ($clientId > 0 ? 'AND c.client_id = :cid' : '') . "
                 WHERE u.organization_id = :org_id AND r.code = 'EMPLOYEE' AND u.status = 'ACTIVE'
                 GROUP BY u.id, u.full_name, u.employee_code, u.city
                 ORDER BY active_pos DESC"
            );
            $execParams = [':org_id' => $orgId];
            if ($clientId > 0) $execParams[':cid'] = $clientId;
            $stmt->execute($execParams);
            $rows = $stmt->fetchAll();

            // Separate payments per executive (DAC, ECS, SPECIAL never combined)
            $pStmt = $pdo->prepare(
                "SELECT
                   pt.attributed_owner_id AS user_id,
                   COALESCE(SUM(CASE WHEN pt.payment_type = 'DAC' AND pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS dac_paid,
                   COALESCE(SUM(CASE WHEN pt.payment_type = 'ECS' AND pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS ecs_paid,
                   COALESCE(SUM(CASE WHEN pt.payment_type = 'SPECIAL' AND pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS special_paid
                 FROM payment_transactions pt
                 WHERE pt.organization_id = :org_id" . ($clientId > 0 ? ' AND pt.client_id = :cid' : '') . $payDateSql . "
                 GROUP BY pt.attributed_owner_id"
            );
            $pStmt->execute(array_merge($execParams, $payParams));
            $payMap = [];
            foreach ($pStmt->fetchAll() as $p) {
                $payMap[(int)$p['user_id']] = $p;
            }

            foreach ($rows as &$r) {
                $uid = (int)$r['user_id'];
                $capCases = max(1, (int)($r['max_active_cases'] ?? 100));
                $r['utilization_pct'] = round(((int)$r['active_cases'] / $capCases) * 100, 1);
                $r['dac_paid'] = $payMap[$uid]['dac_paid'] ?? '0.00';
                $r['ecs_paid'] = $payMap[$uid]['ecs_paid'] ?? '0.00';
                $r['special_paid'] = $payMap[$uid]['special_paid'] ?? '0.00';
                $r['total_paid'] = AllocationEngine::paiseToDecimal(
                    AllocationEngine::toPaise((string)$r['dac_paid'])
                    + AllocationEngine::toPaise((string)$r['ecs_paid'])
                    + AllocationEngine::toPaise((string)$r['special_paid'])
                );
                $r['assigned_count'] = (int)$r['active_cases'];
                $r['case_count'] = (int)$r['active_cases'];
                $r['total_pos'] = (string)$r['active_pos'];
                $r['drill_route'] = '/cases?assignment_state=ASSIGNED&owner_id=' . $uid;
            }
            unset($r);
            $rows = self::sortCategoryRows($rows, $sortBy);
            return [
                'columns' => [
                    ['key' => 'executive_name', 'label' => 'Executive', 'type' => 'text'],
                    ['key' => 'employee_code', 'label' => 'Code', 'type' => 'code'],
                    ['key' => 'city', 'label' => 'City', 'type' => 'text'],
                    ['key' => 'active_cases', 'label' => 'Active Cases', 'type' => 'count'],
                    ['key' => 'active_pos', 'label' => 'Active POS', 'type' => 'currency'],
                    ['key' => 'max_active_cases', 'label' => 'Case Cap', 'type' => 'count'],
                    ['key' => 'utilization_pct', 'label' => 'Utilization %', 'type' => 'percent'],
                    ['key' => 'dac_paid', 'label' => 'DAC Paid', 'type' => 'currency'],
                    ['key' => 'ecs_paid', 'label' => 'ECS Paid', 'type' => 'currency'],
                    ['key' => 'special_paid', 'label' => 'SPECIAL Paid', 'type' => 'currency'],
                    ['key' => 'total_paid', 'label' => 'Total Paid', 'type' => 'currency'],
                ],
                'rows' => $rows,
                'summary' => [
                    'total_cases' => array_sum(array_map(fn($x) => (int)$x['active_cases'], $rows)),
                    'total_pos' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['active_pos']), $rows))),
                    'dac_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['dac_paid']), $rows))),
                    'ecs_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['ecs_paid']), $rows))),
                    'special_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['special_paid']), $rows))),
                    'total_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['total_paid']), $rows))),
                ],
                'chart' => ['type' => 'bar', 'xKey' => 'executive_name', 'series' => [['key' => 'active_pos', 'label' => 'Active POS', 'color' => 'var(--brand-primary)']]],
            ];
        }

        // Collection Reports (DAC / ECS / SPECIAL strictly separated)
        if (in_array($key, ['city_dac_collection', 'bucket_dac_collection', 'executive_dac_collection', 'employee_city_collection', 'employee_bucket_collection', 'city_bucket_collection', 'ecs_city_bucket', 'special_city_bucket'], true)) {
            $groupCols = match ($key) {
                'city_dac_collection' => ['c.city AS dim_a', "'—' AS dim_b"],
                'bucket_dac_collection' => ['c.bucket AS dim_a', "'—' AS dim_b"],
                'executive_dac_collection' => ["COALESCE(u.full_name, 'Unattributed') AS dim_a", "COALESCE(u.employee_code, '—') AS dim_b"],
                'employee_city_collection' => ["COALESCE(u.full_name, 'Unattributed') AS dim_a", 'c.city AS dim_b'],
                'employee_bucket_collection' => ["COALESCE(u.full_name, 'Unattributed') AS dim_a", 'c.bucket AS dim_b'],
                default => ['c.city AS dim_a', 'c.bucket AS dim_b'],
            };

            $stmt = $pdo->prepare(
                "SELECT
                   {$groupCols[0]},
                   {$groupCols[1]},
                   COUNT(DISTINCT pt.case_id) AS unique_cases,
                   COALESCE(SUM(CASE WHEN pt.payment_type = 'DAC' AND pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS dac_paid,
                   SUM(CASE WHEN pt.payment_type = 'DAC' AND pt.decision_status = 'PAID' THEN 1 ELSE 0 END) AS dac_count,
                   COALESCE(SUM(CASE WHEN pt.payment_type = 'ECS' AND pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS ecs_paid,
                   SUM(CASE WHEN pt.payment_type = 'ECS' AND pt.decision_status = 'PAID' THEN 1 ELSE 0 END) AS ecs_count,
                   COALESCE(SUM(CASE WHEN pt.payment_type = 'SPECIAL' AND pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS special_paid,
                   SUM(CASE WHEN pt.payment_type = 'SPECIAL' AND pt.decision_status = 'PAID' THEN 1 ELSE 0 END) AS special_count,
                   COALESCE(SUM(CASE WHEN pt.decision_status = 'PENDING_REVIEW' THEN pt.amount ELSE 0.00 END), 0.00) AS pending_amount,
                   COALESCE(SUM(CASE WHEN pt.decision_status = 'REVERSED' THEN pt.amount ELSE 0.00 END), 0.00) AS reversed_amount
                 FROM payment_transactions pt
                 INNER JOIN cases c ON c.id = pt.case_id
                 LEFT JOIN users u ON u.id = pt.attributed_owner_id
                 WHERE {$caseWhereSql} {$payDateSql}
                 GROUP BY dim_a, dim_b
                 ORDER BY dac_paid DESC, ecs_paid DESC, special_paid DESC"
            );
            $stmt->execute(array_merge($params, $payParams));
            $rows = $stmt->fetchAll();
            foreach ($rows as &$r) {
                $r['total_paid'] = AllocationEngine::paiseToDecimal(
                    AllocationEngine::toPaise((string)$r['dac_paid'])
                    + AllocationEngine::toPaise((string)$r['ecs_paid'])
                    + AllocationEngine::toPaise((string)$r['special_paid'])
                );
                $r['drill_route'] = '/payments';
            }
            unset($r);

            $columns = [
                ['key' => 'dim_a', 'label' => str_contains($key, 'employee') || str_contains($key, 'executive') ? 'Executive' : (str_contains($key, 'bucket_dac') ? 'Bucket' : 'City'), 'type' => 'text'],
                ['key' => 'dim_b', 'label' => str_contains($key, 'city_bucket') || str_contains($key, 'employee_bucket') ? 'Bucket' : (str_contains($key, 'employee_city') ? 'City' : 'Code / Group'), 'type' => 'text'],
                ['key' => 'unique_cases', 'label' => 'Unique Cases', 'type' => 'count'],
                ['key' => 'dac_paid', 'label' => 'DAC Paid', 'type' => 'currency'],
                ['key' => 'dac_count', 'label' => 'DAC Tx', 'type' => 'count'],
                ['key' => 'ecs_paid', 'label' => 'ECS Paid', 'type' => 'currency'],
                ['key' => 'ecs_count', 'label' => 'ECS Tx', 'type' => 'count'],
                ['key' => 'special_paid', 'label' => 'SPECIAL Paid', 'type' => 'currency'],
                ['key' => 'special_count', 'label' => 'SPECIAL Tx', 'type' => 'count'],
                ['key' => 'total_paid', 'label' => 'Total Paid', 'type' => 'currency'],
                ['key' => 'pending_amount', 'label' => 'Pending Review', 'type' => 'currency'],
                ['key' => 'reversed_amount', 'label' => 'Reversed', 'type' => 'currency'],
            ];

            return [
                'columns' => $columns,
                'rows' => $rows,
                'summary' => [
                    'dac_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['dac_paid']), $rows))),
                    'ecs_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['ecs_paid']), $rows))),
                    'special_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['special_paid']), $rows))),
                    'total_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['total_paid']), $rows))),
                ],
                'chart' => [
                    'type' => 'bar',
                    'xKey' => 'dim_a',
                    'series' => [
                        ['key' => 'dac_paid', 'label' => 'DAC Paid', 'color' => 'var(--pay-dac)'],
                        ['key' => 'ecs_paid', 'label' => 'ECS Paid', 'color' => 'var(--pay-ecs)'],
                        ['key' => 'special_paid', 'label' => 'SPECIAL Paid', 'color' => 'var(--pay-special)'],
                    ],
                ],
            ];
        }

        // Report A: Reassigned Paid Cases (unique cases, never sum POS across payment joins)
        if ($key === 'reassigned_paid_cases') {
            $stmt = $pdo->prepare(
                "SELECT
                   c.id AS case_id,
                   c.agreement_id,
                   c.customer_name,
                   cl.name AS client_name,
                   c.city,
                   c.bucket,
                   c.principal_outstanding,
                   c.principal_outstanding AS total_pos,
                   c.case_status,
                   c.settlement_status,
                   COALESCE(uprev.full_name, 'Unassigned') AS previous_executive,
                   COALESCE(ucurr.full_name, 'Unassigned') AS current_executive,
                   agg.reassignment_count,
                   latest.reassignment_code AS latest_reassignment_code,
                   DATE_FORMAT(CONVERT_TZ(latest.reassigned_at, '+00:00', '+05:30'), '%Y-%m-%d') AS reassigned_date_ist,
                   agg.first_reassigned_at
                 FROM cases c
                 INNER JOIN (
                   SELECT case_id, COUNT(*) AS reassignment_count, MIN(reassigned_at) AS first_reassigned_at, MAX(id) AS latest_id
                   FROM paid_case_reassignments
                   WHERE organization_id = :org_id_sub
                   GROUP BY case_id
                 ) agg ON agg.case_id = c.id
                 INNER JOIN paid_case_reassignments latest ON latest.id = agg.latest_id
                 LEFT JOIN clients cl ON cl.id = c.client_id
                 LEFT JOIN users ucurr ON ucurr.id = c.current_owner_id
                 LEFT JOIN users uprev ON uprev.id = latest.previous_executive_id
                 WHERE {$caseWhereSql}
                 ORDER BY c.principal_outstanding DESC"
            );
            $stmt->execute(array_merge([':org_id_sub' => $orgId], $params));
            $rows = $stmt->fetchAll();

            $payMap = [];
            if (!empty($rows)) {
                $pStmt = $pdo->prepare(
                    "SELECT
                       pt.case_id,
                       COALESCE(SUM(CASE
                         WHEN pt.payment_type = 'DAC' AND pt.decision_status = 'PAID'
                          AND NOT EXISTS (SELECT 1 FROM paid_case_reassignments pcr2 WHERE pcr2.case_id = pt.case_id AND pcr2.new_ownership_history_id = pt.ownership_history_id)
                          AND (pt.payment_ts IS NULL OR pt.payment_ts < (SELECT MIN(pcr3.reassigned_at) FROM paid_case_reassignments pcr3 WHERE pcr3.case_id = pt.case_id))
                         THEN pt.amount ELSE 0.00 END), 0.00) AS pre_reassignment_dac,
                       COALESCE(SUM(CASE
                         WHEN pt.payment_type = 'DAC' AND pt.decision_status = 'PAID'
                          AND (EXISTS (SELECT 1 FROM paid_case_reassignments pcr2 WHERE pcr2.case_id = pt.case_id AND pcr2.new_ownership_history_id = pt.ownership_history_id)
                               OR (pt.payment_ts IS NOT NULL AND pt.payment_ts >= (SELECT MIN(pcr3.reassigned_at) FROM paid_case_reassignments pcr3 WHERE pcr3.case_id = pt.case_id)))
                         THEN pt.amount ELSE 0.00 END), 0.00) AS post_reassignment_dac,
                       COALESCE(SUM(CASE WHEN pt.payment_type = 'ECS' AND pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS ecs_paid,
                       COALESCE(SUM(CASE WHEN pt.payment_type = 'SPECIAL' AND pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS special_paid
                     FROM payment_transactions pt
                     INNER JOIN cases c ON c.id = pt.case_id
                     WHERE {$caseWhereSql} {$payDateSql}
                       AND EXISTS (SELECT 1 FROM paid_case_reassignments pcr WHERE pcr.case_id = pt.case_id)
                     GROUP BY pt.case_id"
                );
                $pStmt->execute(array_merge($params, $payParams));
                foreach ($pStmt->fetchAll() as $p) {
                    $payMap[(int)$p['case_id']] = $p;
                }
            }

            foreach ($rows as &$r) {
                $cidRow = (int)$r['case_id'];
                $p = $payMap[$cidRow] ?? null;
                $r['pre_reassignment_dac'] = $p['pre_reassignment_dac'] ?? '0.00';
                $r['post_reassignment_dac'] = $p['post_reassignment_dac'] ?? '0.00';
                $r['ecs_paid'] = $p['ecs_paid'] ?? '0.00';
                $r['special_paid'] = $p['special_paid'] ?? '0.00';
                $r['total_paid'] = AllocationEngine::paiseToDecimal(
                    AllocationEngine::toPaise((string)$r['pre_reassignment_dac'])
                    + AllocationEngine::toPaise((string)$r['post_reassignment_dac'])
                    + AllocationEngine::toPaise((string)$r['ecs_paid'])
                    + AllocationEngine::toPaise((string)$r['special_paid'])
                );
                $r['drill_route'] = '/cases?caseId=' . $cidRow;
                unset($r['case_id'], $r['first_reassigned_at']);
            }
            unset($r);

            return [
                'columns' => [
                    ['key' => 'agreement_id', 'label' => 'Agreement ID', 'type' => 'code'],
                    ['key' => 'customer_name', 'label' => 'Customer', 'type' => 'text'],
                    ['key' => 'city', 'label' => 'City', 'type' => 'text'],
                    ['key' => 'bucket', 'label' => 'Bucket', 'type' => 'text'],
                    ['key' => 'principal_outstanding', 'label' => 'Unique POS', 'type' => 'currency'],
                    ['key' => 'settlement_status', 'label' => 'Settlement Status', 'type' => 'text'],
                    ['key' => 'previous_executive', 'label' => 'Previous Executive', 'type' => 'text'],
                    ['key' => 'current_executive', 'label' => 'Current Executive', 'type' => 'text'],
                    ['key' => 'reassignment_count', 'label' => 'Reassignments', 'type' => 'count'],
                    ['key' => 'pre_reassignment_dac', 'label' => 'Historical DAC', 'type' => 'currency'],
                    ['key' => 'post_reassignment_dac', 'label' => 'New DAC (Post)', 'type' => 'currency'],
                    ['key' => 'ecs_paid', 'label' => 'ECS Paid', 'type' => 'currency'],
                    ['key' => 'special_paid', 'label' => 'SPECIAL Paid', 'type' => 'currency'],
                    ['key' => 'total_paid', 'label' => 'Total Paid', 'type' => 'currency'],
                ],
                'rows' => $rows,
                'summary' => [
                    'total_cases' => count($rows),
                    'total_pos' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['principal_outstanding']), $rows))),
                    'dac_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['post_reassignment_dac']), $rows))),
                    'ecs_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['ecs_paid']), $rows))),
                    'special_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['special_paid']), $rows))),
                    'total_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['total_paid']), $rows))),
                ],
                'chart' => [
                    'type' => 'bar',
                    'xKey' => 'agreement_id',
                    'series' => [
                        ['key' => 'pre_reassignment_dac', 'label' => 'Historical DAC', 'color' => 'var(--pay-ecs)'],
                        ['key' => 'post_reassignment_dac', 'label' => 'New DAC (Post)', 'color' => 'var(--pay-dac)'],
                    ],
                ],
            ];
        }

        // Report B: Reassignment History (10 required audit fields)
        if ($key === 'reassignment_history') {
            $rDateSql = '';
            $rDateParams = [];
            if (!empty($query['date_from']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$query['date_from']) === 1) {
                $rDateSql .= " AND DATE_FORMAT(CONVERT_TZ(r.reassigned_at, '+00:00', '+05:30'), '%Y-%m-%d') >= :rdf";
                $rDateParams[':rdf'] = $query['date_from'];
            }
            if (!empty($query['date_to']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$query['date_to']) === 1) {
                $rDateSql .= " AND DATE_FORMAT(CONVERT_TZ(r.reassigned_at, '+00:00', '+05:30'), '%Y-%m-%d') <= :rdt";
                $rDateParams[':rdt'] = $query['date_to'];
            }
            $stmt = $pdo->prepare(
                "SELECT
                   r.reassignment_code,
                   c.agreement_id,
                   CASE WHEN uprev.id IS NOT NULL THEN CONCAT(uprev.full_name, ' (', uprev.employee_code, ')') ELSE 'None (Unassigned)' END AS previous_executive,
                   CONCAT(unew.full_name, ' (', unew.employee_code, ')') AS new_executive,
                   CONCAT(uby.full_name, ' (', uby.employee_code, ')') AS reassigned_by,
                   DATE_FORMAT(CONVERT_TZ(r.reassigned_at, '+00:00', '+05:30'), '%Y-%m-%d') AS reassigned_date_ist,
                   DATE_FORMAT(CONVERT_TZ(r.reassigned_at, '+00:00', '+05:30'), '%H:%i:%s IST') AS reassigned_time_ist,
                   r.reason,
                   CASE WHEN r.previous_ownership_history_id IS NOT NULL THEN CONCAT('OH-', r.previous_ownership_history_id) ELSE '—' END AS prev_ownership_ref,
                   CONCAT('OH-', r.new_ownership_history_id) AS new_ownership_ref
                 FROM paid_case_reassignments r
                 INNER JOIN cases c ON c.id = r.case_id
                 LEFT JOIN users uprev ON uprev.id = r.previous_executive_id
                 INNER JOIN users unew ON unew.id = r.new_executive_id
                 INNER JOIN users uby ON uby.id = r.reassigned_by
                 WHERE {$caseWhereSql} {$rDateSql}
                 ORDER BY r.reassigned_at DESC, r.id DESC"
            );
            $stmt->execute(array_merge($params, $rDateParams));
            $rows = $stmt->fetchAll();
            foreach ($rows as &$r) {
                $r['drill_route'] = '/reassign-paid-cases?tab=history';
            }
            unset($r);

            return [
                'columns' => [
                    ['key' => 'reassignment_code', 'label' => 'Reassignment ID', 'type' => 'code'],
                    ['key' => 'agreement_id', 'label' => 'Agreement ID', 'type' => 'code'],
                    ['key' => 'previous_executive', 'label' => 'Previous Executive', 'type' => 'text'],
                    ['key' => 'new_executive', 'label' => 'New Executive', 'type' => 'text'],
                    ['key' => 'reassigned_by', 'label' => 'Reassigned By', 'type' => 'text'],
                    ['key' => 'reassigned_date_ist', 'label' => 'Date (IST)', 'type' => 'text'],
                    ['key' => 'reassigned_time_ist', 'label' => 'Time (IST)', 'type' => 'text'],
                    ['key' => 'reason', 'label' => 'Reason', 'type' => 'text'],
                    ['key' => 'prev_ownership_ref', 'label' => 'Prev Ownership Ref', 'type' => 'code'],
                    ['key' => 'new_ownership_ref', 'label' => 'New Ownership Ref', 'type' => 'code'],
                ],
                'rows' => $rows,
                'summary' => ['row_count' => count($rows)],
                'chart' => null,
            ];
        }

        // Report C: New DAC Collection After Reassignment
        if ($key === 'new_dac_after_reassignment') {
            $stmt = $pdo->prepare(
                "SELECT
                   COALESCE(
                     (SELECT pcr1.reassignment_code FROM paid_case_reassignments pcr1 WHERE pcr1.new_ownership_history_id = pt.ownership_history_id LIMIT 1),
                     (SELECT pcr2.reassignment_code FROM paid_case_reassignments pcr2 WHERE pcr2.case_id = pt.case_id AND pt.payment_ts >= pcr2.reassigned_at ORDER BY pcr2.reassigned_at DESC, pcr2.id DESC LIMIT 1),
                     '—'
                   ) AS reassignment_code,
                   c.agreement_id,
                   c.customer_name,
                   c.city,
                   c.bucket,
                   pt.transaction_code,
                   pt.source_reference,
                   CASE WHEN u.id IS NOT NULL THEN CONCAT(u.full_name, ' (', u.employee_code, ')') ELSE 'Unattributed' END AS attributed_executive,
                   CASE WHEN pt.ownership_history_id IS NOT NULL THEN CONCAT('OH-', pt.ownership_history_id) ELSE '—' END AS ownership_ref,
                   pt.raw_timestamp_string AS payment_timestamp,
                   pt.amount
                 FROM payment_transactions pt
                 INNER JOIN cases c ON c.id = pt.case_id
                 LEFT JOIN users u ON u.id = pt.attributed_owner_id
                 WHERE {$caseWhereSql} {$payDateSql}
                   AND pt.decision_status = 'PAID'
                   AND pt.payment_type = 'DAC'
                   AND (
                     EXISTS (SELECT 1 FROM paid_case_reassignments r1 WHERE r1.new_ownership_history_id = pt.ownership_history_id)
                     OR (pt.payment_ts IS NOT NULL AND EXISTS (SELECT 1 FROM paid_case_reassignments r2 WHERE r2.case_id = pt.case_id AND pt.payment_ts >= r2.reassigned_at))
                   )
                 ORDER BY pt.payment_ts DESC, pt.id DESC"
            );
            $stmt->execute(array_merge($params, $payParams));
            $rows = $stmt->fetchAll();
            foreach ($rows as &$r) {
                $r['drill_route'] = '/payments';
            }
            unset($r);

            return [
                'columns' => [
                    ['key' => 'reassignment_code', 'label' => 'Reassignment ID', 'type' => 'code'],
                    ['key' => 'agreement_id', 'label' => 'Agreement ID', 'type' => 'code'],
                    ['key' => 'customer_name', 'label' => 'Customer', 'type' => 'text'],
                    ['key' => 'city', 'label' => 'City', 'type' => 'text'],
                    ['key' => 'bucket', 'label' => 'Bucket', 'type' => 'text'],
                    ['key' => 'transaction_code', 'label' => 'Tx Code', 'type' => 'code'],
                    ['key' => 'source_reference', 'label' => 'UTR / Ref', 'type' => 'code'],
                    ['key' => 'attributed_executive', 'label' => 'Attributed Executive', 'type' => 'text'],
                    ['key' => 'ownership_ref', 'label' => 'Ownership Ref', 'type' => 'code'],
                    ['key' => 'payment_timestamp', 'label' => 'Payment Timestamp', 'type' => 'text'],
                    ['key' => 'amount', 'label' => 'New DAC Paid', 'type' => 'currency'],
                ],
                'rows' => $rows,
                'summary' => [
                    'row_count' => count($rows),
                    'dac_paid' => number_format(array_sum(array_map(fn($x) => (float)$x['amount'], $rows)), 2, '.', ''),
                ],
                'chart' => !empty($rows)
                    ? ['type' => 'bar', 'xKey' => 'attributed_executive', 'series' => [['key' => 'amount', 'label' => 'New DAC Collected', 'color' => 'var(--pay-dac)']]]
                    : null,
            ];
        }

        // Report D: Executive-wise Historical Payment Attribution
        if ($key === 'executive_historical_attribution') {
            $stmt = $pdo->prepare(
                "SELECT
                   pt.attributed_owner_id,
                   COALESCE(u.full_name, 'Unattributed / No Owner') AS executive_name,
                   COALESCE(u.employee_code, '—') AS employee_code,
                   COUNT(DISTINCT pt.case_id) AS unique_cases,
                   COALESCE(SUM(CASE
                     WHEN pt.payment_type = 'DAC' AND pt.decision_status = 'PAID'
                      AND NOT EXISTS (SELECT 1 FROM paid_case_reassignments r1 WHERE r1.new_ownership_history_id = pt.ownership_history_id)
                      AND NOT (pt.payment_ts IS NOT NULL AND EXISTS (SELECT 1 FROM paid_case_reassignments r2 WHERE r2.case_id = pt.case_id AND pt.payment_ts >= r2.reassigned_at))
                     THEN pt.amount ELSE 0.00 END), 0.00) AS historical_dac_paid,
                   COALESCE(SUM(CASE
                     WHEN pt.payment_type = 'DAC' AND pt.decision_status = 'PAID'
                      AND (EXISTS (SELECT 1 FROM paid_case_reassignments r1 WHERE r1.new_ownership_history_id = pt.ownership_history_id)
                           OR (pt.payment_ts IS NOT NULL AND EXISTS (SELECT 1 FROM paid_case_reassignments r2 WHERE r2.case_id = pt.case_id AND pt.payment_ts >= r2.reassigned_at)))
                     THEN pt.amount ELSE 0.00 END), 0.00) AS post_reassign_dac_paid,
                   COALESCE(SUM(CASE WHEN pt.payment_type = 'DAC' AND pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS dac_paid,
                   COALESCE(SUM(CASE WHEN pt.payment_type = 'ECS' AND pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS ecs_paid,
                   COALESCE(SUM(CASE WHEN pt.payment_type = 'SPECIAL' AND pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS special_paid,
                   COALESCE(SUM(CASE WHEN pt.decision_status = 'REVERSED' THEN pt.amount ELSE 0.00 END), 0.00) AS reversed_amount
                 FROM payment_transactions pt
                 INNER JOIN cases c ON c.id = pt.case_id
                 LEFT JOIN users u ON u.id = pt.attributed_owner_id
                 WHERE {$caseWhereSql} {$payDateSql}
                   AND pt.decision_status IN ('PAID','REVERSED')
                 GROUP BY pt.attributed_owner_id, u.full_name, u.employee_code"
            );
            $stmt->execute(array_merge($params, $payParams));
            $rows = $stmt->fetchAll();

            // Sum unique POS per attributed owner without multiplying by payment rows
            $posStmt = $pdo->prepare(
                "SELECT
                   sub.owner_id,
                   COALESCE(SUM(c2.principal_outstanding), 0.00) AS total_pos
                 FROM (
                   SELECT DISTINCT pt.attributed_owner_id AS owner_id, pt.case_id
                   FROM payment_transactions pt
                   INNER JOIN cases c ON c.id = pt.case_id
                   WHERE {$caseWhereSql} {$payDateSql}
                     AND pt.decision_status IN ('PAID','REVERSED')
                 ) sub
                 INNER JOIN cases c2 ON c2.id = sub.case_id
                 GROUP BY sub.owner_id"
            );
            $posStmt->execute(array_merge($params, $payParams));
            $posMap = [];
            foreach ($posStmt->fetchAll() as $p) {
                $k = $p['owner_id'] === null ? 'UNATTRIBUTED' : (string)$p['owner_id'];
                $posMap[$k] = $p['total_pos'];
            }

            foreach ($rows as &$r) {
                $k = $r['attributed_owner_id'] === null ? 'UNATTRIBUTED' : (string)$r['attributed_owner_id'];
                $r['total_pos'] = $posMap[$k] ?? '0.00';
                $r['case_count'] = (int)$r['unique_cases'];
                $r['total_paid'] = AllocationEngine::paiseToDecimal(
                    AllocationEngine::toPaise((string)$r['dac_paid'])
                    + AllocationEngine::toPaise((string)$r['ecs_paid'])
                    + AllocationEngine::toPaise((string)$r['special_paid'])
                );
                $r['drill_route'] = '/payments';
                unset($r['attributed_owner_id']);
            }
            unset($r);
            $rows = self::sortCategoryRows($rows, $sortBy);

            return [
                'columns' => [
                    ['key' => 'executive_name', 'label' => 'Executive', 'type' => 'text'],
                    ['key' => 'employee_code', 'label' => 'Code', 'type' => 'code'],
                    ['key' => 'unique_cases', 'label' => 'Attributed Cases', 'type' => 'count'],
                    ['key' => 'total_pos', 'label' => 'Unique Case POS', 'type' => 'currency'],
                    ['key' => 'historical_dac_paid', 'label' => 'Historical DAC Paid', 'type' => 'currency'],
                    ['key' => 'post_reassign_dac_paid', 'label' => 'Post-Reassign DAC Paid', 'type' => 'currency'],
                    ['key' => 'dac_paid', 'label' => 'Total DAC Paid', 'type' => 'currency'],
                    ['key' => 'ecs_paid', 'label' => 'ECS Paid', 'type' => 'currency'],
                    ['key' => 'special_paid', 'label' => 'SPECIAL Paid', 'type' => 'currency'],
                    ['key' => 'total_paid', 'label' => 'Total Paid', 'type' => 'currency'],
                    ['key' => 'reversed_amount', 'label' => 'Reversed', 'type' => 'currency'],
                ],
                'rows' => $rows,
                'summary' => [
                    'dac_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['dac_paid']), $rows))),
                    'ecs_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['ecs_paid']), $rows))),
                    'special_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['special_paid']), $rows))),
                    'total_paid' => AllocationEngine::paiseToDecimal(array_sum(array_map(fn($x) => AllocationEngine::toPaise((string)$x['total_paid']), $rows))),
                ],
                'chart' => [
                    'type' => 'bar',
                    'xKey' => 'executive_name',
                    'series' => [
                        ['key' => 'historical_dac_paid', 'label' => 'Historical DAC', 'color' => 'var(--pay-dac)'],
                        ['key' => 'post_reassign_dac_paid', 'label' => 'Post-Reassign DAC', 'color' => 'var(--pay-ecs)'],
                    ],
                ],
            ];
        }

        // Paid / Unpaid / Allocation Gap by City and Bucket (C3/M2 mutually exclusive semantics + M1 sorting)
        if (in_array($key, ['unpaid_city_bucket', 'paid_city_bucket', 'allocation_gap_analysis'], true)) {
            $filterCond = match ($key) {
                'unpaid_city_bucket' => "AND {$isUnpaidCond}",
                'paid_city_bucket' => "AND {$isPaidCond}",
                default => '',
            };
            $stmt = $pdo->prepare(
                "SELECT
                   c.city,
                   c.bucket,
                   COUNT(*) AS case_count,
                   COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos,
                   SUM(CASE WHEN c.current_owner_id IS NOT NULL THEN 1 ELSE 0 END) AS assigned_count,
                   SUM(CASE WHEN c.current_owner_id IS NULL THEN 1 ELSE 0 END) AS unassigned_count,
                   COALESCE(SUM(CASE WHEN c.current_owner_id IS NULL THEN c.principal_outstanding ELSE 0.00 END), 0.00) AS unassigned_pos
                 FROM cases c
                 WHERE {$caseWhereSql} {$filterCond}
                 GROUP BY c.city, c.bucket"
            );
            $stmt->execute($params);
            $rows = $stmt->fetchAll();
            foreach ($rows as &$r) {
                $r['gap_pct'] = (int)$r['case_count'] > 0 ? round(((int)$r['unassigned_count'] / (int)$r['case_count']) * 100, 1) : 0;
                $r['unpaid_pos'] = $key === 'unpaid_city_bucket' ? $r['total_pos'] : $r['unassigned_pos'];
                $r['drill_route'] = '/cases?city=' . urlencode((string)$r['city']) . '&bucket=' . urlencode((string)$r['bucket']);
            }
            unset($r);
            $rows = self::sortCategoryRows($rows, $sortBy);
            return [
                'columns' => [
                    ['key' => 'city', 'label' => 'City', 'type' => 'text'],
                    ['key' => 'bucket', 'label' => 'Bucket', 'type' => 'text'],
                    ['key' => 'case_count', 'label' => 'Cases', 'type' => 'count'],
                    ['key' => 'total_pos', 'label' => 'Total POS', 'type' => 'currency'],
                    ['key' => 'assigned_count', 'label' => 'Assigned', 'type' => 'count'],
                    ['key' => 'unassigned_count', 'label' => 'Unassigned', 'type' => 'count'],
                    ['key' => 'unassigned_pos', 'label' => 'Unassigned POS', 'type' => 'currency'],
                    ['key' => 'gap_pct', 'label' => 'Unassigned Gap %', 'type' => 'percent'],
                ],
                'rows' => $rows,
                'summary' => self::summarizeCaseRows($rows),
                'chart' => ['type' => 'bar', 'xKey' => 'city', 'series' => [['key' => 'total_pos', 'label' => 'Total POS', 'color' => 'var(--brand-primary)']]],
            ];
        }

        // Remaining operational reports
        $rows = [];
        $columns = [];
        if ($key === 'released_by_executive') {
            $stmt = $pdo->prepare(
                "SELECT
                   u.full_name AS executive_name, u.employee_code,
                   COUNT(*) AS total_requests,
                   SUM(CASE WHEN rr.status = 'APPROVED' THEN 1 ELSE 0 END) AS approved_count,
                   SUM(CASE WHEN rr.status = 'PENDING' THEN 1 ELSE 0 END) AS pending_count,
                   SUM(CASE WHEN rr.status = 'NEEDS_CLARIFICATION' THEN 1 ELSE 0 END) AS clarification_count,
                   SUM(CASE WHEN rr.status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected_count,
                   COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos
                 FROM release_requests rr
                 INNER JOIN users u ON u.id = rr.requested_by
                 INNER JOIN cases c ON c.id = rr.case_id
                 WHERE {$caseWhereSql}
                 GROUP BY u.id, u.full_name, u.employee_code
                 ORDER BY total_requests DESC"
            );
            $stmt->execute($params);
            $rows = $stmt->fetchAll();
            $columns = [
                ['key' => 'executive_name', 'label' => 'Executive', 'type' => 'text'],
                ['key' => 'employee_code', 'label' => 'Code', 'type' => 'code'],
                ['key' => 'total_requests', 'label' => 'Total Requests', 'type' => 'count'],
                ['key' => 'approved_count', 'label' => 'Approved', 'type' => 'count'],
                ['key' => 'pending_count', 'label' => 'Pending', 'type' => 'count'],
                ['key' => 'clarification_count', 'label' => 'Clarification', 'type' => 'count'],
                ['key' => 'rejected_count', 'label' => 'Rejected', 'type' => 'count'],
                ['key' => 'total_pos', 'label' => 'Total POS', 'type' => 'currency'],
            ];
        } elseif ($key === 'ready_to_assign_ageing') {
            $stmt = $pdo->prepare(
                "SELECT
                   c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding,
                   DATEDIFF(UTC_TIMESTAMP(), COALESCE(rr.decided_at, c.updated_at)) AS days_in_pool,
                   COALESCE(rr.reason_text, 'Pool entry') AS release_reason
                 FROM cases c
                 LEFT JOIN release_requests rr ON rr.id = (
                   SELECT r2.id FROM release_requests r2 WHERE r2.case_id = c.id AND r2.status = 'APPROVED' ORDER BY r2.decided_at DESC LIMIT 1
                 )
                 WHERE {$caseWhereSql} AND c.case_status = 'READY_TO_ASSIGN'
                 ORDER BY days_in_pool DESC, c.principal_outstanding DESC"
            );
            $stmt->execute($params);
            $rows = $stmt->fetchAll();
            $columns = [
                ['key' => 'agreement_id', 'label' => 'Agreement ID', 'type' => 'code'],
                ['key' => 'customer_name', 'label' => 'Customer', 'type' => 'text'],
                ['key' => 'city', 'label' => 'City', 'type' => 'text'],
                ['key' => 'bucket', 'label' => 'Bucket', 'type' => 'text'],
                ['key' => 'principal_outstanding', 'label' => 'POS', 'type' => 'currency'],
                ['key' => 'days_in_pool', 'label' => 'Days in Pool', 'type' => 'count'],
                ['key' => 'release_reason', 'label' => 'Release Reason', 'type' => 'text'],
            ];
        } elseif ($key === 'ownership_duration') {
            $stmt = $pdo->prepare(
                "SELECT
                   c.agreement_id, c.city, c.bucket, c.principal_outstanding,
                   u.full_name AS owner_name, u.employee_code AS owner_code,
                   o.assignment_type, o.assigned_at, o.released_at,
                   DATEDIFF(COALESCE(o.released_at, UTC_TIMESTAMP()), o.assigned_at) AS duration_days
                 FROM case_ownership_history o
                 INNER JOIN cases c ON c.id = o.case_id
                 INNER JOIN users u ON u.id = o.owner_id
                 WHERE {$caseWhereSql}
                 ORDER BY o.assigned_at DESC LIMIT 500"
            );
            $stmt->execute($params);
            $rows = $stmt->fetchAll();
            $columns = [
                ['key' => 'agreement_id', 'label' => 'Agreement ID', 'type' => 'code'],
                ['key' => 'owner_name', 'label' => 'Owner', 'type' => 'text'],
                ['key' => 'city', 'label' => 'City', 'type' => 'text'],
                ['key' => 'bucket', 'label' => 'Bucket', 'type' => 'text'],
                ['key' => 'principal_outstanding', 'label' => 'POS', 'type' => 'currency'],
                ['key' => 'assignment_type', 'label' => 'Assignment Type', 'type' => 'text'],
                ['key' => 'duration_days', 'label' => 'Duration (Days)', 'type' => 'count'],
                ['key' => 'assigned_at', 'label' => 'Assigned At (UTC)', 'type' => 'text'],
            ];
        } elseif ($key === 'transfer_history') {
            $stmt = $pdo->prepare(
                "SELECT
                   tr.id AS transfer_id, u1.full_name AS from_executive, u2.full_name AS to_executive,
                   tr.status, tr.reason, COUNT(tri.id) AS case_count,
                   COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos, tr.created_at
                 FROM transfer_requests tr
                 INNER JOIN users u1 ON u1.id = tr.requesting_user_id
                 INNER JOIN users u2 ON u2.id = tr.receiving_user_id
                 LEFT JOIN transfer_request_items tri ON tri.transfer_request_id = tr.id
                 LEFT JOIN cases c ON c.id = tri.case_id
                 WHERE tr.organization_id = :org_id
                 GROUP BY tr.id, u1.full_name, u2.full_name, tr.status, tr.reason, tr.created_at
                 ORDER BY tr.created_at DESC LIMIT 200"
            );
            $stmt->execute([':org_id' => $orgId]);
            $rows = $stmt->fetchAll();
            $columns = [
                ['key' => 'transfer_id', 'label' => 'Transfer ID', 'type' => 'count'],
                ['key' => 'from_executive', 'label' => 'From', 'type' => 'text'],
                ['key' => 'to_executive', 'label' => 'To', 'type' => 'text'],
                ['key' => 'status', 'label' => 'Status', 'type' => 'text'],
                ['key' => 'case_count', 'label' => 'Cases', 'type' => 'count'],
                ['key' => 'total_pos', 'label' => 'POS', 'type' => 'currency'],
                ['key' => 'reason', 'label' => 'Reason', 'type' => 'text'],
            ];
        } elseif ($key === 'payment_attribution_history') {
            $stmt = $pdo->prepare(
                "SELECT
                   pt.transaction_code, c.agreement_id, pt.payment_type, pt.amount,
                   pt.decision_status, pt.attribution_status,
                   COALESCE(u.full_name, 'Unattributed') AS attributed_owner,
                   pt.raw_timestamp_string
                 FROM payment_transactions pt
                 INNER JOIN cases c ON c.id = pt.case_id
                 LEFT JOIN users u ON u.id = pt.attributed_owner_id
                 WHERE {$caseWhereSql} {$payDateSql}
                 ORDER BY pt.created_at DESC LIMIT 500"
            );
            $stmt->execute(array_merge($params, $payParams));
            $rows = $stmt->fetchAll();
            $columns = [
                ['key' => 'transaction_code', 'label' => 'Tx Code', 'type' => 'code'],
                ['key' => 'agreement_id', 'label' => 'Agreement ID', 'type' => 'code'],
                ['key' => 'payment_type', 'label' => 'Type', 'type' => 'text'],
                ['key' => 'amount', 'label' => 'Amount', 'type' => 'currency'],
                ['key' => 'decision_status', 'label' => 'Decision', 'type' => 'text'],
                ['key' => 'attribution_status', 'label' => 'Attribution', 'type' => 'text'],
                ['key' => 'attributed_owner', 'label' => 'Attributed Owner', 'type' => 'text'],
                ['key' => 'raw_timestamp_string', 'label' => 'Payment Timestamp', 'type' => 'text'],
            ];
        } elseif (in_array($key, ['city_emi_performance', 'emi_shortfall_analysis', 'target_drr_tracker'], true)) {
            $payDateClauses = [];
            if (!empty($query['date_from']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$query['date_from']) === 1) {
                $payDateClauses[] = "CONVERT_TZ(pt.payment_ts, '+00:00', '+05:30') >= :df";
            }
            if (!empty($query['date_to']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$query['date_to']) === 1) {
                $payDateClauses[] = "CONVERT_TZ(pt.payment_ts, '+00:00', '+05:30') <= :dt";
            }
            $bundle = EmiAnalyticsService::computeBundle($pdo, $orgId, $caseWhereSql, $params, $payDateClauses, $payParams, $query);

            if ($key === 'city_emi_performance') {
                return [
                    'columns' => [
                        ['key' => 'priority_rank', 'label' => 'Priority #', 'type' => 'count'],
                        ['key' => 'city', 'label' => 'City', 'type' => 'text'],
                        ['key' => 'case_count', 'label' => 'Loan Count', 'type' => 'count'],
                        ['key' => 'total_pos', 'label' => 'Total POS', 'type' => 'currency'],
                        ['key' => 'dac_collection', 'label' => 'DAC Paid', 'type' => 'currency'],
                        ['key' => 'ecs_collection', 'label' => 'ECS Paid', 'type' => 'currency'],
                        ['key' => 'special_collection', 'label' => 'SPECIAL Paid', 'type' => 'currency'],
                        ['key' => 'total_paid_collection', 'label' => 'Total Paid', 'type' => 'currency'],
                        ['key' => 'total_remaining_pos', 'label' => 'Rem. POS', 'type' => 'currency'],
                        ['key' => 'total_remaining_foreclosure', 'label' => 'Rem. FC', 'type' => 'currency'],
                        ['key' => 'total_emis_sum', 'label' => 'Total EMIs', 'type' => 'decimal'],
                        ['key' => 'main_paid_pos', 'label' => 'Main Paid POS', 'type' => 'currency'],
                        ['key' => 'main_paid_pct', 'label' => 'Main %', 'type' => 'percent'],
                        ['key' => 'team_paid_pos', 'label' => 'Team Paid POS', 'type' => 'currency'],
                        ['key' => 'team_paid_pct', 'label' => 'Team %', 'type' => 'percent'],
                        ['key' => 'main_rollback_pos', 'label' => 'Main Rollback POS', 'type' => 'currency'],
                        ['key' => 'main_rollback_pct', 'label' => 'Main RB %', 'type' => 'percent'],
                        ['key' => 'team_rollback_pos', 'label' => 'Team Rollback POS', 'type' => 'currency'],
                        ['key' => 'team_rollback_pct', 'label' => 'Team RB %', 'type' => 'percent'],
                    ],
                    'rows' => $bundle['city_performance'],
                    'summary' => [
                        'total_cases' => $bundle['banking_summary']['total_cases'],
                        'total_pos' => $bundle['banking_summary']['total_pos'],
                        'total_paid_collection' => $bundle['banking_summary']['total_paid_collection'],
                        'total_remaining_pos' => $bundle['banking_summary']['total_remaining_pos'],
                        'total_remaining_foreclosure' => $bundle['banking_summary']['total_remaining_foreclosure'],
                        'total_emis_sum' => $bundle['banking_summary']['total_emis_sum'],
                        'main_paid_pos' => $bundle['banking_summary']['main_paid_pos'],
                        'main_paid_pct' => $bundle['banking_summary']['main_paid_pct'],
                        'team_paid_pos' => $bundle['banking_summary']['team_paid_pos'],
                        'team_paid_pct' => $bundle['banking_summary']['team_paid_pct'],
                        'main_rollback_pos' => $bundle['banking_summary']['main_rollback_pos'],
                        'team_rollback_pos' => $bundle['banking_summary']['team_rollback_pos'],
                    ],
                    'chart' => [
                        'type' => 'bar',
                        'xKey' => 'city',
                        'series' => [
                            ['key' => 'main_paid_pos', 'label' => 'Main Paid POS', 'color' => 'var(--brand-primary)'],
                            ['key' => 'team_paid_pos', 'label' => 'Team Paid POS', 'color' => 'var(--pay-ecs)'],
                            ['key' => 'main_rollback_pos', 'label' => 'Main Rollback POS', 'color' => 'var(--pay-special)'],
                        ],
                    ],
                ];
            }

            if ($key === 'emi_shortfall_analysis') {
                $sRows = array_map(static function (array $r): array {
                    $r['drill_route'] = '/cases?q=' . urlencode((string)$r['agreement_id']);
                    return $r;
                }, $bundle['shortfall_cases']);
                return [
                    'columns' => [
                        ['key' => 'agreement_id', 'label' => 'Loan / Agreement ID', 'type' => 'code'],
                        ['key' => 'customer_name', 'label' => 'Customer', 'type' => 'text'],
                        ['key' => 'city', 'label' => 'City', 'type' => 'text'],
                        ['key' => 'bucket', 'label' => 'Bucket', 'type' => 'code'],
                        ['key' => 'principal_outstanding', 'label' => 'POS', 'type' => 'currency'],
                        ['key' => 'emi_amount', 'label' => 'EMI', 'type' => 'currency'],
                        ['key' => 'bcc_pending', 'label' => 'BCC Pending', 'type' => 'currency'],
                        ['key' => 'penal_pending', 'label' => 'Penal Pending', 'type' => 'currency'],
                        ['key' => 'approximate_foreclosure_amount', 'label' => 'Approx Foreclosure', 'type' => 'currency'],
                        ['key' => 'dac_paid', 'label' => 'DAC Paid', 'type' => 'currency'],
                        ['key' => 'ecs_paid', 'label' => 'ECS Paid', 'type' => 'currency'],
                        ['key' => 'special_paid', 'label' => 'SPECIAL Paid', 'type' => 'currency'],
                        ['key' => 'total_paid_amount', 'label' => 'Total Paid', 'type' => 'currency'],
                        ['key' => 'remaining_pos', 'label' => 'Rem. POS', 'type' => 'currency'],
                        ['key' => 'remaining_foreclosure', 'label' => 'Rem. FC', 'type' => 'currency'],
                        ['key' => 'total_emis', 'label' => 'Total EMI', 'type' => 'decimal'],
                        ['key' => 'full_emis_paid', 'label' => 'Full EMIs', 'type' => 'count'],
                        ['key' => 'emi_1_short', 'label' => '1 EMI Short', 'type' => 'currency'],
                        ['key' => 'emi_2_short', 'label' => '2 EMI Short', 'type' => 'currency'],
                        ['key' => 'emi_3_short', 'label' => '3 EMI Short', 'type' => 'currency'],
                        ['key' => 'emi_4_short', 'label' => '4 EMI Short', 'type' => 'currency'],
                        ['key' => 'emi_5_short', 'label' => '5 EMI Short', 'type' => 'currency'],
                    ],
                    'rows' => $sRows,
                    'summary' => [
                        'shortfall_cases' => $bundle['banking_summary']['shortfall_cases_count'],
                        'total_paid_collection' => $bundle['banking_summary']['total_paid_collection'],
                        'total_remaining_pos' => $bundle['banking_summary']['total_remaining_pos'],
                        'total_emis_sum' => $bundle['banking_summary']['total_emis_sum'],
                        'emi_1_short_total' => $bundle['banking_summary']['emi_1_short_total'],
                        'emi_2_short_total' => $bundle['banking_summary']['emi_2_short_total'],
                        'emi_3_short_total' => $bundle['banking_summary']['emi_3_short_total'],
                        'total_shortfall' => $bundle['banking_summary']['total_shortfall'],
                    ],
                    'chart' => null,
                ];
            }

            // target_drr_tracker
            $dRows = [];
            foreach ($bundle['city_performance'] as $cityRow) {
                foreach ($cityRow['target_evaluations'] as $te) {
                    $dRows[] = [
                        'priority_rank' => $cityRow['priority_rank'],
                        'city' => $cityRow['city'],
                        'case_count' => $cityRow['case_count'],
                        'total_pos' => $cityRow['total_pos'],
                        'main_paid_pos' => $cityRow['main_paid_pos'],
                        'target_name' => $te['target_name'],
                        'target_percentage' => $te['target_percentage'],
                        'end_date' => $te['end_date'],
                        'remaining_days' => $te['remaining_days'],
                        'target_pos' => $te['target_pos'],
                        'main_needed_pos' => $te['main_needed_pos'],
                        'main_drr' => $te['main_drr'],
                        'team_needed_pos' => $te['team_needed_pos'],
                        'team_drr' => $te['team_drr'],
                    ];
                }
            }
            return [
                'columns' => [
                    ['key' => 'priority_rank', 'label' => 'Priority #', 'type' => 'count'],
                    ['key' => 'city', 'label' => 'City', 'type' => 'text'],
                    ['key' => 'case_count', 'label' => 'Loan Count', 'type' => 'count'],
                    ['key' => 'target_name', 'label' => 'Target Milestone', 'type' => 'text'],
                    ['key' => 'target_percentage', 'label' => 'Target %', 'type' => 'percent'],
                    ['key' => 'end_date', 'label' => 'End Date', 'type' => 'code'],
                    ['key' => 'remaining_days', 'label' => 'Days Left', 'type' => 'count'],
                    ['key' => 'target_pos', 'label' => 'Target POS', 'type' => 'currency'],
                    ['key' => 'main_needed_pos', 'label' => 'Main Needed POS', 'type' => 'currency'],
                    ['key' => 'main_drr', 'label' => 'Main DRR', 'type' => 'currency'],
                    ['key' => 'team_needed_pos', 'label' => 'Team Needed POS', 'type' => 'currency'],
                    ['key' => 'team_drr', 'label' => 'Team DRR', 'type' => 'currency'],
                ],
                'rows' => $dRows,
                'summary' => [
                    'active_targets' => count($bundle['active_targets']),
                    'total_pos' => $bundle['banking_summary']['total_pos'],
                    'main_paid_pos' => $bundle['banking_summary']['main_paid_pos'],
                ],
                'chart' => null,
            ];
        } elseif ($key === 'pivot_master_portfolio') {
            $pivotRows = OwnershipLedgerController::buildPivotMasterRows($pdo, $ctx, $query);
            $totalPosP = 0;
            $totalPaidP = 0;
            foreach ($pivotRows as $pr) {
                $totalPosP += AllocationEngine::toPaise((string)$pr['principal_outstanding']);
                $totalPaidP += AllocationEngine::toPaise((string)$pr['total_paid']);
            }
            return [
                'columns' => [
                    ['key' => 'agreement_id', 'label' => 'Agreement ID', 'type' => 'code'],
                    ['key' => 'client_name', 'label' => 'Client', 'type' => 'text'],
                    ['key' => 'customer_name', 'label' => 'Customer', 'type' => 'text'],
                    ['key' => 'city', 'label' => 'City', 'type' => 'text'],
                    ['key' => 'bucket', 'label' => 'Bucket', 'type' => 'code'],
                    ['key' => 'assignment_status', 'label' => 'Assignment', 'type' => 'text'],
                    ['key' => 'current_owner_name', 'label' => 'Current Owner', 'type' => 'text'],
                    ['key' => 'owner_count', 'label' => 'Owners (#)', 'type' => 'count'],
                    ['key' => 'never_assigned_flag', 'label' => 'Never Assigned', 'type' => 'code'],
                    ['key' => 'first_assigned_date_ist', 'label' => 'First Assigned (IST)', 'type' => 'code'],
                    ['key' => 'current_since_date_ist', 'label' => 'Current Since (IST)', 'type' => 'code'],
                    ['key' => 'prior_owners_chain', 'label' => 'Owners Chain', 'type' => 'text'],
                    ['key' => 'payment_state', 'label' => 'Payment State', 'type' => 'text'],
                    ['key' => 'pos_range_band', 'label' => 'POS Band', 'type' => 'text'],
                    ['key' => 'emi_range_band', 'label' => 'EMI Band', 'type' => 'text'],
                    ['key' => 'emi_amount', 'label' => 'EMI', 'type' => 'currency'],
                    ['key' => 'principal_outstanding', 'label' => 'POS', 'type' => 'currency'],
                    ['key' => 'dac_paid', 'label' => 'DAC Paid', 'type' => 'currency'],
                    ['key' => 'ecs_paid', 'label' => 'ECS Paid', 'type' => 'currency'],
                    ['key' => 'special_paid', 'label' => 'SPECIAL Paid', 'type' => 'currency'],
                    ['key' => 'total_paid', 'label' => 'Total Paid', 'type' => 'currency'],
                    ['key' => 'remaining_pos', 'label' => 'Rem. POS', 'type' => 'currency'],
                    ['key' => 'total_emis', 'label' => 'Total EMIs', 'type' => 'decimal'],
                    ['key' => 'qualifies_main_paid', 'label' => 'Main Paid', 'type' => 'code'],
                    ['key' => 'qualifies_team_paid', 'label' => 'Team Paid', 'type' => 'code'],
                ],
                'rows' => $pivotRows,
                'summary' => [
                    'total_cases' => count($pivotRows),
                    'total_pos' => AllocationEngine::paiseToDecimal($totalPosP),
                    'total_paid' => AllocationEngine::paiseToDecimal($totalPaidP),
                ],
                'chart' => null,
            ];
        } else {
            // allocation_performance
            $stmt = $pdo->prepare(
                "SELECT
                   ab.id AS batch_id, ab.method_code, ab.source_mode, ab.status,
                   ab.allocated_cases_count, ab.allocated_pos, ab.imbalance_spread_pos, ab.imbalance_cv_pct,
                   u.full_name AS operator_name, ab.committed_at
                 FROM allocation_batches ab
                 INNER JOIN users u ON u.id = ab.created_by
                 WHERE ab.organization_id = :org_id
                 ORDER BY ab.created_at DESC LIMIT 200"
            );
            $stmt->execute([':org_id' => $orgId]);
            $rows = $stmt->fetchAll();
            $columns = [
                ['key' => 'batch_id', 'label' => 'Batch ID', 'type' => 'count'],
                ['key' => 'method_code', 'label' => 'Algorithm', 'type' => 'text'],
                ['key' => 'source_mode', 'label' => 'Source', 'type' => 'text'],
                ['key' => 'status', 'label' => 'Status', 'type' => 'text'],
                ['key' => 'allocated_cases_count', 'label' => 'Allocated Cases', 'type' => 'count'],
                ['key' => 'allocated_pos', 'label' => 'Allocated POS', 'type' => 'currency'],
                ['key' => 'imbalance_spread_pos', 'label' => 'Spread POS', 'type' => 'currency'],
                ['key' => 'imbalance_cv_pct', 'label' => 'CV %', 'type' => 'percent'],
                ['key' => 'operator_name', 'label' => 'Operator', 'type' => 'text'],
            ];
        }

        return [
            'columns' => $columns,
            'rows' => $rows,
            'summary' => ['row_count' => count($rows)],
            'chart' => null,
        ];
    }

    private static function sortCategoryRows(array $rows, string $sortBy): array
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
            $posA = (float)($a['total_pos'] ?? $a['active_pos'] ?? $a['dac_paid'] ?? 0);
            $posB = (float)($b['total_pos'] ?? $b['active_pos'] ?? $b['dac_paid'] ?? 0);
            $cntA = (int)($a['case_count'] ?? $a['active_cases'] ?? $a['unique_cases'] ?? 0);
            $cntB = (int)($b['case_count'] ?? $b['active_cases'] ?? $b['unique_cases'] ?? 0);
            $lblA = (string)($a['dimension'] ?? $a['executive_name'] ?? $a['city'] ?? $a['dim_a'] ?? '');
            $lblB = (string)($b['dimension'] ?? $b['executive_name'] ?? $b['city'] ?? $b['dim_a'] ?? '');

            if ($sortBy === 'case_count_desc' && $cntA !== $cntB) {
                return $cntB <=> $cntA;
            } elseif ($sortBy === 'unpaid_count_desc') {
                $d = (int)($b['unpaid_count'] ?? $cntB) <=> (int)($a['unpaid_count'] ?? $cntA);
                if ($d !== 0) return $d;
            } elseif ($sortBy === 'unpaid_pos_desc') {
                $d = (float)($b['unpaid_pos'] ?? $posB) <=> (float)($a['unpaid_pos'] ?? $posA);
                if ($d !== 0) return $d;
            } elseif ($sortBy === 'paid_count_desc') {
                $d = (int)($b['paid_count'] ?? 0) <=> (int)($a['paid_count'] ?? 0);
                if ($d !== 0) return $d;
            } elseif ($sortBy === 'bucket_asc') {
                $ba = (string)($a['bucket'] ?? $a['dimension'] ?? '');
                $bb = (string)($b['bucket'] ?? $b['dimension'] ?? '');
                $d = $bucketRank($ba) <=> $bucketRank($bb);
                if ($d !== 0) return $d;
                $c = strcmp($ba, $bb);
                if ($c !== 0) return $c;
            } elseif ($sortBy === 'city_asc') {
                $c = strcmp((string)($a['city'] ?? $lblA), (string)($b['city'] ?? $lblB));
                if ($c !== 0) return $c;
            } elseif ($sortBy === 'executive_asc') {
                $c = strcmp((string)($a['executive_name'] ?? $lblA), (string)($b['executive_name'] ?? $lblB));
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

    private static function summarizeCaseRows(array $rows): array
    {
        return [
            'total_cases' => array_sum(array_map(fn($r) => (int)($r['case_count'] ?? 0), $rows)),
            'total_pos' => number_format(array_sum(array_map(fn($r) => (float)($r['total_pos'] ?? 0), $rows)), 2, '.', ''),
        ];
    }
}
