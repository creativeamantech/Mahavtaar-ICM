<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Support\Http;
use PDO;

final class IntelligenceController
{
    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $orgId = (int)$ctx['organization_id'];
        $clientId = (int)($_GET['client_id'] ?? 0);
        if ($clientId > 0) {
            AuthMiddleware::assertClientScope($ctx, $clientId);
        }

        $baseWhere = 'c.organization_id = :org_id';
        $baseParams = [':org_id' => $orgId];
        if ($clientId > 0) {
            $baseWhere .= ' AND c.client_id = :cid';
            $baseParams[':cid'] = $clientId;
        }

        $insights = [];

        // Check total case sufficiency
        $totStmt = $pdo->prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(c.principal_outstanding), 0.00) AS pos FROM cases c WHERE {$baseWhere}");
        $totStmt->execute($baseParams);
        $totRow = $totStmt->fetch();
        $totalCases = (int)$totRow['cnt'];

        if ($totalCases === 0) {
            $insights[] = [
                'id' => 'incomplete-no-cases',
                'category' => 'INCOMPLETE_DATA',
                'title' => 'No case records uploaded for selected scope',
                'headline_metric' => '0 cases',
                'summary' => 'Import a Master Allocation file before portfolio intelligence can compute verified findings.',
                'methodology_note' => 'Intelligence never fabricates conclusions when portfolio data is absent.',
                'supporting_count' => 0,
                'supporting_pos' => '0.00',
                'supporting_cases' => [],
                'drill_to' => ['route' => '/imports', 'label' => 'Import Master Allocation'],
                'suggested_action_note' => null,
            ];
            Http::success(['insights' => $insights, 'generated_at_utc' => gmdate('c')]);
        }

        // 1. City with highest Unpaid POS (VERIFIED_FACT)
        $cUpStmt = $pdo->prepare(
            "SELECT c.city, COUNT(*) AS cnt, COALESCE(SUM(c.principal_outstanding), 0.00) AS unpaid_pos
             FROM cases c
             WHERE {$baseWhere}
               AND NOT EXISTS (SELECT 1 FROM payment_transactions pt WHERE pt.case_id = c.id AND pt.decision_status = 'PAID')
             GROUP BY c.city
             ORDER BY unpaid_pos DESC
             LIMIT 1"
        );
        $cUpStmt->execute($baseParams);
        if ($topUnpaidCity = $cUpStmt->fetch()) {
            $cityParams = array_merge($baseParams, [':city' => $topUnpaidCity['city']]);
            $sCases = $pdo->prepare(
                "SELECT c.id AS case_id, c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding, c.case_status AS metric_detail
                 FROM cases c
                 WHERE {$baseWhere} AND c.city = :city
                   AND NOT EXISTS (SELECT 1 FROM payment_transactions pt WHERE pt.case_id = c.id AND pt.decision_status = 'PAID')
                 ORDER BY c.principal_outstanding DESC LIMIT 6"
            );
            $sCases->execute($cityParams);
            $insights[] = [
                'id' => 'city-highest-unpaid-pos',
                'category' => 'VERIFIED_FACT',
                'title' => "Highest unpaid POS concentration in {$topUnpaidCity['city']}",
                'headline_metric' => $topUnpaidCity['city'],
                'summary' => "{$topUnpaidCity['cnt']} unpaid cases totaling POS ₹" . number_format((float)$topUnpaidCity['unpaid_pos'], 2) . ".",
                'methodology_note' => 'POS summed strictly over unique unpaid canonical case rows.',
                'supporting_count' => (int)$topUnpaidCity['cnt'],
                'supporting_pos' => (string)$topUnpaidCity['unpaid_pos'],
                'supporting_cases' => $sCases->fetchAll(),
                'drill_to' => ['route' => '/cases?city=' . urlencode((string)$topUnpaidCity['city']), 'label' => 'View supporting cases'],
                'suggested_action_note' => null,
            ];
        }

        // 2. Bucket with largest case concentration (VERIFIED_FACT)
        $bStmt = $pdo->prepare(
            "SELECT c.bucket, COUNT(*) AS cnt, COALESCE(SUM(c.principal_outstanding), 0.00) AS pos
             FROM cases c
             WHERE {$baseWhere}
             GROUP BY c.bucket
             ORDER BY cnt DESC, pos DESC
             LIMIT 1"
        );
        $bStmt->execute($baseParams);
        if ($topBucket = $bStmt->fetch()) {
            $bCases = $pdo->prepare(
                "SELECT c.id AS case_id, c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding, c.case_status AS metric_detail
                 FROM cases c
                 WHERE {$baseWhere} AND c.bucket = :bucket
                 ORDER BY c.principal_outstanding DESC LIMIT 6"
            );
            $bCases->execute(array_merge($baseParams, [':bucket' => $topBucket['bucket']]));
            $sharePct = round(((int)$topBucket['cnt'] / max(1, $totalCases)) * 100, 1);
            $insights[] = [
                'id' => 'bucket-largest-concentration',
                'category' => 'VERIFIED_FACT',
                'title' => "Bucket {$topBucket['bucket']} holds largest case concentration ({$sharePct}%)",
                'headline_metric' => "{$topBucket['bucket']} · {$topBucket['cnt']} cases",
                'summary' => "Represents {$sharePct}% of scoped portfolio cases.",
                'methodology_note' => 'Direct case count aggregation across canonical cases.',
                'supporting_count' => (int)$topBucket['cnt'],
                'supporting_pos' => (string)$topBucket['pos'],
                'supporting_cases' => $bCases->fetchAll(),
                'drill_to' => ['route' => '/cases?bucket=' . urlencode((string)$topBucket['bucket']), 'label' => 'View supporting cases'],
                'suggested_action_note' => null,
            ];
        }

        // 3. Executive with highest active POS & Workload Imbalance (VERIFIED_FACT + CALCULATED_INDICATOR + SUGGESTED_ACTION)
        $execStmt = $pdo->prepare(
            "SELECT
               u.id AS user_id, u.full_name, u.employee_code,
               COUNT(c.id) AS active_cases,
               COALESCE(SUM(c.principal_outstanding), 0.00) AS active_pos
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             LEFT JOIN cases c ON c.current_owner_id = u.id AND c.organization_id = u.organization_id
               AND c.case_status IN ('ACTIVE','RELEASE_REQUESTED')" . ($clientId > 0 ? ' AND c.client_id = :cid' : '') . "
             WHERE u.organization_id = :org_id AND r.code = 'EMPLOYEE' AND u.status = 'ACTIVE'
             GROUP BY u.id, u.full_name, u.employee_code
             ORDER BY active_pos DESC"
        );
        $execStmt->execute($baseParams);
        $execRows = $execStmt->fetchAll();

        if (count($execRows) >= 2) {
            $topExec = $execRows[0];
            $lowExec = $execRows[count($execRows) - 1];
            $avgPos = array_sum(array_map(fn($r) => (float)$r['active_pos'], $execRows)) / count($execRows);

            if ((int)$topExec['active_cases'] > 0) {
                $tCases = $pdo->prepare(
                    "SELECT c.id AS case_id, c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding, c.case_status AS metric_detail
                     FROM cases c
                     WHERE {$baseWhere} AND c.current_owner_id = :uid AND c.case_status IN ('ACTIVE','RELEASE_REQUESTED')
                     ORDER BY c.principal_outstanding DESC LIMIT 6"
                );
                $tCases->execute(array_merge($baseParams, [':uid' => $topExec['user_id']]));
                $insights[] = [
                    'id' => 'exec-highest-active-pos',
                    'category' => 'VERIFIED_FACT',
                    'title' => "{$topExec['full_name']} holds highest active POS",
                    'headline_metric' => "{$topExec['employee_code']} · {$topExec['active_cases']} cases",
                    'summary' => "Active workload of {$topExec['active_cases']} cases totaling ₹" . number_format((float)$topExec['active_pos'], 2) . ".",
                    'methodology_note' => 'Active workload excludes READY_TO_ASSIGN, ALREADY_PAID, and RESTRICTED queues.',
                    'supporting_count' => (int)$topExec['active_cases'],
                    'supporting_pos' => (string)$topExec['active_pos'],
                    'supporting_cases' => $tCases->fetchAll(),
                    'drill_to' => ['route' => '/cases?assignment_state=ASSIGNED&owner_id=' . (int)$topExec['user_id'], 'label' => 'View supporting cases'],
                    'suggested_action_note' => null,
                ];
            }

            if ($avgPos > 0 && ((float)$topExec['active_pos'] - (float)$lowExec['active_pos']) > ($avgPos * 0.35)) {
                $spread = (float)$topExec['active_pos'] - (float)$lowExec['active_pos'];
                $insights[] = [
                    'id' => 'workload-imbalance-indicator',
                    'category' => 'CALCULATED_INDICATOR',
                    'title' => 'Executive workload POS imbalance detected',
                    'headline_metric' => "Spread ₹" . number_format($spread, 2),
                    'summary' => "{$topExec['full_name']} holds ₹" . number_format((float)$topExec['active_pos'], 2) . " vs {$lowExec['full_name']} at ₹" . number_format((float)$lowExec['active_pos'], 2) . ".",
                    'methodology_note' => 'Spread = max(active_pos) − min(active_pos) across active eligible employees.',
                    'supporting_count' => (int)$topExec['active_cases'],
                    'supporting_pos' => number_format($spread, 2, '.', ''),
                    'supporting_cases' => [],
                    'drill_to' => ['route' => '/reports?report=executive_workload_comparison', 'label' => 'Open Workload Report'],
                    'suggested_action_note' => 'Suggested Action (requires management approval): Use POS-Balanced distribution in Allocation Engine for upcoming assignments.',
                ];
            }

            if ($avgPos > 0 && (float)$lowExec['active_pos'] < ($avgPos * 0.65)) {
                $insights[] = [
                    'id' => 'exec-low-allocation',
                    'category' => 'CALCULATED_INDICATOR',
                    'title' => "{$lowExec['full_name']} has unusually low allocation",
                    'headline_metric' => "{$lowExec['active_cases']} active cases",
                    'summary' => "Active POS is below 65% of the active executive mean.",
                    'methodology_note' => 'Calculated indicator comparing executive active POS against active peer mean.',
                    'supporting_count' => (int)$lowExec['active_cases'],
                    'supporting_pos' => (string)$lowExec['active_pos'],
                    'supporting_cases' => [],
                    'drill_to' => ['route' => '/allocation?method=POS_BALANCED', 'label' => 'Review in Allocation Engine'],
                    'suggested_action_note' => 'No ownership is changed automatically; management may allocate unassigned or pool cases to rebalance.',
                ];
            }
        }

        // 4. Bucket allocation gaps & Unassigned ageing (CALCULATED_INDICATOR + SUGGESTED_ACTION)
        $unStmt = $pdo->prepare(
            "SELECT c.id AS case_id, c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding,
                    CONCAT(DATEDIFF(UTC_TIMESTAMP(), c.created_at), 'd unassigned') AS metric_detail
             FROM cases c
             WHERE {$baseWhere} AND c.case_status = 'UNASSIGNED'
             ORDER BY c.created_at ASC, c.principal_outstanding DESC
             LIMIT 6"
        );
        $unStmt->execute($baseParams);
        $unRows = $unStmt->fetchAll();
        if (count($unRows) > 0) {
            $unAggStmt = $pdo->prepare(
                "SELECT c.bucket, COUNT(*) AS cnt, COALESCE(SUM(c.principal_outstanding), 0.00) AS pos
                 FROM cases c
                 WHERE {$baseWhere} AND c.case_status = 'UNASSIGNED'
                 GROUP BY c.bucket
                 ORDER BY pos DESC LIMIT 1"
            );
            $unAggStmt->execute($baseParams);
            $gapBucket = $unAggStmt->fetch();
            $insights[] = [
                'id' => 'unassigned-longest-gap',
                'category' => 'SUGGESTED_ACTION',
                'title' => "Unassigned portfolio backlog largest in {$gapBucket['bucket']}",
                'headline_metric' => "{$gapBucket['cnt']} unassigned cases",
                'summary' => "POS ₹" . number_format((float)$gapBucket['pos'], 2) . " awaiting initial executive assignment.",
                'methodology_note' => 'Ranked by unassigned POS and oldest case creation timestamp.',
                'supporting_count' => (int)$gapBucket['cnt'],
                'supporting_pos' => (string)$gapBucket['pos'],
                'supporting_cases' => $unRows,
                'drill_to' => ['route' => '/allocation?assignment_state=UNASSIGNED&bucket=' . urlencode((string)$gapBucket['bucket']), 'label' => 'Open Allocation Wizard'],
                'suggested_action_note' => 'Management confirmation required: preview and commit a Bucket-Wise or POS-Balanced batch.',
            ];
        }

        // 5. Ready-to-Assign pool ageing (VERIFIED_FACT / SUGGESTED_ACTION)
        $poolStmt = $pdo->prepare(
            "SELECT c.id AS case_id, c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding,
                    CONCAT(DATEDIFF(UTC_TIMESTAMP(), COALESCE(rr.decided_at, c.updated_at)), 'd in pool') AS metric_detail
             FROM cases c
             LEFT JOIN release_requests rr ON rr.id = (
               SELECT r2.id FROM release_requests r2 WHERE r2.case_id = c.id AND r2.status = 'APPROVED' ORDER BY r2.decided_at DESC LIMIT 1
             )
             WHERE {$baseWhere} AND c.case_status = 'READY_TO_ASSIGN'
             ORDER BY COALESCE(rr.decided_at, c.updated_at) ASC
             LIMIT 6"
        );
        $poolStmt->execute($baseParams);
        $poolRows = $poolStmt->fetchAll();
        if (count($poolRows) > 0) {
            $poolTotStmt = $pdo->prepare(
                "SELECT COUNT(*) AS cnt, COALESCE(SUM(c.principal_outstanding), 0.00) AS pos FROM cases c WHERE {$baseWhere} AND c.case_status = 'READY_TO_ASSIGN'"
            );
            $poolTotStmt->execute($baseParams);
            $pTot = $poolTotStmt->fetch();
            $insights[] = [
                'id' => 'ready-pool-waiting',
                'category' => 'SUGGESTED_ACTION',
                'title' => 'Released cases waiting in Ready-to-Assign Pool',
                'headline_metric' => "{$pTot['cnt']} pool cases",
                'summary' => "POS ₹" . number_format((float)$pTot['pos'], 2) . " eligible for Shuffle redistribution.",
                'methodology_note' => 'Strictly counts READY_TO_ASSIGN cases released from prior executive intervals.',
                'supporting_count' => (int)$pTot['cnt'],
                'supporting_pos' => (string)$pTot['pos'],
                'supporting_cases' => $poolRows,
                'drill_to' => ['route' => '/releases?tab=ready', 'label' => 'View Ready-to-Assign Pool'],
                'suggested_action_note' => 'Management must initiate Shuffle Distribution explicitly; no automatic reassignment occurs.',
            ];
        }

        // 6. Top Executive & Top City by DAC Collection (VERIFIED_FACT; strictly excludes ECS & SPECIAL)
        $topDacExecStmt = $pdo->prepare(
            "SELECT u.id AS user_id, u.full_name, u.employee_code, COUNT(*) AS tx_cnt, COALESCE(SUM(pt.amount), 0.00) AS dac_total
             FROM payment_transactions pt
             INNER JOIN users u ON u.id = pt.attributed_owner_id
             WHERE pt.organization_id = :org_id AND pt.payment_type = 'DAC' AND pt.decision_status = 'PAID'"
             . ($clientId > 0 ? ' AND pt.client_id = :cid' : '') .
            " GROUP BY u.id, u.full_name, u.employee_code
              ORDER BY dac_total DESC LIMIT 1"
        );
        $topDacExecStmt->execute($baseParams);
        if ($dacExec = $topDacExecStmt->fetch()) {
            $dCases = $pdo->prepare(
                "SELECT c.id AS case_id, c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding,
                        CONCAT('DAC ₹', FORMAT(pt.amount, 2)) AS metric_detail
                 FROM payment_transactions pt
                 INNER JOIN cases c ON c.id = pt.case_id
                 WHERE pt.organization_id = :org_id AND pt.attributed_owner_id = :uid AND pt.payment_type = 'DAC' AND pt.decision_status = 'PAID'"
                 . ($clientId > 0 ? ' AND pt.client_id = :cid' : '') .
                " ORDER BY pt.amount DESC LIMIT 6"
            );
            $dCases->execute(array_merge($baseParams, [':uid' => $dacExec['user_id']]));
            $insights[] = [
                'id' => 'top-dac-executive',
                'category' => 'VERIFIED_FACT',
                'title' => "Top DAC collection by {$dacExec['full_name']}",
                'headline_metric' => "₹" . number_format((float)$dacExec['dac_total'], 2),
                'summary' => "Confirmed Paid DAC across {$dacExec['tx_cnt']} attributed transaction(s). ECS & SPECIAL excluded.",
                'methodology_note' => 'Attributed strictly via historical ownership timestamp intervals.',
                'supporting_count' => (int)$dacExec['tx_cnt'],
                'supporting_pos' => (string)$dacExec['dac_total'],
                'supporting_cases' => $dCases->fetchAll(),
                'drill_to' => ['route' => '/reports?report=executive_dac_collection', 'label' => 'View DAC Collection Report'],
                'suggested_action_note' => null,
            ];
        }

        // 7. Low-contact / zero-feedback active cases (CALCULATED_INDICATOR)
        $lcStmt = $pdo->prepare(
            "SELECT c.id AS case_id, c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding,
                    'No field feedback logged' AS metric_detail
             FROM cases c
             WHERE {$baseWhere} AND c.case_status IN ('ACTIVE','RELEASE_REQUESTED') AND c.last_feedback_at IS NULL
             ORDER BY c.principal_outstanding DESC LIMIT 6"
        );
        $lcStmt->execute($baseParams);
        $lcRows = $lcStmt->fetchAll();
        if (count($lcRows) > 0) {
            $lcAgg = $pdo->prepare(
                "SELECT COUNT(*) AS cnt, COALESCE(SUM(c.principal_outstanding), 0.00) AS pos
                 FROM cases c
                 WHERE {$baseWhere} AND c.case_status IN ('ACTIVE','RELEASE_REQUESTED') AND c.last_feedback_at IS NULL"
            );
            $lcAgg->execute($baseParams);
            $lcTot = $lcAgg->fetch();
            $insights[] = [
                'id' => 'low-contact-cases',
                'category' => 'CALCULATED_INDICATOR',
                'title' => "{$lcTot['cnt']} active cases have no field contact feedback yet",
                'headline_metric' => "{$lcTot['cnt']} uncontacted cases",
                'summary' => "Active POS ₹" . number_format((float)$lcTot['pos'], 2) . " without recorded disposition.",
                'methodology_note' => 'Identifies active assigned accounts where last_feedback_at IS NULL.',
                'supporting_count' => (int)$lcTot['cnt'],
                'supporting_pos' => (string)$lcTot['pos'],
                'supporting_cases' => $lcRows,
                'drill_to' => ['route' => '/cases?assignment_state=ASSIGNED', 'label' => 'Inspect Active Cases'],
                'suggested_action_note' => null,
            ];
        }

        // 8. Repeated release requests (VERIFIED_FACT)
        $repStmt = $pdo->prepare(
            "SELECT c.id AS case_id, c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding,
                    CONCAT(COUNT(rr.id), ' release requests') AS metric_detail
             FROM release_requests rr
             INNER JOIN cases c ON c.id = rr.case_id
             WHERE {$baseWhere}
             GROUP BY c.id, c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding
             HAVING COUNT(rr.id) >= 2
             ORDER BY COUNT(rr.id) DESC LIMIT 6"
        );
        $repStmt->execute($baseParams);
        $repRows = $repStmt->fetchAll();
        if (count($repRows) > 0) {
            $insights[] = [
                'id' => 'repeated-release-requests',
                'category' => 'VERIFIED_FACT',
                'title' => count($repRows) . ' case(s) have repeated release requests',
                'headline_metric' => count($repRows) . ' repeat cases',
                'summary' => 'Accounts requested for release two or more times across ownership cycles.',
                'methodology_note' => 'Aggregated directly from release_requests grouped by case_id.',
                'supporting_count' => count($repRows),
                'supporting_pos' => number_format(array_sum(array_map(fn($r) => (float)$r['principal_outstanding'], $repRows)), 2, '.', ''),
                'supporting_cases' => $repRows,
                'drill_to' => ['route' => '/releases', 'label' => 'Review Release Queue'],
                'suggested_action_note' => null,
            ];
        }

        // 9. Payment Attribution Exceptions / Missing Timestamp (INCOMPLETE_DATA)
        $exStmt = $pdo->prepare(
            "SELECT c.id AS case_id, c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding,
                    pt.attribution_status AS metric_detail
             FROM payment_transactions pt
             INNER JOIN cases c ON c.id = pt.case_id
             WHERE pt.organization_id = :org_id" . ($clientId > 0 ? ' AND pt.client_id = :cid' : '') . "
               AND pt.attribution_status IN ('EXCEPTION_NO_OWNER','EXCEPTION_AMBIGUOUS','EXCEPTION_NO_TIMESTAMP')
             ORDER BY pt.amount DESC LIMIT 6"
        );
        $exStmt->execute($baseParams);
        $exRows = $exStmt->fetchAll();
        if (count($exRows) > 0) {
            $insights[] = [
                'id' => 'incomplete-payment-attribution',
                'category' => 'INCOMPLETE_DATA',
                'title' => count($exRows) . ' payment transaction(s) require manual attribution resolution',
                'headline_metric' => count($exRows) . ' exception(s)',
                'summary' => 'Missing payment timestamp or unmapped ownership interval; executive credit is withheld until resolved.',
                'methodology_note' => 'Per Section 26, attribution is never guessed when timestamp or ownership interval is missing.',
                'supporting_count' => count($exRows),
                'supporting_pos' => number_format(array_sum(array_map(fn($r) => (float)$r['principal_outstanding'], $exRows)), 2, '.', ''),
                'supporting_cases' => $exRows,
                'drill_to' => ['route' => '/payments?tab=EXCEPTIONS', 'label' => 'Resolve Exceptions'],
                'suggested_action_note' => null,
            ];
        }

        Http::success([
            'insights' => $insights,
            'generated_at_utc' => gmdate('c'),
        ]);
    }
}
