<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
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
        ['key' => 'rollback_city_bucket', 'category' => 'Portfolio Status & Lifecycle', 'title' => 'Rollback by City and Bucket', 'description' => 'Post-settlement rollback cases, POS, and original payment amounts by City & Bucket.', 'has_payment_columns' => true],
        ['key' => 'released_by_executive', 'category' => 'Portfolio Status & Lifecycle', 'title' => 'Released Cases by Executive', 'description' => 'Release request volumes (Pending, Clarification, Approved, Rejected, Withdrawn) by executive.', 'has_payment_columns' => false],
        ['key' => 'ready_to_assign_ageing', 'category' => 'Portfolio Status & Lifecycle', 'title' => 'Ready-to-Assign Ageing', 'description' => 'Approved released pool cases grouped by ageing bucket (0–2d, 3–7d, 8–14d, 15+d) with POS.', 'has_payment_columns' => false],
        ['key' => 'ownership_duration', 'category' => 'Audit & Operational Analytics', 'title' => 'Ownership Duration', 'description' => 'Half-open ownership intervals [assigned_at, released_at) with exact duration days.', 'has_payment_columns' => false],
        ['key' => 'transfer_history', 'category' => 'Audit & Operational Analytics', 'title' => 'Transfer History', 'description' => 'Batch and direct transfer request audit log with status, case count, and POS.', 'has_payment_columns' => false],
        ['key' => 'payment_attribution_history', 'category' => 'Audit & Operational Analytics', 'title' => 'Payment Attribution History', 'description' => 'Timestamp-based ownership attribution ledger and manual exception resolutions.', 'has_payment_columns' => true],
        ['key' => 'allocation_performance', 'category' => 'Audit & Operational Analytics', 'title' => 'Allocation Performance', 'description' => 'Committed allocation batches with algorithm, case count, POS, and spread metrics.', 'has_payment_columns' => false],
        ['key' => 'executive_workload_comparison', 'category' => 'Audit & Operational Analytics', 'title' => 'Executive Workload Comparison', 'description' => 'Active cases, active POS, capacity utilization %, and separate DAC/ECS/SPECIAL totals.', 'has_payment_columns' => true],
        ['key' => 'allocation_gap_analysis', 'category' => 'Audit & Operational Analytics', 'title' => 'Allocation Gap Analysis', 'description' => 'City + Bucket assignment penetration %, unassigned count/POS, and pool backlog.', 'has_payment_columns' => false],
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

            // Separate payments per executive (DAC, ECS, SPECIAL never combined; includes of which rollback DAC)
            $pStmt = $pdo->prepare(
                "SELECT
                   pt.attributed_owner_id AS user_id,
                   COALESCE(SUM(CASE WHEN pt.payment_type = 'DAC' AND pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS dac_paid,
                   COALESCE(SUM(CASE WHEN pt.payment_type = 'DAC' AND pt.decision_status = 'PAID' AND pt.is_rollback_payment = 1 THEN pt.amount ELSE 0.00 END), 0.00) AS of_which_rollback_dac,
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
                $r['of_which_rollback_dac'] = $payMap[$uid]['of_which_rollback_dac'] ?? '0.00';
                $r['ecs_paid'] = $payMap[$uid]['ecs_paid'] ?? '0.00';
                $r['special_paid'] = $payMap[$uid]['special_paid'] ?? '0.00';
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
                    ['key' => 'of_which_rollback_dac', 'label' => 'of which Rollback (DAC)', 'type' => 'currency'],
                    ['key' => 'ecs_paid', 'label' => 'ECS Paid', 'type' => 'currency'],
                    ['key' => 'special_paid', 'label' => 'SPECIAL Paid', 'type' => 'currency'],
                ],
                'rows' => $rows,
                'summary' => [
                    'total_cases' => array_sum(array_map(fn($x) => (int)$x['active_cases'], $rows)),
                    'total_pos' => number_format(array_sum(array_map(fn($x) => (float)$x['active_pos'], $rows)), 2, '.', ''),
                    'dac_paid' => number_format(array_sum(array_map(fn($x) => (float)$x['dac_paid'], $rows)), 2, '.', ''),
                    'of_which_rollback_dac' => number_format(array_sum(array_map(fn($x) => (float)$x['of_which_rollback_dac'], $rows)), 2, '.', ''),
                    'ecs_paid' => number_format(array_sum(array_map(fn($x) => (float)$x['ecs_paid'], $rows)), 2, '.', ''),
                    'special_paid' => number_format(array_sum(array_map(fn($x) => (float)$x['special_paid'], $rows)), 2, '.', ''),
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
                   COALESCE(SUM(CASE WHEN pt.payment_type = 'DAC' AND pt.decision_status = 'PAID' AND pt.is_rollback_payment = 1 THEN pt.amount ELSE 0.00 END), 0.00) AS of_which_rollback_dac,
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
                $r['drill_route'] = '/payments';
            }
            unset($r);

            $columns = [
                ['key' => 'dim_a', 'label' => str_contains($key, 'employee') || str_contains($key, 'executive') ? 'Executive' : (str_contains($key, 'bucket_dac') ? 'Bucket' : 'City'), 'type' => 'text'],
                ['key' => 'dim_b', 'label' => str_contains($key, 'city_bucket') || str_contains($key, 'employee_bucket') ? 'Bucket' : (str_contains($key, 'employee_city') ? 'City' : 'Code / Group'), 'type' => 'text'],
                ['key' => 'unique_cases', 'label' => 'Unique Cases', 'type' => 'count'],
                ['key' => 'dac_paid', 'label' => 'DAC Paid', 'type' => 'currency'],
                ['key' => 'of_which_rollback_dac', 'label' => 'of which Rollback (DAC)', 'type' => 'currency'],
                ['key' => 'dac_count', 'label' => 'DAC Tx', 'type' => 'count'],
                ['key' => 'ecs_paid', 'label' => 'ECS Paid', 'type' => 'currency'],
                ['key' => 'ecs_count', 'label' => 'ECS Tx', 'type' => 'count'],
                ['key' => 'special_paid', 'label' => 'SPECIAL Paid', 'type' => 'currency'],
                ['key' => 'special_count', 'label' => 'SPECIAL Tx', 'type' => 'count'],
                ['key' => 'pending_amount', 'label' => 'Pending Review', 'type' => 'currency'],
                ['key' => 'reversed_amount', 'label' => 'Reversed', 'type' => 'currency'],
            ];

            return [
                'columns' => $columns,
                'rows' => $rows,
                'summary' => [
                    'dac_paid' => number_format(array_sum(array_map(fn($x) => (float)$x['dac_paid'], $rows)), 2, '.', ''),
                    'of_which_rollback_dac' => number_format(array_sum(array_map(fn($x) => (float)$x['of_which_rollback_dac'], $rows)), 2, '.', ''),
                    'ecs_paid' => number_format(array_sum(array_map(fn($x) => (float)$x['ecs_paid'], $rows)), 2, '.', ''),
                    'special_paid' => number_format(array_sum(array_map(fn($x) => (float)$x['special_paid'], $rows)), 2, '.', ''),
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

        // Paid / Unpaid / Allocation Gap / Rollback by City and Bucket (C3/M2 mutually exclusive semantics + M1 sorting)
        if (in_array($key, ['unpaid_city_bucket', 'paid_city_bucket', 'allocation_gap_analysis', 'rollback_city_bucket'], true)) {
            $filterCond = match ($key) {
                'unpaid_city_bucket' => "AND {$isUnpaidCond}",
                'paid_city_bucket' => "AND {$isPaidCond}",
                'rollback_city_bucket' => "AND c.case_status IN ('ROLLBACK_ASSIGNED','ROLLBACK_CLOSED')",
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
                $r['drill_route'] = $key === 'rollback_city_bucket'
                    ? '/rollback'
                    : '/cases?city=' . urlencode((string)$r['city']) . '&bucket=' . urlencode((string)$r['bucket']);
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
