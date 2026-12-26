<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AllocationEngine;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Services\EmiAnalyticsService;
use Mahavtaar\Services\FeedbackTaxonomy;
use Mahavtaar\Support\Http;
use PDO;

final class CasesController
{
    private const ALLOWED_SORTS = [
        'principal_outstanding' => 'c.principal_outstanding',
        'emi_amount' => 'c.emi_amount',
        'approximate_foreclosure_amount' => 'c.approximate_foreclosure_amount',
        'agreement_id' => 'c.agreement_id',
        'customer_name' => 'c.customer_name',
        'city' => 'c.city',
        'state' => 'c.state',
        'bucket' => 'c.bucket',
        'updated_at' => 'c.updated_at',
        'created_at' => 'c.created_at',
        'last_feedback_at' => 'c.last_feedback_at',
        'last_standard_feedback' => 'c.last_standard_feedback',
        'last_feedback_type' => 'c.last_feedback_type',
        'last_availability' => 'c.last_availability',
        'paid_status' => 'paid_status',
    ];

    private static function resolveOrderBySql(string $sortKey, string $sortOrder): string
    {
        $dir = strtoupper($sortOrder) === 'ASC' ? 'ASC' : 'DESC';
        if ($sortKey === 'last_feedback_at') {
            return "CASE WHEN c.last_feedback_at IS NULL THEN 1 ELSE 0 END ASC, c.last_feedback_at {$dir}, c.principal_outstanding DESC, c.agreement_id ASC";
        }
        if (in_array($sortKey, ['last_standard_feedback', 'last_feedback_type', 'last_availability'], true)) {
            $col = self::ALLOWED_SORTS[$sortKey];
            return "CASE WHEN COALESCE({$col}, '') = '' THEN 1 ELSE 0 END ASC, {$col} {$dir}, c.principal_outstanding DESC, c.agreement_id ASC";
        }
        if ($sortKey === 'paid_status') {
            $paidExpr = "(CASE WHEN c.case_status = 'ALREADY_PAID' OR c.settlement_status = 'CONFIRMED_SETTLED' OR EXISTS (SELECT 1 FROM payment_transactions pt_s WHERE pt_s.case_id = c.id AND pt_s.decision_status = 'PAID') THEN 1 ELSE 0 END)";
            return "{$paidExpr} {$dir}, c.principal_outstanding DESC, c.agreement_id ASC";
        }
        $sortCol = self::ALLOWED_SORTS[$sortKey] ?? 'c.principal_outstanding';
        return "{$sortCol} {$dir}, c.agreement_id ASC";
    }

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

    private static function buildFilterSql(array $ctx, ?array $input = null): array
    {
        $src = $input ?? $_GET;
        $where = ['c.organization_id = :org_id'];
        $params = [':org_id' => (int)$ctx['organization_id']];

        if ($ctx['role_code'] !== 'MANAGEMENT') {
            $ids = $ctx['authorized_client_ids']
                ? implode(',', array_map('intval', $ctx['authorized_client_ids']))
                : '0';
            $where[] = "c.client_id IN ($ids)";
            $where[] = 'c.current_owner_id = :self_uid';
            $params[':self_uid'] = (int)$ctx['user_id'];
        } else {
            $clientIds = array_values(array_filter(array_map('intval', self::parseMultiParam($src, 'client_ids', 'client_id')), fn($v) => $v > 0));
            if ($clientIds !== []) {
                $ph = [];
                foreach ($clientIds as $idx => $cid) {
                    AuthMiddleware::assertClientScope($ctx, $cid);
                    $key = ":cid_{$idx}";
                    $ph[] = $key;
                    $params[$key] = $cid;
                }
                $where[] = 'c.client_id IN (' . implode(',', $ph) . ')';
            }
        }

        $assignmentState = strtoupper(trim((string)($src['assignment_state'] ?? '')));
        if ($assignmentState === 'ASSIGNED') {
            $where[] = 'c.current_owner_id IS NOT NULL';
        } elseif ($assignmentState === 'UNASSIGNED') {
            $where[] = 'c.current_owner_id IS NULL';
        }

        $validStatuses = [
            'UNASSIGNED', 'ACTIVE', 'RELEASE_REQUESTED', 'READY_TO_ASSIGN',
            'ALREADY_PAID', 'RESTRICTED',
        ];
        $caseStatuses = array_values(array_filter(
            array_map(fn($s) => strtoupper($s), self::parseMultiParam($src, 'case_statuses', 'case_status')),
            fn($s) => in_array($s, $validStatuses, true)
        ));
        if ($caseStatuses !== []) {
            $ph = [];
            foreach ($caseStatuses as $idx => $st) {
                $key = ":cst_{$idx}";
                $ph[] = $key;
                $params[$key] = $st;
            }
            $where[] = 'c.case_status IN (' . implode(',', $ph) . ')';
        }

        $settlementStatus = strtoupper(trim((string)($src['settlement_status'] ?? '')));
        $validSettlements = ['UNSETTLED', 'PARTIAL_PAID', 'PENDING_CONFIRMATION', 'CONFIRMED_SETTLED'];
        if ($settlementStatus !== '' && in_array($settlementStatus, $validSettlements, true)) {
            $where[] = 'c.settlement_status = :settlement_status';
            $params[':settlement_status'] = $settlementStatus;
        }

        $paymentState = strtoupper(trim((string)($src['payment_state'] ?? '')));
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

        $buckets = self::parseMultiParam($src, 'buckets', 'bucket');
        if ($buckets !== []) {
            $ph = [];
            foreach ($buckets as $idx => $b) {
                $key = ":bk_{$idx}";
                $ph[] = $key;
                $params[$key] = $b;
            }
            $where[] = 'c.bucket IN (' . implode(',', $ph) . ')';
        }

        $cities = self::parseMultiParam($src, 'cities', 'city');
        if ($cities !== []) {
            $ph = [];
            foreach ($cities as $idx => $ct) {
                $key = ":ct_{$idx}";
                $ph[] = $key;
                $params[$key] = $ct;
            }
            $where[] = 'c.city IN (' . implode(',', $ph) . ')';
        }

        $states = array_map('strtolower', self::parseMultiParam($src, 'states', 'state'));
        if ($states !== []) {
            $ph = [];
            foreach ($states as $idx => $st) {
                $key = ":st_{$idx}";
                $ph[] = $key;
                $params[$key] = $st;
            }
            $where[] = 'LOWER(c.state) IN (' . implode(',', $ph) . ')';
        }

        if ($ctx['role_code'] === 'MANAGEMENT') {
            $ownerIds = array_values(array_filter(
                array_map('intval', self::parseMultiParam($src, 'executive_ids', 'owner_ids', 'owner_id', 'executive_id')),
                fn($v) => $v > 0
            ));
            if ($ownerIds !== []) {
                $ph = [];
                foreach ($ownerIds as $idx => $oid) {
                    $key = ":ow_{$idx}";
                    $ph[] = $key;
                    $params[$key] = $oid;
                }
                $where[] = 'c.current_owner_id IN (' . implode(',', $ph) . ')';
            }
        }

        $posMin = trim((string)($src['pos_min'] ?? ''));
        if ($posMin !== '' && is_numeric($posMin)) {
            $where[] = 'c.principal_outstanding >= :pos_min';
            $params[':pos_min'] = $posMin;
        }

        $posMax = trim((string)($src['pos_max'] ?? ''));
        if ($posMax !== '' && is_numeric($posMax)) {
            $where[] = 'c.principal_outstanding <= :pos_max';
            $params[':pos_max'] = $posMax;
        }

        $emiMin = trim((string)($src['emi_min'] ?? ''));
        if ($emiMin !== '' && is_numeric($emiMin)) {
            $where[] = 'c.emi_amount >= :emi_min';
            $params[':emi_min'] = $emiMin;
        }

        $emiMax = trim((string)($src['emi_max'] ?? ''));
        if ($emiMax !== '' && is_numeric($emiMax)) {
            $where[] = 'c.emi_amount <= :emi_max';
            $params[':emi_max'] = $emiMax;
        }

        $sizeClass = strtoupper(trim((string)($src['size_class'] ?? '')));
        if ($sizeClass === 'SMALL') {
            $where[] = "(CASE WHEN COALESCE(cs.small_case_rule_mode, 'AND') = 'OR' THEN (c.principal_outstanding <= COALESCE(cs.small_case_pos_limit, 25000) OR c.emi_amount <= COALESCE(cs.small_case_emi_limit, 3500)) ELSE (c.principal_outstanding <= COALESCE(cs.small_case_pos_limit, 25000) AND c.emi_amount <= COALESCE(cs.small_case_emi_limit, 3500)) END)";
        } elseif ($sizeClass === 'LARGE') {
            $where[] = "(CASE WHEN COALESCE(cs.small_case_rule_mode, 'AND') = 'OR' THEN NOT (c.principal_outstanding <= COALESCE(cs.small_case_pos_limit, 25000) OR c.emi_amount <= COALESCE(cs.small_case_emi_limit, 3500)) ELSE NOT (c.principal_outstanding <= COALESCE(cs.small_case_pos_limit, 25000) AND c.emi_amount <= COALESCE(cs.small_case_emi_limit, 3500)) END)";
        }

        $posRange = strtoupper(trim((string)($src['pos_range'] ?? '')));
        if ($posRange === '0_10K') {
            $where[] = 'c.principal_outstanding <= 10000';
        } elseif ($posRange === '10K_25K') {
            $where[] = 'c.principal_outstanding > 10000 AND c.principal_outstanding <= 25000';
        } elseif ($posRange === '25K_50K') {
            $where[] = 'c.principal_outstanding > 25000 AND c.principal_outstanding <= 50000';
        } elseif ($posRange === '50K_1L') {
            $where[] = 'c.principal_outstanding > 50000 AND c.principal_outstanding <= 100000';
        } elseif ($posRange === '1L_5L') {
            $where[] = 'c.principal_outstanding > 100000 AND c.principal_outstanding <= 500000';
        } elseif ($posRange === '5L_PLUS') {
            $where[] = 'c.principal_outstanding > 500000';
        }

        $q = trim((string)($src['q'] ?? ''));
        if ($q !== '') {
            $where[] = "(c.agreement_id LIKE :q OR c.customer_name LIKE :q OR RIGHT(COALESCE(c.mobile_number, ''), 4) LIKE :q OR c.ref1_name LIKE :q OR c.ref2_name LIKE :q OR u.full_name LIKE :q)";
            $params[':q'] = '%' . $q . '%';
        }

        $stdFeedbacks = self::parseMultiParam($src, 'standard_feedbacks', 'standard_feedback');
        if ($stdFeedbacks !== []) {
            $wantNever = false;
            $sfVals = [];
            foreach ($stdFeedbacks as $sf) {
                $upper = strtoupper($sf);
                if ($upper === 'NO_FEEDBACK' || $upper === 'NEVER_CALLED') {
                    $wantNever = true;
                } else {
                    $sfVals[] = $sf;
                }
            }
            $clauses = [];
            if ($wantNever) {
                $clauses[] = "((c.last_standard_feedback IS NULL OR c.last_standard_feedback = '') AND c.last_feedback_at IS NULL)";
            }
            if ($sfVals !== []) {
                $ph = [];
                foreach ($sfVals as $idx => $sf) {
                    $key = ":sfb_{$idx}";
                    $ph[] = $key;
                    $params[$key] = $sf;
                }
                $clauses[] = 'c.last_standard_feedback IN (' . implode(',', $ph) . ')';
            }
            if ($clauses !== []) {
                $where[] = '(' . implode(' OR ', $clauses) . ')';
            }
        }

        $ncReasons = self::parseMultiParam($src, 'non_contactable_reasons', 'non_contactable_reason');
        if ($ncReasons !== []) {
            $ph = [];
            foreach ($ncReasons as $idx => $ncr) {
                $key = ":ncr_{$idx}";
                $ph[] = $key;
                $params[$key] = $ncr;
            }
            $where[] = 'c.last_non_contactable_reason IN (' . implode(',', $ph) . ')';
        }

        $avails = self::parseMultiParam($src, 'availabilities', 'availability');
        if ($avails !== []) {
            $wantNotCalled = false;
            $avVals = [];
            foreach ($avails as $av) {
                if (strtoupper($av) === 'NOT_CALLED') {
                    $wantNotCalled = true;
                } else {
                    $avVals[] = $av;
                }
            }
            $avClauses = [];
            if ($wantNotCalled) {
                $avClauses[] = "((c.last_availability IS NULL OR c.last_availability = '') AND c.last_feedback_at IS NULL)";
            }
            if ($avVals !== []) {
                $ph = [];
                foreach ($avVals as $idx => $av) {
                    $key = ":av_{$idx}";
                    $ph[] = $key;
                    $params[$key] = $av;
                }
                $avClauses[] = 'c.last_availability IN (' . implode(',', $ph) . ')';
            }
            if ($avClauses !== []) {
                $where[] = '(' . implode(' OR ', $avClauses) . ')';
            }
        }

        $fbTypes = self::parseMultiParam($src, 'feedback_types', 'feedback_type');
        if ($fbTypes !== []) {
            $wantUntagged = false;
            $ftVals = [];
            foreach ($fbTypes as $ft) {
                if (strtoupper($ft) === 'UNTAGGED') {
                    $wantUntagged = true;
                } else {
                    $ftVals[] = $ft;
                }
            }
            $ftClauses = [];
            if ($wantUntagged) {
                $ftClauses[] = "(c.last_feedback_type IS NULL OR c.last_feedback_type = '')";
            }
            if ($ftVals !== []) {
                $ph = [];
                foreach ($ftVals as $idx => $ft) {
                    $key = ":ft_{$idx}";
                    $ph[] = $key;
                    $params[$key] = $ft;
                }
                $ftClauses[] = 'c.last_feedback_type IN (' . implode(',', $ph) . ')';
            }
            if ($ftClauses !== []) {
                $where[] = '(' . implode(' OR ', $ftClauses) . ')';
            }
        }

        $ref1Fb = trim((string)($src['ref1_standard_feedback'] ?? ''));
        if ($ref1Fb !== '') {
            if (strtoupper($ref1Fb) === 'NO_FEEDBACK') {
                $where[] = '(c.last_ref1_standard_feedback IS NULL OR c.last_ref1_standard_feedback = "")';
            } else {
                $where[] = 'c.last_ref1_standard_feedback = :ref1_fb';
                $params[':ref1_fb'] = $ref1Fb;
            }
        }

        $ref2Fb = trim((string)($src['ref2_standard_feedback'] ?? ''));
        if ($ref2Fb !== '') {
            if (strtoupper($ref2Fb) === 'NO_FEEDBACK') {
                $where[] = '(c.last_ref2_standard_feedback IS NULL OR c.last_ref2_standard_feedback = "")';
            } else {
                $where[] = 'c.last_ref2_standard_feedback = :ref2_fb';
                $params[':ref2_fb'] = $ref2Fb;
            }
        }

        $reachCombos = array_map(fn($v) => strtoupper($v), self::parseMultiParam($src, 'reachability_combos', 'reachability_combo'));
        if ($reachCombos !== []) {
            $neverCond = "((c.last_standard_feedback IS NULL OR c.last_standard_feedback = '') AND c.last_feedback_at IS NULL)";
            $mainUnreach = "(c.last_availability = 'No' OR c.last_standard_feedback IN ('RNR', 'Non Contactable'))";
            $r1Unreach = "(c.last_ref1_availability = 'No' OR c.last_ref1_standard_feedback IN ('RNR', 'Non Contactable'))";
            $r2Unreach = "(c.last_ref2_availability = 'No' OR c.last_ref2_standard_feedback IN ('RNR', 'Non Contactable'))";
            $r1Reach = "(c.last_ref1_availability IN ('Yes', 'Third Party') OR ((c.last_ref1_availability IS NULL OR c.last_ref1_availability = '') AND c.last_ref1_standard_feedback IS NOT NULL AND c.last_ref1_standard_feedback <> '' AND c.last_ref1_standard_feedback NOT IN ('RNR', 'Non Contactable')))";
            $r2Reach = "(c.last_ref2_availability IN ('Yes', 'Third Party') OR ((c.last_ref2_availability IS NULL OR c.last_ref2_availability = '') AND c.last_ref2_standard_feedback IS NOT NULL AND c.last_ref2_standard_feedback <> '' AND c.last_ref2_standard_feedback NOT IN ('RNR', 'Non Contactable')))";

            $comboClauses = [];
            foreach ($reachCombos as $rc) {
                if ($rc === 'NEVER_CALLED') {
                    $comboClauses[] = $neverCond;
                } elseif ($rc === 'ALL_3_UNREACHABLE') {
                    $comboClauses[] = "(NOT {$neverCond} AND {$mainUnreach} AND {$r1Unreach} AND {$r2Unreach})";
                } elseif ($rc === 'MAIN_NC_REF_REACHABLE') {
                    $comboClauses[] = "(NOT {$neverCond} AND {$mainUnreach} AND ({$r1Reach} OR {$r2Reach}))";
                } elseif ($rc === 'MAIN_NC_REF_PENDING') {
                    $comboClauses[] = "(NOT {$neverCond} AND {$mainUnreach} AND NOT ({$r1Unreach} AND {$r2Unreach}) AND NOT ({$r1Reach} OR {$r2Reach}))";
                } elseif ($rc === 'MAIN_REACHABLE') {
                    $comboClauses[] = "(NOT {$neverCond} AND NOT {$mainUnreach})";
                }
            }
            if ($comboClauses !== []) {
                $where[] = '(' . implode(' OR ', $comboClauses) . ')';
            }
        }

        $idsRaw = trim((string)($src['ids'] ?? ''));
        if ($idsRaw !== '') {
            $idList = array_values(array_filter(array_map('intval', explode(',', $idsRaw)), fn($v) => $v > 0));
            if ($idList !== []) {
                $where[] = 'c.id IN (' . implode(',', $idList) . ')';
            }
        }

        $ownershipDepth = strtoupper(trim((string)($src['ownership_depth'] ?? '')));
        if ($ownershipDepth === 'NEVER_ASSIGNED') {
            $where[] = '(SELECT COUNT(*) FROM case_ownership_history cohd WHERE cohd.case_id = c.id) = 0';
        } elseif ($ownershipDepth === 'SINGLE_OWNER') {
            $where[] = '(SELECT COUNT(*) FROM case_ownership_history cohd WHERE cohd.case_id = c.id) = 1';
        } elseif ($ownershipDepth === 'MULTI_OWNER') {
            $where[] = '(SELECT COUNT(*) FROM case_ownership_history cohd WHERE cohd.case_id = c.id) >= 2';
        }

        $fbToday = in_array(strtolower(trim((string)($src['feedback_today'] ?? ''))), ['1', 'true'], true);
        $fbByMeToday = in_array(strtolower(trim((string)($src['feedback_by_me_today'] ?? ''))), ['1', 'true'], true);
        if ($fbToday || $fbByMeToday) {
            if ($fbByMeToday) {
                $where[] = "EXISTS (SELECT 1 FROM case_feedback cf_td WHERE cf_td.case_id = c.id AND cf_td.organization_id = c.organization_id AND cf_td.user_id = :fb_me_uid AND DATE(CONVERT_TZ(cf_td.created_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30')))";
                $params[':fb_me_uid'] = (int)$ctx['user_id'];
            } else {
                $where[] = "(EXISTS (SELECT 1 FROM case_feedback cf_td WHERE cf_td.case_id = c.id AND cf_td.organization_id = c.organization_id AND DATE(CONVERT_TZ(cf_td.created_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))) OR (c.last_feedback_at IS NOT NULL AND DATE(CONVERT_TZ(c.last_feedback_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))))";
            }
        }

        return [implode(' AND ', $where), $params];
    }

    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        [$page, $perPage, $offset] = Http::pagination();
        [$whereSql, $params] = self::buildFilterSql($ctx);

        $excludePaid = in_array(strtolower(trim((string)($_GET['exclude_paid'] ?? ''))), ['1', 'true'], true);
        $skippedPaidCount = 0;
        $skippedPaidPos = '0.00';
        if ($excludePaid) {
            $skipStmt = $pdo->prepare(
                "SELECT COUNT(*) AS cnt, COALESCE(SUM(c.principal_outstanding), 0.00) AS pos
                 FROM cases c
                 LEFT JOIN client_settings cs ON cs.client_id = c.client_id
                 LEFT JOIN users u ON u.id = c.current_owner_id
                 WHERE {$whereSql} AND (c.case_status = 'ALREADY_PAID' OR c.settlement_status = 'CONFIRMED_SETTLED')"
            );
            $skipStmt->execute($params);
            $skipRow = $skipStmt->fetch();
            $skippedPaidCount = (int)($skipRow['cnt'] ?? 0);
            $skippedPaidPos = (string)($skipRow['pos'] ?? '0.00');
            $whereSql .= " AND c.case_status <> 'ALREADY_PAID' AND c.settlement_status <> 'CONFIRMED_SETTLED'";
        }

        $sortKey = (string)($_GET['sort'] ?? 'principal_outstanding');
        $sortOrder = strtolower((string)($_GET['order'] ?? 'desc')) === 'asc' ? 'ASC' : 'DESC';
        $orderBySql = self::resolveOrderBySql($sortKey, $sortOrder);

        // Totals strictly from unique canonical cases rows (never joined to payments)
        $aggStmt = $pdo->prepare(
            "SELECT COUNT(*) AS total, COALESCE(SUM(c.principal_outstanding), 0.00) AS total_pos
             FROM cases c
             LEFT JOIN client_settings cs ON cs.client_id = c.client_id
             LEFT JOIN users u ON u.id = c.current_owner_id
             WHERE $whereSql"
        );
        $aggStmt->execute($params);
        $agg = $aggStmt->fetch();
        $total = (int)$agg['total'];
        $totalPos = (string)$agg['total_pos'];

        // Live filter summary across all filtered cases (respects current query, bucket-wise + nested cities)
        $sumStmt = $pdo->prepare(
            "SELECT c.id, c.bucket, c.city, c.principal_outstanding, c.current_owner_id,
                    c.case_status, c.settlement_status, c.last_standard_feedback, c.last_feedback_at
             FROM cases c
             LEFT JOIN client_settings cs ON cs.client_id = c.client_id
             LEFT JOIN users u ON u.id = c.current_owner_id
             WHERE $whereSql"
        );
        $sumStmt->execute($params);
        $filterSummary = WorkActivityController::computeFilterSummary($pdo, (int)$ctx['organization_id'], $sumStmt->fetchAll());

        $sql = "SELECT
                  c.id, c.client_id, cl.name AS client_name, cl.code AS client_code,
                  COALESCE(cs.small_case_pos_limit, 25000.00) AS small_pos_limit,
                  COALESCE(cs.small_case_emi_limit, 3500.00) AS small_emi_limit,
                  COALESCE(cs.small_case_rule_mode, 'AND') AS small_rule_mode,
                  c.agreement_id, c.customer_name, c.mobile_number, c.ref1_name, c.ref1_mobile, c.ref2_name, c.ref2_mobile,
                  c.city, c.state, c.bucket,
                  c.emi_amount, c.principal_outstanding, c.bcc_pending, c.penal_pending, c.approximate_foreclosure_amount,
                  c.current_owner_id, u.full_name AS owner_name, u.employee_code AS owner_code,
                  c.case_status, c.settlement_status, c.is_locked,
                  c.zero_credit_excluded, c.zero_credit_reason, c.first_call_owner_id, c.first_called_at,
                  c.last_feedback_text, c.last_feedback_at,
                  c.last_availability, c.last_standard_feedback, c.last_non_contactable_reason, c.last_feedback_type,
                  c.last_ref1_availability, c.last_ref1_standard_feedback, c.last_ref1_non_contactable_reason, c.last_ref1_feedback,
                  c.last_ref2_availability, c.last_ref2_standard_feedback, c.last_ref2_non_contactable_reason, c.last_ref2_feedback,
                  c.row_version, c.created_at, c.updated_at,
                  (SELECT coh.assigned_at FROM case_ownership_history coh
                   WHERE coh.case_id = c.id AND coh.released_at IS NULL LIMIT 1) AS assigned_at,
                  (SELECT COUNT(*) FROM case_ownership_history coh2 WHERE coh2.case_id = c.id) AS owner_count,
                  (SELECT MIN(coh3.assigned_at) FROM case_ownership_history coh3 WHERE coh3.case_id = c.id) AS first_assigned_at,
                  (SELECT GROUP_CONCAT(uo.full_name ORDER BY coh4.assigned_at ASC, coh4.id ASC SEPARATOR ' → ')
                   FROM case_ownership_history coh4
                   INNER JOIN users uo ON uo.id = coh4.owner_id
                   WHERE coh4.case_id = c.id) AS prior_owner_names
                FROM cases c
                INNER JOIN clients cl ON cl.id = c.client_id
                LEFT JOIN client_settings cs ON cs.client_id = c.client_id
                LEFT JOIN users u ON u.id = c.current_owner_id
                WHERE $whereSql
                ORDER BY $orderBySql
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        foreach ($params as $k => $v) {
            $stmt->bindValue($k, $v);
        }
        $stmt->bindValue(':limit', $perPage, PDO::PARAM_INT);
        $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
        $stmt->execute();

        $rows = $stmt->fetchAll();
        $rowIds = array_map(static fn(array $r): int => (int)$r['id'], $rows);
        [$openSlotsMap, $openSessionMap] = WorkActivityController::fetchOpenCallSessionsByCaseIds(
            $pdo,
            (int)$ctx['organization_id'],
            (int)$ctx['user_id'],
            $rowIds
        );

        foreach ($rows as &$row) {
            $cid = (int)$row['id'];
            $row['state'] = EmiAnalyticsService::inferStateFromCity($row['city'] ?? null, $row['state'] ?? null);
            $row['reachability_combo'] = EmiAnalyticsService::classifyCaseReachability($row);
            $row['zero_credit_excluded'] = !empty($row['zero_credit_excluded']);
            $posVal = (float)($row['principal_outstanding'] ?? 0);
            $emiVal = (float)($row['emi_amount'] ?? 0);
            $posLim = (float)($row['small_pos_limit'] ?? 25000);
            $emiLim = (float)($row['small_emi_limit'] ?? 3500);
            $mode = strtoupper((string)($row['small_rule_mode'] ?? 'AND')) === 'OR' ? 'OR' : 'AND';
            $row['is_small_case'] = $mode === 'OR'
                ? ($posVal <= $posLim || $emiVal <= $emiLim)
                : ($posVal <= $posLim && $emiVal <= $emiLim);
            unset($row['small_pos_limit'], $row['small_emi_limit'], $row['small_rule_mode']);
            WorkActivityController::applyStrictPhoneMasking(
                $row,
                $openSlotsMap[$cid] ?? [],
                $openSessionMap[$cid] ?? null
            );
        }
        unset($row);

        Http::success($rows, [
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
            'total_pos' => $totalPos,
            'skipped_paid_count' => $skippedPaidCount,
            'skipped_paid_pos' => $skippedPaidPos,
            'filter_summary' => $filterSummary,
        ]);
    }

    public static function facets(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $where = ['organization_id = :org_id'];
        $params = [':org_id' => (int)$ctx['organization_id']];

        if ($ctx['role_code'] !== 'MANAGEMENT') {
            $ids = $ctx['authorized_client_ids']
                ? implode(',', array_map('intval', $ctx['authorized_client_ids']))
                : '0';
            $where[] = "client_id IN ($ids)";
            $where[] = 'current_owner_id = :self_uid';
            $params[':self_uid'] = (int)$ctx['user_id'];
        }
        $w = implode(' AND ', $where);

        $bStmt = $pdo->prepare("SELECT DISTINCT bucket FROM cases WHERE $w ORDER BY bucket ASC");
        $bStmt->execute($params);
        $buckets = array_column($bStmt->fetchAll(), 'bucket');

        $cStmt = $pdo->prepare("SELECT DISTINCT city FROM cases WHERE $w ORDER BY city ASC");
        $cStmt->execute($params);
        $cities = array_column($cStmt->fetchAll(), 'city');

        $sStmt = $pdo->prepare("SELECT DISTINCT state, city FROM cases WHERE $w");
        $sStmt->execute($params);
        $statesSet = [];
        foreach ($sStmt->fetchAll() as $sr) {
            $stVal = EmiAnalyticsService::inferStateFromCity($sr['city'] ?? null, $sr['state'] ?? null);
            if ($stVal !== null && $stVal !== '') {
                $statesSet[$stVal] = true;
            }
        }
        $states = array_keys($statesSet);
        sort($states, SORT_STRING);

        $owners = [];
        $managementOwners = [];
        if ($ctx['role_code'] === 'MANAGEMENT') {
            $oStmt = $pdo->prepare(
                "SELECT u.id, u.full_name, u.employee_code
                 FROM users u
                 INNER JOIN roles r ON r.id = u.role_id
                 WHERE u.organization_id = :org_id AND r.code = 'EMPLOYEE' AND u.status = 'ACTIVE'
                 ORDER BY u.full_name ASC"
            );
            $oStmt->execute([':org_id' => $ctx['organization_id']]);
            $owners = $oStmt->fetchAll();

            $mStmt = $pdo->prepare(
                "SELECT u.id, u.full_name, u.employee_code
                 FROM users u
                 INNER JOIN roles r ON r.id = u.role_id
                 WHERE u.organization_id = :org_id AND r.code = 'MANAGEMENT' AND u.status = 'ACTIVE'
                 ORDER BY u.full_name ASC"
            );
            $mStmt->execute([':org_id' => $ctx['organization_id']]);
            $managementOwners = $mStmt->fetchAll();
        }

        Http::success([
            'buckets' => $buckets,
            'cities' => $cities,
            'states' => $states,
            'owners' => $owners,
            'management_owners' => $managementOwners,
        ]);
    }

    public static function show(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);

        $stmt = $pdo->prepare(
            'SELECT
               c.*, cl.name AS client_name, cl.code AS client_code,
               u.full_name AS owner_name, u.employee_code AS owner_code, u.city AS owner_city
             FROM cases c
             INNER JOIN clients cl ON cl.id = c.client_id
             LEFT JOIN users u ON u.id = c.current_owner_id
             WHERE c.id = :id AND c.organization_id = :org_id
             LIMIT 1'
        );
        $stmt->execute([':id' => $caseId, ':org_id' => $ctx['organization_id']]);
        $case = $stmt->fetch();

        if (!$case) {
            Http::error(404, 'CASE_NOT_FOUND', 'Case record not found.');
        }

        AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);
        if ($ctx['role_code'] !== 'MANAGEMENT' && (int)$case['current_owner_id'] !== (int)$ctx['user_id']) {
            Http::error(403, 'FORBIDDEN_CASE_ACCESS', 'You can only view cases currently assigned to you.');
        }
        $case['state'] = EmiAnalyticsService::inferStateFromCity($case['city'] ?? null, $case['state'] ?? null);
        $case['reachability_combo'] = EmiAnalyticsService::classifyCaseReachability($case);

        // Ownership timeline (half-open intervals [assigned_at, released_at))
        $oStmt = $pdo->prepare(
            'SELECT coh.*, ow.full_name AS owner_name, ow.employee_code AS owner_code,
                    ab.full_name AS assigned_by_name
             FROM case_ownership_history coh
             INNER JOIN users ow ON ow.id = coh.owner_id
             INNER JOIN users ab ON ab.id = coh.assigned_by
             WHERE coh.case_id = :cid
             ORDER BY coh.assigned_at DESC'
        );
        $oStmt->execute([':cid' => $caseId]);
        $ownership = $oStmt->fetchAll();

        // Attribute history (Management only or authorized)
        $aStmt = $pdo->prepare(
            'SELECT cah.*, u.full_name AS changed_by_name
             FROM case_attributes_history cah
             INNER JOIN users u ON u.id = cah.changed_by
             WHERE cah.case_id = :cid
             ORDER BY cah.effective_from DESC, cah.id DESC'
        );
        $aStmt->execute([':cid' => $caseId]);
        $attributes = $ctx['role_code'] === 'MANAGEMENT' ? $aStmt->fetchAll() : [];

        // Feedback
        $fStmt = $pdo->prepare(
            'SELECT cf.*, u.full_name AS user_name, u.employee_code
             FROM case_feedback cf
             INNER JOIN users u ON u.id = cf.user_id
             WHERE cf.case_id = :cid
             ORDER BY cf.created_at DESC'
        );
        $fStmt->execute([':cid' => $caseId]);
        $feedback = $fStmt->fetchAll();

        // Notes (filter out MANAGEMENT_ONLY for Employee role)
        $noteVis = $ctx['role_code'] === 'MANAGEMENT' ? '' : "AND cn.visibility = 'ALL_AUTHORIZED'";
        $nStmt = $pdo->prepare(
            "SELECT cn.*, u.full_name AS user_name, r.code AS user_role
             FROM case_notes cn
             INNER JOIN users u ON u.id = cn.user_id
             INNER JOIN roles r ON r.id = u.role_id
             WHERE cn.case_id = :cid $noteVis
             ORDER BY cn.created_at DESC"
        );
        $nStmt->execute([':cid' => $caseId]);
        $notes = $nStmt->fetchAll();

        // Case audit logs (Management only)
        $audits = [];
        if ($ctx['role_code'] === 'MANAGEMENT') {
            $auStmt = $pdo->prepare(
                'SELECT * FROM audit_logs
                 WHERE organization_id = :org_id AND entity_type = "case" AND entity_id = :eid
                 ORDER BY created_at DESC LIMIT 50'
            );
            $auStmt->execute([':org_id' => $ctx['organization_id'], ':eid' => (string)$caseId]);
            $audits = $auStmt->fetchAll();
        }

        // Case payment transactions & active settlement
        $pStmt = $pdo->prepare(
            'SELECT pt.*, u_own.full_name AS attributed_owner_name, u_own.employee_code AS attributed_owner_code,
                    u_dec.full_name AS decision_by_name
             FROM payment_transactions pt
             LEFT JOIN users u_own ON u_own.id = pt.attributed_owner_id
             LEFT JOIN users u_dec ON u_dec.id = pt.decision_by
             WHERE pt.case_id = :cid AND pt.organization_id = :org_id
             ORDER BY COALESCE(pt.payment_ts, pt.created_at) DESC'
        );
        $pStmt->execute([':cid' => $caseId, ':org_id' => $ctx['organization_id']]);
        $payments = $pStmt->fetchAll();

        $sStmt = $pdo->prepare(
            'SELECT cs.*, u.full_name AS confirmed_by_name
             FROM case_settlements cs
             INNER JOIN users u ON u.id = cs.confirmed_by
             WHERE cs.case_id = :cid AND cs.is_active = 1
             LIMIT 1'
        );
        $sStmt->execute([':cid' => $caseId]);
        $settlement = $sStmt->fetch() ?: null;

        $cshStmt = $pdo->prepare(
            'SELECT csh.*, u.full_name AS changed_by_name
             FROM case_status_history csh
             LEFT JOIN users u ON u.id = csh.changed_by
             WHERE csh.case_id = :cid AND csh.organization_id = :org_id
             ORDER BY csh.created_at DESC'
        );
        $cshStmt->execute([':cid' => $caseId, ':org_id' => $ctx['organization_id']]);
        $statusHistory = $cshStmt->fetchAll();

        $reasStmt = $pdo->prepare(
            "SELECT r.*,
                    u_prev.full_name AS previous_executive_name, u_prev.employee_code AS previous_executive_code,
                    u_new.full_name AS new_executive_name, u_new.employee_code AS new_executive_code,
                    u_by.full_name AS reassigned_by_name, u_by.employee_code AS reassigned_by_code,
                    DATE_FORMAT(CONVERT_TZ(r.reassigned_at, '+00:00', '+05:30'), '%Y-%m-%d') AS reassigned_date_ist,
                    CONCAT(DATE_FORMAT(CONVERT_TZ(r.reassigned_at, '+00:00', '+05:30'), '%H:%i:%s'), ' IST') AS reassigned_time_ist
             FROM paid_case_reassignments r
             LEFT JOIN users u_prev ON u_prev.id = r.previous_executive_id
             INNER JOIN users u_new ON u_new.id = r.new_executive_id
             INNER JOIN users u_by ON u_by.id = r.reassigned_by
             WHERE r.case_id = :cid AND r.organization_id = :org_id
             ORDER BY r.reassigned_at DESC, r.id DESC"
        );
        $reasStmt->execute([':cid' => $caseId, ':org_id' => $ctx['organization_id']]);
        $reassignmentHistory = $reasStmt->fetchAll();

        $csStmt = $pdo->prepare(
            'SELECT ccs.*, u.full_name AS user_name, u.employee_code
             FROM case_call_sessions ccs
             INNER JOIN users u ON u.id = ccs.user_id
             WHERE ccs.case_id = :cid AND ccs.organization_id = :org_id
             ORDER BY ccs.started_at DESC LIMIT 30'
        );
        $csStmt->execute([':cid' => $caseId, ':org_id' => $ctx['organization_id']]);
        $callSessions = $csStmt->fetchAll();

        $clSt = $pdo->prepare('SELECT * FROM client_settings WHERE organization_id = :org_id AND client_id = :cid LIMIT 1');
        $clSt->execute([':org_id' => $ctx['organization_id'], ':cid' => $case['client_id']]);
        $clSettings = $clSt->fetch() ?: [];
        $posLim = (float)($clSettings['small_case_pos_limit'] ?? 25000);
        $emiLim = (float)($clSettings['small_case_emi_limit'] ?? 5000);
        $ruleMode = strtoupper((string)($clSettings['small_case_rule_mode'] ?? 'AND'));
        $cPos = (float)$case['principal_outstanding'];
        $cEmi = (float)$case['emi_amount'];
        $case['is_small_case'] = $ruleMode === 'OR'
            ? (($posLim > 0 && $cPos <= $posLim) || ($emiLim > 0 && $cEmi <= $emiLim))
            : (($posLim <= 0 || $cPos <= $posLim) && ($emiLim <= 0 || $cEmi <= $emiLim));
        $case['small_case_rule_summary'] = 'POS ≤ ₹' . number_format($posLim, 0) . ' ' . $ruleMode . ' EMI ≤ ₹' . number_format($emiLim, 0);

        // Strict privacy rule: ALL roles see masked numbers until an explicit OPEN Reveal-to-Dial session exists.
        $revealedSlots = [];
        $openSession = null;
        foreach ($callSessions as $csRow) {
            if ((int)$csRow['user_id'] === (int)$ctx['user_id'] && ($csRow['status'] ?? '') === 'OPEN') {
                $revealedSlots[] = $csRow['phone_slot'];
                if ($openSession === null) {
                    $openSession = $csRow;
                }
            }
        }
        WorkActivityController::applyStrictPhoneMasking($case, $revealedSlots, $openSession);

        $case['zero_credit_excluded'] = !empty($case['zero_credit_excluded']);
        $emiAnalytics = EmiAnalyticsService::evaluateCaseById($pdo, (int)$ctx['organization_id'], $case);

        $mpStmt = $pdo->prepare(
            'SELECT mp.*, fu.full_name AS from_user_name, fu.employee_code AS from_employee_code,
                    ru.full_name AS resolved_by_name
             FROM management_pings mp
             INNER JOIN users fu ON fu.id = mp.from_user_id
             LEFT JOIN users ru ON ru.id = mp.resolved_by
             WHERE mp.case_id = :cid AND mp.organization_id = :org_id
             ORDER BY mp.created_at DESC, mp.id DESC'
        );
        $mpStmt->execute([':cid' => $caseId, ':org_id' => $ctx['organization_id']]);
        $managementPings = $mpStmt->fetchAll();

        Http::success([
            'case' => $case,
            'emi_analytics' => $emiAnalytics,
            'ownership_history' => $ownership,
            'attribute_history' => $attributes,
            'case_status_history' => $statusHistory,
            'call_sessions' => $callSessions,
            'feedback' => $feedback,
            'notes' => $notes,
            'audit_logs' => $audits,
            'payments' => $payments,
            'settlement' => $settlement,
            'reassignment_history' => $reassignmentHistory,
            'management_pings' => $managementPings,
        ]);
    }

    public static function update(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        if (!array_key_exists('state', $body)) {
            Http::error(422, 'VALIDATION_ERROR', 'No editable case attributes supplied.');
        }

        $rawState = $body['state'];
        $nextState = $rawState !== null && trim((string)$rawState) !== '' ? trim((string)$rawState) : null;
        if ($nextState !== null && mb_strlen($nextState) > 80) {
            Http::error(422, 'VALIDATION_ERROR', 'State must be 80 characters or fewer.', ['state' => 'Max 80 characters.']);
        }

        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $cStmt->execute([':id' => $caseId, ':org_id' => $ctx['organization_id']]);
            $case = $cStmt->fetch();
            if (!$case) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'Case record not found.');
            }
            AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);

            $oldState = $case['state'] ?? null;
            if ((string)($oldState ?? '') !== (string)($nextState ?? '')) {
                $pdo->prepare(
                    'INSERT INTO case_attributes_history (organization_id, client_id, case_id, import_batch_id, field_name, old_value, new_value, changed_by)
                     VALUES (:org_id, :cid, :case_id, NULL, "state", :oldv, :newv, :uid)'
                )->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':cid' => $case['client_id'],
                    ':case_id' => $caseId,
                    ':oldv' => $oldState,
                    ':newv' => $nextState,
                    ':uid' => $ctx['user_id'],
                ]);

                $pdo->prepare(
                    'UPDATE cases SET state = :st, row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :id'
                )->execute([
                    ':st' => $nextState,
                    ':id' => $caseId,
                ]);

                AuditService::log(
                    $pdo,
                    (int)$ctx['organization_id'],
                    (int)$case['client_id'],
                    (int)$ctx['user_id'],
                    (string)$ctx['role_code'],
                    'CASE_ATTRIBUTES_UPDATED',
                    'case',
                    $caseId,
                    ['state' => $oldState],
                    ['state' => $nextState]
                );
            }

            $pdo->commit();
            Http::success([
                'id' => $caseId,
                'city' => $case['city'],
                'state' => $nextState ?? EmiAnalyticsService::inferStateFromCity($case['city'] ?? null, null),
                'row_version' => (int)$case['row_version'] + ((string)($oldState ?? '') !== (string)($nextState ?? '') ? 1 : 0),
            ]);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function updateContacts(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();

        $r1Name = trim((string)($body['ref1_name'] ?? ''));
        $r1MobRaw = preg_replace('/\D+/', '', (string)($body['ref1_mobile'] ?? '')) ?? '';
        $r2Name = trim((string)($body['ref2_name'] ?? ''));
        $r2MobRaw = preg_replace('/\D+/', '', (string)($body['ref2_mobile'] ?? '')) ?? '';

        $fields = [];
        if ($r1MobRaw !== '' && strlen($r1MobRaw) !== 10) {
            $fields['ref1_mobile'] = 'REF 1 mobile must be 10 digits.';
        }
        if ($r2MobRaw !== '' && strlen($r2MobRaw) !== 10) {
            $fields['ref2_mobile'] = 'REF 2 mobile must be 10 digits.';
        }
        if ($fields !== []) {
            Http::error(422, 'VALIDATION_ERROR', 'Check reference mobile numbers.', $fields);
        }

        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $cStmt->execute([':id' => $caseId, ':org_id' => $ctx['organization_id']]);
            $case = $cStmt->fetch();
            if (!$case) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'Case not found.');
            }
            AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);
            if ($ctx['role_code'] !== 'MANAGEMENT' && (int)$case['current_owner_id'] !== (int)$ctx['user_id']) {
                $pdo->rollBack();
                Http::error(403, 'FORBIDDEN_CASE_ACCESS', 'You can only update reference contacts on your assigned cases.');
            }

            $before = [
                'ref1_name' => $case['ref1_name'] ?? null,
                'ref1_mobile' => $case['ref1_mobile'] ?? null,
                'ref2_name' => $case['ref2_name'] ?? null,
                'ref2_mobile' => $case['ref2_mobile'] ?? null,
            ];
            $nextVals = [
                'ref1_name' => $r1Name !== '' ? $r1Name : null,
                'ref1_mobile' => $r1MobRaw !== '' ? $r1MobRaw : null,
                'ref2_name' => $r2Name !== '' ? $r2Name : null,
                'ref2_mobile' => $r2MobRaw !== '' ? $r2MobRaw : null,
            ];

            $insAttr = $pdo->prepare(
                'INSERT INTO case_attributes_history (organization_id, client_id, case_id, import_batch_id, field_name, old_value, new_value, changed_by)
                 VALUES (:org_id, :cid, :case_id, NULL, :fld, :oldv, :newv, :uid)'
            );
            foreach ($before as $fld => $oldVal) {
                if ((string)($oldVal ?? '') !== (string)($nextVals[$fld] ?? '')) {
                    $insAttr->execute([
                        ':org_id' => $ctx['organization_id'],
                        ':cid' => $case['client_id'],
                        ':case_id' => $caseId,
                        ':fld' => $fld,
                        ':oldv' => $oldVal,
                        ':newv' => $nextVals[$fld],
                        ':uid' => $ctx['user_id'],
                    ]);
                }
            }

            $pdo->prepare(
                'UPDATE cases
                 SET ref1_name = :r1n, ref1_mobile = :r1m, ref2_name = :r2n, ref2_mobile = :r2m,
                     row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6)
                 WHERE id = :id'
            )->execute([
                ':r1n' => $nextVals['ref1_name'],
                ':r1m' => $nextVals['ref1_mobile'],
                ':r2n' => $nextVals['ref2_name'],
                ':r2m' => $nextVals['ref2_mobile'],
                ':id' => $caseId,
            ]);

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$case['client_id'],
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'CASE_REF_CONTACTS_UPDATED',
                'case',
                $caseId,
                $before,
                $nextVals
            );

            $pdo->commit();
            Http::success(array_merge(['id' => $caseId], $nextVals));
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function addFeedback(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();

        $rawDialedSlot = strtoupper(trim((string)($body['dialed_slot'] ?? '')));
        $explicitSlot = in_array($rawDialedSlot, ['MAIN', 'REF1', 'REF2'], true) ? $rawDialedSlot : null;

        $isStructured = $explicitSlot !== null
            || isset($body['standard_feedback'])
            || isset($body['availability'])
            || isset($body['feedback_type'])
            || isset($body['ref1_standard_feedback'])
            || isset($body['ref2_standard_feedback']);
        $fields = [];

        $availability = 'No';
        $standardFeedback = 'Other';
        $nonContactableReason = null;
        $detailedFeedback = '';
        $feedbackType = 'Hold';
        $contactStatus = 'CONTACTED';

        $ref1Availability = null;
        $ref1StandardFeedback = null;
        $ref1NcReason = null;
        $ref1DetailedFeedback = null;

        $ref2Availability = null;
        $ref2StandardFeedback = null;
        $ref2NcReason = null;
        $ref2DetailedFeedback = null;

        $hasMainUpdate = false;
        $hasRef1Update = false;
        $hasRef2Update = false;
        $explicitTypeSent = false;

        $mergedOptions = FeedbackTaxonomy::getMergedOptions($pdo, (int)$ctx['organization_id']);
        $allowedAvailability = $mergedOptions['availability_options'];
        $allowedStandardFeedback = $mergedOptions['standard_feedback_options'];
        $allowedNcReasons = $mergedOptions['non_contactable_reasons'];
        $allowedFeedbackTypes = $mergedOptions['feedback_type_options'];

        if ($isStructured && $explicitSlot === 'REF1') {
            $r1Avail = FeedbackTaxonomy::matchOption($body['ref1_availability'] ?? ($body['availability'] ?? null), $allowedAvailability);
            $r1Std = FeedbackTaxonomy::matchOption($body['ref1_standard_feedback'] ?? ($body['standard_feedback'] ?? null), $allowedStandardFeedback);
            $r1Detail = trim((string)($body['ref1_detailed_feedback'] ?? $body['ref1_feedback'] ?? $body['detailed_feedback'] ?? $body['remarks'] ?? ''));
            $typeMatched = array_key_exists('feedback_type', $body) && $body['feedback_type'] !== null && trim((string)$body['feedback_type']) !== ''
                ? FeedbackTaxonomy::matchOption($body['feedback_type'], $allowedFeedbackTypes)
                : null;
            if (array_key_exists('feedback_type', $body) && $body['feedback_type'] !== null && trim((string)$body['feedback_type']) !== '' && $typeMatched === null) {
                $fields['feedback_type'] = 'Select a valid Type.';
            }
            if ($r1Avail === null) $fields['ref1_availability'] = 'REF 1 Availability is required.';
            if ($r1Std === null) $fields['ref1_standard_feedback'] = 'REF 1 Standard Feedback is required.';
            if ($r1Detail === '') $fields['ref1_detailed_feedback'] = 'REF 1 Detailed Feedback is required.';
            if ($r1Std === 'Non Contactable') {
                $r1Nc = FeedbackTaxonomy::matchOption($body['ref1_non_contactable_reason'] ?? ($body['non_contactable_reason'] ?? null), $allowedNcReasons);
                if ($r1Nc === null) $fields['ref1_non_contactable_reason'] = 'Select REF 1 Non Contactable reason.';
                else $ref1NcReason = $r1Nc;
            }
            if (array_key_exists('ref1_mobile', $body) && trim((string)$body['ref1_mobile']) !== '') {
                $m1 = preg_replace('/\D+/', '', (string)$body['ref1_mobile']) ?? '';
                if (strlen($m1) !== 10) $fields['ref1_mobile'] = 'REF 1 mobile must be 10 digits.';
            }
            if ($fields !== []) {
                Http::error(422, 'VALIDATION_ERROR', 'Please complete REF 1 call feedback fields.', $fields);
            }

            $hasRef1Update = true;
            $ref1Availability = $r1Avail;
            $ref1StandardFeedback = $r1Std;
            $ref1DetailedFeedback = $r1Detail;
            $availability = (string)$r1Avail;
            $standardFeedback = (string)$r1Std;
            $nonContactableReason = $ref1NcReason;
            $detailedFeedback = $r1Detail;
            if ($typeMatched !== null) {
                $feedbackType = $typeMatched;
                $explicitTypeSent = true;
            }
            $contactStatus = FeedbackTaxonomy::mapStandardFeedbackToLegacyStatus($standardFeedback);
        } elseif ($isStructured && $explicitSlot === 'REF2') {
            $r2Avail = FeedbackTaxonomy::matchOption($body['ref2_availability'] ?? ($body['availability'] ?? null), $allowedAvailability);
            $r2Std = FeedbackTaxonomy::matchOption($body['ref2_standard_feedback'] ?? ($body['standard_feedback'] ?? null), $allowedStandardFeedback);
            $r2Detail = trim((string)($body['ref2_detailed_feedback'] ?? $body['ref2_feedback'] ?? $body['detailed_feedback'] ?? $body['remarks'] ?? ''));
            $typeMatched = array_key_exists('feedback_type', $body) && $body['feedback_type'] !== null && trim((string)$body['feedback_type']) !== ''
                ? FeedbackTaxonomy::matchOption($body['feedback_type'], $allowedFeedbackTypes)
                : null;
            if (array_key_exists('feedback_type', $body) && $body['feedback_type'] !== null && trim((string)$body['feedback_type']) !== '' && $typeMatched === null) {
                $fields['feedback_type'] = 'Select a valid Type.';
            }
            if ($r2Avail === null) $fields['ref2_availability'] = 'REF 2 Availability is required.';
            if ($r2Std === null) $fields['ref2_standard_feedback'] = 'REF 2 Standard Feedback is required.';
            if ($r2Detail === '') $fields['ref2_detailed_feedback'] = 'REF 2 Detailed Feedback is required.';
            if ($r2Std === 'Non Contactable') {
                $r2Nc = FeedbackTaxonomy::matchOption($body['ref2_non_contactable_reason'] ?? ($body['non_contactable_reason'] ?? null), $allowedNcReasons);
                if ($r2Nc === null) $fields['ref2_non_contactable_reason'] = 'Select REF 2 Non Contactable reason.';
                else $ref2NcReason = $r2Nc;
            }
            if (array_key_exists('ref2_mobile', $body) && trim((string)$body['ref2_mobile']) !== '') {
                $m2 = preg_replace('/\D+/', '', (string)$body['ref2_mobile']) ?? '';
                if (strlen($m2) !== 10) $fields['ref2_mobile'] = 'REF 2 mobile must be 10 digits.';
            }
            if ($fields !== []) {
                Http::error(422, 'VALIDATION_ERROR', 'Please complete REF 2 call feedback fields.', $fields);
            }

            $hasRef2Update = true;
            $ref2Availability = $r2Avail;
            $ref2StandardFeedback = $r2Std;
            $ref2DetailedFeedback = $r2Detail;
            $availability = (string)$r2Avail;
            $standardFeedback = (string)$r2Std;
            $nonContactableReason = $ref2NcReason;
            $detailedFeedback = $r2Detail;
            if ($typeMatched !== null) {
                $feedbackType = $typeMatched;
                $explicitTypeSent = true;
            }
            $contactStatus = FeedbackTaxonomy::mapStandardFeedbackToLegacyStatus($standardFeedback);
        } elseif ($isStructured) {
            $availMatched = FeedbackTaxonomy::matchOption($body['availability'] ?? null, $allowedAvailability);
            $stdMatched = FeedbackTaxonomy::matchOption($body['standard_feedback'] ?? null, $allowedStandardFeedback);
            $typeMatched = FeedbackTaxonomy::matchOption($body['feedback_type'] ?? null, $allowedFeedbackTypes);
            $detailStr = trim((string)($body['detailed_feedback'] ?? $body['remarks'] ?? ''));

            if ($availMatched === null) $fields['availability'] = 'Select Main Availability (Yes, No, or Third Party).';
            if ($stdMatched === null) $fields['standard_feedback'] = 'Select a valid Standard Feedback.';
            if ($detailStr === '') $fields['detailed_feedback'] = 'Detailed Feedback is required.';
            if ($typeMatched === null) $fields['feedback_type'] = 'Select a valid Type.';

            if ($stdMatched === 'Non Contactable') {
                $nonContactableReason = FeedbackTaxonomy::matchOption($body['non_contactable_reason'] ?? null, $allowedNcReasons);
                if ($nonContactableReason === null) {
                    $fields['non_contactable_reason'] = 'Select a Non Contactable reason.';
                }
            }

            // Legacy multi-contact enforcement ONLY when dialed_slot is NOT specified
            $needsBothRefs = ($explicitSlot === null) && ($stdMatched === 'RNR' || $stdMatched === 'Non Contactable');

            $r1Avail = FeedbackTaxonomy::matchOption($body['ref1_availability'] ?? null, $allowedAvailability);
            $r1Std = FeedbackTaxonomy::matchOption($body['ref1_standard_feedback'] ?? null, $allowedStandardFeedback);
            $r1Detail = trim((string)($body['ref1_detailed_feedback'] ?? $body['ref1_feedback'] ?? ''));
            $r1Any = ($explicitSlot === null) && (!empty($body['ref1_availability']) || !empty($body['ref1_standard_feedback']) || $r1Detail !== '');

            if ($needsBothRefs || $r1Any) {
                if ($r1Avail === null) $fields['ref1_availability'] = 'REF 1 Availability is required.';
                if ($r1Std === null) $fields['ref1_standard_feedback'] = 'REF 1 Standard Feedback is required.';
                if ($r1Detail === '') $fields['ref1_detailed_feedback'] = 'REF 1 Detailed Feedback is required.';
                if ($r1Std === 'Non Contactable') {
                    $r1Nc = FeedbackTaxonomy::matchOption($body['ref1_non_contactable_reason'] ?? null, $allowedNcReasons);
                    if ($r1Nc === null) $fields['ref1_non_contactable_reason'] = 'Select REF 1 Non Contactable reason.';
                    else $ref1NcReason = $r1Nc;
                }
                $ref1Availability = $r1Avail;
                $ref1StandardFeedback = $r1Std;
                $ref1DetailedFeedback = $r1Detail !== '' ? $r1Detail : null;
                $hasRef1Update = ($r1Std !== null);
            }

            $r2Avail = FeedbackTaxonomy::matchOption($body['ref2_availability'] ?? null, $allowedAvailability);
            $r2Std = FeedbackTaxonomy::matchOption($body['ref2_standard_feedback'] ?? null, $allowedStandardFeedback);
            $r2Detail = trim((string)($body['ref2_detailed_feedback'] ?? $body['ref2_feedback'] ?? ''));
            $r2Any = ($explicitSlot === null) && (!empty($body['ref2_availability']) || !empty($body['ref2_standard_feedback']) || $r2Detail !== '');

            if ($needsBothRefs || $r2Any) {
                if ($r2Avail === null) $fields['ref2_availability'] = 'REF 2 Availability is required.';
                if ($r2Std === null) $fields['ref2_standard_feedback'] = 'REF 2 Standard Feedback is required.';
                if ($r2Detail === '') $fields['ref2_detailed_feedback'] = 'REF 2 Detailed Feedback is required.';
                if ($r2Std === 'Non Contactable') {
                    $r2Nc = FeedbackTaxonomy::matchOption($body['ref2_non_contactable_reason'] ?? null, $allowedNcReasons);
                    if ($r2Nc === null) $fields['ref2_non_contactable_reason'] = 'Select REF 2 Non Contactable reason.';
                    else $ref2NcReason = $r2Nc;
                }
                $ref2Availability = $r2Avail;
                $ref2StandardFeedback = $r2Std;
                $ref2DetailedFeedback = $r2Detail !== '' ? $r2Detail : null;
                $hasRef2Update = ($r2Std !== null);
            }

            if (array_key_exists('ref1_mobile', $body) && trim((string)$body['ref1_mobile']) !== '') {
                $m1 = preg_replace('/\D+/', '', (string)$body['ref1_mobile']) ?? '';
                if (strlen($m1) !== 10) $fields['ref1_mobile'] = 'REF 1 mobile must be 10 digits.';
            }
            if (array_key_exists('ref2_mobile', $body) && trim((string)$body['ref2_mobile']) !== '') {
                $m2 = preg_replace('/\D+/', '', (string)$body['ref2_mobile']) ?? '';
                if (strlen($m2) !== 10) $fields['ref2_mobile'] = 'REF 2 mobile must be 10 digits.';
            }

            if ($fields !== []) {
                Http::error(422, 'VALIDATION_ERROR', 'Please complete all required structured feedback fields.', $fields);
            }
            $hasMainUpdate = true;
            $availability = (string)$availMatched;
            $standardFeedback = (string)$stdMatched;
            $detailedFeedback = $detailStr;
            $feedbackType = (string)$typeMatched;
            $explicitTypeSent = true;
            $contactStatus = FeedbackTaxonomy::mapStandardFeedbackToLegacyStatus($standardFeedback);
        } else {
            $contactStatus = strtoupper(trim((string)($body['contact_status'] ?? '')));
            $remarks = trim((string)($body['remarks'] ?? ''));
            $validContact = ['CONTACTED', 'NOT_REACHABLE', 'WRONG_NUMBER', 'PROMISE_TO_PAY', 'DISPUTE', 'REFUSED', 'OTHER'];
            if (!in_array($contactStatus, $validContact, true)) {
                $fields['contact_status'] = 'Select a valid contact status.';
            }
            if ($remarks === '') {
                $fields['remarks'] = 'Remarks are required.';
            }
            if ($fields !== []) {
                Http::error(422, 'VALIDATION_ERROR', 'Please provide valid feedback details.', $fields);
            }
            $mapped = FeedbackTaxonomy::mapLegacyStatusToStructuredDefaults($contactStatus);
            $hasMainUpdate = true;
            $availability = $mapped['availability'];
            $standardFeedback = $mapped['standard_feedback'];
            $nonContactableReason = $mapped['non_contactable_reason'];
            $detailedFeedback = $remarks;
            $feedbackType = $mapped['feedback_type'];
            $explicitTypeSent = true;
        }

        $feedbackCode = trim((string)($body['feedback_code'] ?? 'TELECALL_DISPOSITION'));
        $followUp = trim((string)($body['next_follow_up_at'] ?? ''));

        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $cStmt->execute([':id' => $caseId, ':org_id' => $ctx['organization_id']]);
            $case = $cStmt->fetch();
            if (!$case) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'Case not found.');
            }
            AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);
            if ($ctx['role_code'] !== 'MANAGEMENT' && (int)$case['current_owner_id'] !== (int)$ctx['user_id']) {
                $pdo->rollBack();
                Http::error(403, 'FORBIDDEN_CASE_ACCESS', 'You can only add feedback to your assigned cases.');
            }

            // Inline REF 1 / REF 2 contact edits if supplied
            $refCols = [
                'ref1_name' => $case['ref1_name'] ?? null,
                'ref1_mobile' => $case['ref1_mobile'] ?? null,
                'ref2_name' => $case['ref2_name'] ?? null,
                'ref2_mobile' => $case['ref2_mobile'] ?? null,
            ];
            $refChanged = false;
            $insAttr = $pdo->prepare(
                'INSERT INTO case_attributes_history (organization_id, client_id, case_id, import_batch_id, field_name, old_value, new_value, changed_by)
                 VALUES (:org_id, :cid, :case_id, NULL, :fld, :oldv, :newv, :uid)'
            );
            foreach (['ref1_name' => false, 'ref1_mobile' => true, 'ref2_name' => false, 'ref2_mobile' => true] as $fld => $isMob) {
                if (array_key_exists($fld, $body)) {
                    $clean = $isMob
                        ? ((preg_replace('/\D+/', '', (string)$body[$fld]) ?? '') ?: null)
                        : (trim((string)$body[$fld]) ?: null);
                    if ((string)($refCols[$fld] ?? '') !== (string)($clean ?? '')) {
                        $insAttr->execute([
                            ':org_id' => $ctx['organization_id'],
                            ':cid' => $case['client_id'],
                            ':case_id' => $caseId,
                            ':fld' => $fld,
                            ':oldv' => $refCols[$fld],
                            ':newv' => $clean,
                            ':uid' => $ctx['user_id'],
                        ]);
                        $refCols[$fld] = $clean;
                        $refChanged = true;
                    }
                }
            }

            // Auto-open Release Request when explicit Type = Release on eligible ACTIVE case
            $autoReleaseRequestId = null;
            $autoReleaseStatus = null;
            $autoReleaseNote = null;

            if ($explicitTypeSent && $feedbackType === 'Release') {
                $openRelStmt = $pdo->prepare(
                    "SELECT id FROM release_requests WHERE organization_id = :org_id AND case_id = :cid AND status IN ('PENDING','NEEDS_CLARIFICATION') LIMIT 1"
                );
                $openRelStmt->execute([':org_id' => $ctx['organization_id'], ':cid' => $caseId]);
                $hasOpenRelease = (bool)$openRelStmt->fetchColumn();

                $trStmt = $pdo->prepare(
                    "SELECT tri.id FROM transfer_request_items tri
                     INNER JOIN transfer_requests tr ON tr.id = tri.transfer_request_id
                     WHERE tri.case_id = :cid AND tr.status IN ('PENDING_RECIPIENT','PENDING_MANAGEMENT')
                     LIMIT 1"
                );
                $trStmt->execute([':cid' => $caseId]);
                $inTransfer = (bool)$trStmt->fetchColumn();

                if (empty($case['current_owner_id'])) {
                    $autoReleaseStatus = 'SKIPPED';
                    $autoReleaseNote = 'Feedback saved, but case has no current owner to release.';
                } elseif ($case['case_status'] !== 'ACTIVE') {
                    $autoReleaseStatus = 'SKIPPED';
                    $autoReleaseNote = "Feedback saved; release request not opened because case status is {$case['case_status']}.";
                } elseif (!empty($case['is_locked']) || $case['settlement_status'] === 'CONFIRMED_SETTLED') {
                    $autoReleaseStatus = 'SKIPPED';
                    $autoReleaseNote = 'Feedback saved; locked or settled cases cannot open a release request.';
                } elseif ($hasOpenRelease) {
                    $autoReleaseStatus = 'SKIPPED';
                    $autoReleaseNote = 'Feedback saved; an active release request already exists for this case.';
                } elseif ($inTransfer) {
                    $autoReleaseStatus = 'SKIPPED';
                    $autoReleaseNote = 'Feedback saved; case currently has a pending transfer request.';
                } else {
                    $rrStmt = $pdo->prepare(
                        "SELECT id, label FROM release_reasons WHERE organization_id = :org_id AND is_active = 1 ORDER BY is_system_default DESC, id ASC"
                    );
                    $rrStmt->execute([':org_id' => $ctx['organization_id']]);
                    $reasons = $rrStmt->fetchAll();
                    $requestedReasonId = (int)($body['release_reason_id'] ?? 0);
                    $matchedReason = null;
                    if ($requestedReasonId > 0) {
                        foreach ($reasons as $r) {
                            if ((int)$r['id'] === $requestedReasonId) {
                                $matchedReason = $r;
                                break;
                            }
                        }
                    }
                    if (!$matchedReason) {
                        foreach ($reasons as $r) {
                            if ($standardFeedback === 'Non Contactable' && str_contains(strtolower((string)$r['label']), 'unreachable')) {
                                $matchedReason = $r;
                                break;
                            }
                        }
                    }
                    if (!$matchedReason) {
                        foreach ($reasons as $r) {
                            if (str_contains(strtolower((string)$r['label']), 'other')) {
                                $matchedReason = $r;
                                break;
                            }
                        }
                    }
                    if (!$matchedReason && $reasons !== []) {
                        $matchedReason = $reasons[0];
                    }

                    $reasonId = $matchedReason ? (int)$matchedReason['id'] : null;
                    $reasonLabel = $matchedReason ? (string)$matchedReason['label'] : "Feedback Release ({$standardFeedback})";
                    $ncSuffix = $nonContactableReason ? " - {$nonContactableReason}" : '';
                    $lastActStr = "{$availability} · {$standardFeedback}" . ($nonContactableReason ? " ({$nonContactableReason})" : '');

                    $relIns = $pdo->prepare(
                        "INSERT INTO release_requests
                         (organization_id, client_id, case_id, requested_by, current_owner_id, release_reason_id, reason_text, remarks, last_action_feedback, status, submitted_at)
                         VALUES (:org_id, :cid, :case_id, :req_by, :owner_id, :reason_id, :reason_text, :remarks, :last_fb, 'PENDING', UTC_TIMESTAMP(6))"
                    );
                    $relIns->execute([
                        ':org_id' => $ctx['organization_id'],
                        ':cid' => $case['client_id'],
                        ':case_id' => $caseId,
                        ':req_by' => $ctx['user_id'],
                        ':owner_id' => $case['current_owner_id'],
                        ':reason_id' => $reasonId,
                        ':reason_text' => $reasonLabel,
                        ':remarks' => "Auto-opened from Telecalling Feedback ({$standardFeedback}{$ncSuffix}): {$detailedFeedback}",
                        ':last_fb' => $lastActStr,
                    ]);
                    $autoReleaseRequestId = (int)$pdo->lastInsertId();

                    $pdo->prepare(
                        "INSERT INTO release_request_events (release_request_id, organization_id, actor_id, event_type, message)
                         VALUES (:rid, :org_id, :actor, 'SUBMITTED', :msg)"
                    )->execute([
                        ':rid' => $autoReleaseRequestId,
                        ':org_id' => $ctx['organization_id'],
                        ':actor' => $ctx['user_id'],
                        ':msg' => "Auto-submitted from feedback Type=Release: {$detailedFeedback}",
                    ]);

                    $pdo->prepare(
                        "INSERT INTO case_status_history (organization_id, client_id, case_id, from_status, to_status, trigger_event, changed_by, request_id)
                         VALUES (:org_id, :cid, :case_id, :from_st, 'RELEASE_REQUESTED', 'FEEDBACK_AUTO_RELEASE', :uid, :req_id)"
                    )->execute([
                        ':org_id' => $ctx['organization_id'],
                        ':cid' => $case['client_id'],
                        ':case_id' => $caseId,
                        ':from_st' => $case['case_status'],
                        ':uid' => $ctx['user_id'],
                        ':req_id' => Http::requestId(),
                    ]);

                    $pdo->prepare(
                        "UPDATE cases SET case_status = 'RELEASE_REQUESTED', row_version = row_version + 1 WHERE id = :id"
                    )->execute([':id' => $caseId]);

                    $autoReleaseStatus = 'OPENED';
                    $autoReleaseNote = "Pending Release Request #{$autoReleaseRequestId} opened automatically for Management review.";

                    self::notifyManagementUsersSafe(
                        $pdo,
                        (int)$ctx['organization_id'],
                        'FEEDBACK_AUTO_RELEASE',
                        "Feedback Release Request: {$case['agreement_id']}",
                        "{$ctx['full_name']} logged Type=Release on {$case['agreement_id']} ({$standardFeedback}).",
                        '/releases?tab=release',
                        (int)$ctx['user_id']
                    );

                    AuditService::log(
                        $pdo,
                        (int)$ctx['organization_id'],
                        (int)$case['client_id'],
                        (int)$ctx['user_id'],
                        (string)$ctx['role_code'],
                        'RELEASE_REQUEST_AUTO_OPENED_FROM_FEEDBACK',
                        'release_request',
                        $autoReleaseRequestId,
                        ['case_id' => $caseId, 'case_status' => 'ACTIVE'],
                        ['case_id' => $caseId, 'case_status' => 'RELEASE_REQUESTED', 'feedback_type' => 'Release']
                    );
                }
            }

            // Compute Reveal-to-Dial call duration matching explicit slot when available
            if ($explicitSlot !== null) {
                $csStmt = $pdo->prepare(
                    "SELECT * FROM case_call_sessions
                     WHERE organization_id = :org_id AND case_id = :cid AND user_id = :uid AND status = 'OPEN'
                     ORDER BY (phone_slot = :pref_slot) DESC, started_at DESC, id DESC LIMIT 1 FOR UPDATE"
                );
                $csStmt->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':cid' => $caseId,
                    ':uid' => $ctx['user_id'],
                    ':pref_slot' => $explicitSlot,
                ]);
            } else {
                $csStmt = $pdo->prepare(
                    "SELECT * FROM case_call_sessions
                     WHERE organization_id = :org_id AND case_id = :cid AND user_id = :uid AND status = 'OPEN'
                     ORDER BY started_at DESC, id DESC LIMIT 1 FOR UPDATE"
                );
                $csStmt->execute([':org_id' => $ctx['organization_id'], ':cid' => $caseId, ':uid' => $ctx['user_id']]);
            }
            $openCs = $csStmt->fetch() ?: null;
            $callSessionId = $openCs ? (int)$openCs['id'] : null;
            $dialedSlot = $explicitSlot ?? ($openCs ? (string)$openCs['phone_slot'] : null);
            $callDurationSec = $openCs ? max(1, time() - (int)strtotime((string)$openCs['started_at'])) : null;

            $prevFbStmt = $pdo->prepare(
                "SELECT created_at FROM case_feedback
                 WHERE organization_id = :org_id AND user_id = :uid
                   AND DATE(CONVERT_TZ(created_at, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))
                 ORDER BY created_at DESC, id DESC LIMIT 1"
            );
            $prevFbStmt->execute([':org_id' => $ctx['organization_id'], ':uid' => $ctx['user_id']]);
            $prevFbAt = $prevFbStmt->fetchColumn();
            $feedbackGapSec = null;
            if ($prevFbAt) {
                $prevTs = (int)strtotime((string)$prevFbAt);
                $rawGap = max(0, time() - $prevTs);
                $brkStmt = $pdo->prepare(
                    "SELECT started_at, COALESCE(ended_at, UTC_TIMESTAMP(6)) AS eff_end
                     FROM user_work_sessions
                     WHERE organization_id = :org_id AND user_id = :uid AND state IN ('ON_BREAK','IDLE')
                       AND COALESCE(ended_at, UTC_TIMESTAMP(6)) > :prev_at"
                );
                $brkStmt->execute([':org_id' => $ctx['organization_id'], ':uid' => $ctx['user_id'], ':prev_at' => $prevFbAt]);
                $pauseSec = 0;
                foreach ($brkStmt->fetchAll() as $b) {
                    $sTs = max($prevTs, (int)strtotime((string)$b['started_at']));
                    $eTs = min(time(), (int)strtotime((string)$b['eff_end']));
                    if ($eTs > $sTs) $pauseSec += ($eTs - $sTs);
                }
                $feedbackGapSec = max(0, $rawGap - $pauseSec);
            }

            $ins = $pdo->prepare(
                'INSERT INTO case_feedback
                 (organization_id, client_id, case_id, user_id, contact_status, feedback_code, remarks,
                  availability, standard_feedback, non_contactable_reason, detailed_feedback,
                  ref1_availability, ref1_standard_feedback, ref1_non_contactable_reason, ref1_detailed_feedback,
                  ref2_availability, ref2_standard_feedback, ref2_non_contactable_reason, ref2_detailed_feedback,
                  feedback_type, auto_release_request_id, call_session_id, call_duration_seconds, feedback_gap_seconds, dialed_slot, next_follow_up_at)
                 VALUES
                 (:org_id, :cid, :case_id, :uid, :cs, :fc, :rem,
                  :avail, :std_fb, :nc_res, :det_fb,
                  :r1_avail, :r1_std, :r1_nc, :r1_det,
                  :r2_avail, :r2_std, :r2_nc, :r2_det,
                  :ftype, :auto_rr, :csid, :cdur, :fgap, :dslot, :fup)'
            );
            $ins->execute([
                ':org_id' => $ctx['organization_id'],
                ':cid' => $case['client_id'],
                ':case_id' => $caseId,
                ':uid' => $ctx['user_id'],
                ':cs' => $contactStatus,
                ':fc' => $feedbackCode,
                ':rem' => $detailedFeedback,
                ':avail' => $availability,
                ':std_fb' => $standardFeedback,
                ':nc_res' => $nonContactableReason,
                ':det_fb' => $detailedFeedback,
                ':r1_avail' => $ref1Availability,
                ':r1_std' => $ref1StandardFeedback,
                ':r1_nc' => $ref1NcReason,
                ':r1_det' => $ref1DetailedFeedback,
                ':r2_avail' => $ref2Availability,
                ':r2_std' => $ref2StandardFeedback,
                ':r2_nc' => $ref2NcReason,
                ':r2_det' => $ref2DetailedFeedback,
                ':ftype' => $explicitTypeSent ? $feedbackType : null,
                ':auto_rr' => $autoReleaseRequestId,
                ':csid' => $callSessionId,
                ':cdur' => $callDurationSec,
                ':fgap' => $feedbackGapSec,
                ':dslot' => $dialedSlot,
                ':fup' => $followUp !== '' ? $followUp : null,
            ]);
            $fid = (int)$pdo->lastInsertId();

            if ($openCs) {
                $pdo->prepare(
                    "UPDATE case_call_sessions SET ended_at = UTC_TIMESTAMP(6), duration_seconds = :dur, feedback_id = :fid, status = 'COMPLETED' WHERE id = :id"
                )->execute([':dur' => $callDurationSec, ':fid' => $fid, ':id' => $callSessionId]);
            }

            // Conditionally update ONLY the slot(s) submitted so REF1/REF2 never overwrite MAIN or each other
            $setClauses = [
                'ref1_name = :r1n',
                'ref1_mobile = :r1m',
                'ref2_name = :r2n',
                'ref2_mobile = :r2m',
                'first_call_owner_id = COALESCE(first_call_owner_id, :fc_uid)',
                'first_called_at = COALESCE(first_called_at, UTC_TIMESTAMP(6))',
                'last_feedback_at = UTC_TIMESTAMP(6)',
                'updated_at = UTC_TIMESTAMP(6)',
            ];
            $updParams = [
                ':r1n' => $refCols['ref1_name'],
                ':r1m' => $refCols['ref1_mobile'],
                ':r2n' => $refCols['ref2_name'],
                ':r2m' => $refCols['ref2_mobile'],
                ':fc_uid' => $ctx['user_id'],
                ':id' => $caseId,
            ];
            if ($refChanged) {
                $setClauses[] = 'row_version = row_version + 1';
            }
            if ($hasMainUpdate) {
                $ncText = $nonContactableReason ? " ({$nonContactableReason})" : '';
                $summary = mb_substr("{$standardFeedback}{$ncText}: {$detailedFeedback}", 0, 255);
                $setClauses[] = 'last_feedback_text = :summary';
                $setClauses[] = 'last_availability = :avail';
                $setClauses[] = 'last_standard_feedback = :std_fb';
                $setClauses[] = 'last_non_contactable_reason = :nc_res';
                $setClauses[] = 'last_feedback_type = :ftype';
                $updParams[':summary'] = $summary;
                $updParams[':avail'] = $availability;
                $updParams[':std_fb'] = $standardFeedback;
                $updParams[':nc_res'] = $nonContactableReason;
                $updParams[':ftype'] = $feedbackType;
            } elseif ($explicitTypeSent) {
                $setClauses[] = 'last_feedback_type = :ftype';
                $updParams[':ftype'] = $feedbackType;
            }
            if ($hasRef1Update) {
                $setClauses[] = 'last_ref1_availability = :r1_avail';
                $setClauses[] = 'last_ref1_standard_feedback = :r1_std';
                $setClauses[] = 'last_ref1_non_contactable_reason = :r1_nc';
                $setClauses[] = 'last_ref1_feedback = :r1_det';
                $updParams[':r1_avail'] = $ref1Availability;
                $updParams[':r1_std'] = $ref1StandardFeedback;
                $updParams[':r1_nc'] = $ref1NcReason;
                $updParams[':r1_det'] = $ref1DetailedFeedback !== null ? mb_substr($ref1DetailedFeedback, 0, 255) : null;
            }
            if ($hasRef2Update) {
                $setClauses[] = 'last_ref2_availability = :r2_avail';
                $setClauses[] = 'last_ref2_standard_feedback = :r2_std';
                $setClauses[] = 'last_ref2_non_contactable_reason = :r2_nc';
                $setClauses[] = 'last_ref2_feedback = :r2_det';
                $updParams[':r2_avail'] = $ref2Availability;
                $updParams[':r2_std'] = $ref2StandardFeedback;
                $updParams[':r2_nc'] = $ref2NcReason;
                $updParams[':r2_det'] = $ref2DetailedFeedback !== null ? mb_substr($ref2DetailedFeedback, 0, 255) : null;
            }

            $pdo->prepare('UPDATE cases SET ' . implode(', ', $setClauses) . ' WHERE id = :id')->execute($updParams);

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$case['client_id'],
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'CASE_FEEDBACK_ADDED',
                'case',
                $caseId,
                null,
                [
                    'feedback_id' => $fid,
                    'dialed_slot' => $dialedSlot,
                    'availability' => $availability,
                    'standard_feedback' => $standardFeedback,
                    'non_contactable_reason' => $nonContactableReason,
                    'feedback_type' => $explicitTypeSent ? $feedbackType : null,
                    'auto_release_request_id' => $autoReleaseRequestId,
                ]
            );

            $pdo->commit();
            Http::success([
                'id' => $fid,
                'case_id' => $caseId,
                'dialed_slot' => $dialedSlot,
                'call_session_id' => $callSessionId,
                'call_duration_seconds' => $callDurationSec,
                'feedback_gap_seconds' => $feedbackGapSec,
                'contact_status' => $contactStatus,
                'availability' => $availability,
                'standard_feedback' => $standardFeedback,
                'non_contactable_reason' => $nonContactableReason,
                'detailed_feedback' => $detailedFeedback,
                'ref1_availability' => $ref1Availability,
                'ref1_standard_feedback' => $ref1StandardFeedback,
                'ref1_non_contactable_reason' => $ref1NcReason,
                'ref1_detailed_feedback' => $ref1DetailedFeedback,
                'ref2_availability' => $ref2Availability,
                'ref2_standard_feedback' => $ref2StandardFeedback,
                'ref2_non_contactable_reason' => $ref2NcReason,
                'ref2_detailed_feedback' => $ref2DetailedFeedback,
                'feedback_type' => $explicitTypeSent ? $feedbackType : null,
                'auto_release_request_id' => $autoReleaseRequestId,
                'auto_release_status' => $autoReleaseStatus,
                'auto_release_note' => $autoReleaseNote,
                'remarks' => $detailedFeedback,
            ], null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function addNote(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();

        $noteText = trim((string)($body['note_text'] ?? ''));
        $requestedVis = strtoupper(trim((string)($body['visibility'] ?? 'ALL_AUTHORIZED')));
        $visibility = ($ctx['role_code'] === 'MANAGEMENT' && $requestedVis === 'MANAGEMENT_ONLY')
            ? 'MANAGEMENT_ONLY'
            : 'ALL_AUTHORIZED';

        if ($noteText === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Note text is required.', ['note_text' => 'Note text is required.']);
        }

        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $cStmt->execute([':id' => $caseId, ':org_id' => $ctx['organization_id']]);
            $case = $cStmt->fetch();
            if (!$case) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'Case not found.');
            }
            AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);
            if ($ctx['role_code'] !== 'MANAGEMENT' && (int)$case['current_owner_id'] !== (int)$ctx['user_id']) {
                $pdo->rollBack();
                Http::error(403, 'FORBIDDEN_CASE_ACCESS', 'You can only add notes to your assigned cases.');
            }

            $ins = $pdo->prepare(
                'INSERT INTO case_notes (organization_id, client_id, case_id, user_id, visibility, note_text)
                 VALUES (:org_id, :cid, :case_id, :uid, :vis, :nt)'
            );
            $ins->execute([
                ':org_id' => $ctx['organization_id'],
                ':cid' => $case['client_id'],
                ':case_id' => $caseId,
                ':uid' => $ctx['user_id'],
                ':vis' => $visibility,
                ':nt' => $noteText,
            ]);
            $nid = (int)$pdo->lastInsertId();

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$case['client_id'],
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'CASE_NOTE_ADDED',
                'case',
                $caseId,
                null,
                ['note_id' => $nid, 'visibility' => $visibility, 'note_text' => $noteText]
            );

            $pdo->commit();
            Http::success([
                'id' => $nid,
                'visibility' => $visibility,
                'note_text' => $noteText,
            ], null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function toggleLock(PDO $pdo, int $caseId, bool $lock): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);

        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $cStmt->execute([':id' => $caseId, ':org_id' => $ctx['organization_id']]);
            $case = $cStmt->fetch();
            if (!$case) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'Case not found.');
            }
            AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);

            $newVal = $lock ? 1 : 0;
            $pdo->prepare('UPDATE cases SET is_locked = :lk, row_version = row_version + 1 WHERE id = :id')
                ->execute([':lk' => $newVal, ':id' => $caseId]);

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$case['client_id'],
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                $lock ? 'CASE_LOCKED' : 'CASE_UNLOCKED',
                'case',
                $caseId,
                ['is_locked' => (bool)$case['is_locked']],
                ['is_locked' => $lock]
            );

            $pdo->commit();
            Http::success(['id' => $caseId, 'is_locked' => $lock]);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function exportCsv(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        [$whereSql, $params] = self::buildFilterSql($ctx);

        $stmt = $pdo->prepare(
            "SELECT
               c.agreement_id, cl.name AS client_name, c.customer_name, c.mobile_number,
               c.ref1_name, c.ref1_mobile, c.ref2_name, c.ref2_mobile,
               c.city, c.state, c.bucket, c.emi_amount, c.principal_outstanding, c.bcc_pending, c.penal_pending,
               c.approximate_foreclosure_amount, COALESCE(u.full_name, 'Unassigned') AS owner_name,
               (SELECT COUNT(*) FROM case_ownership_history coh2 WHERE coh2.case_id = c.id) AS owner_count,
               (SELECT MIN(coh3.assigned_at) FROM case_ownership_history coh3 WHERE coh3.case_id = c.id) AS first_assigned_at,
               (SELECT coh.assigned_at FROM case_ownership_history coh WHERE coh.case_id = c.id AND coh.released_at IS NULL LIMIT 1) AS held_since,
               (SELECT GROUP_CONCAT(uo.full_name ORDER BY coh4.assigned_at ASC, coh4.id ASC SEPARATOR ' -> ')
                FROM case_ownership_history coh4 INNER JOIN users uo ON uo.id = coh4.owner_id WHERE coh4.case_id = c.id) AS prior_owners_chain,
               c.case_status, c.settlement_status,
               c.last_availability, c.last_standard_feedback, c.last_non_contactable_reason, c.last_feedback_type,
               c.last_ref1_availability, c.last_ref1_standard_feedback, c.last_ref1_non_contactable_reason, c.last_ref1_feedback,
               c.last_ref2_availability, c.last_ref2_standard_feedback, c.last_ref2_non_contactable_reason, c.last_ref2_feedback,
               c.last_feedback_text
             FROM cases c
             INNER JOIN clients cl ON cl.id = c.client_id
             LEFT JOIN client_settings cs ON cs.client_id = c.client_id
             LEFT JOIN users u ON u.id = c.current_owner_id
             WHERE $whereSql
             ORDER BY c.principal_outstanding DESC, c.agreement_id ASC"
        );
        $stmt->execute($params);
        $rows = $stmt->fetchAll();

        $filename = 'mahavtaar_cases_' . gmdate('Ymd_His') . '.csv';
        $pdo->prepare(
            'INSERT INTO export_logs (organization_id, user_id, export_type, filters_json, row_count, file_name, request_id)
             VALUES (:org_id, :uid, "CASES_REGISTER_CSV", :fjson, :cnt, :fname, :rid)'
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
            null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'CASES_EXPORTED',
            'export_log',
            $filename,
            null,
            ['row_count' => count($rows)]
        );

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . $filename . '"');
        $out = fopen('php://output', 'wb');
        fwrite($out, "\xEF\xBB\xBF");
        fputcsv($out, [
            'Agreement ID', 'Client', 'Customer Name', 'Mobile Number',
            'REF 1 Name', 'REF 1 Mobile', 'REF 2 Name', 'REF 2 Mobile',
            'City', 'State', 'Bucket', 'EMI Amount', 'Principal Outstanding', 'BCC Pending', 'Penal Pending', 'Approx Foreclosure', 'Owner',
            'Owners Count', 'First Assigned', 'Held Since', 'Prior Owners Chain',
            'Case Status', 'Settlement Status',
            'Availability', 'Standard Feedback', 'Non Contactable Reason', 'Type',
            'REF 1 Availability', 'REF 1 Feedback', 'REF 1 NC Reason', 'REF 1 Detailed',
            'REF 2 Availability', 'REF 2 Feedback', 'REF 2 NC Reason', 'REF 2 Detailed',
            'Latest Feedback',
        ]);
        foreach ($rows as $r) {
            $r['state'] = EmiAnalyticsService::inferStateFromCity($r['city'] ?? null, $r['state'] ?? null) ?? '';
            $r['mobile_number'] = WorkActivityController::maskPhone($r['mobile_number'] ?? null) ?? '';
            $r['ref1_mobile'] = WorkActivityController::maskPhone($r['ref1_mobile'] ?? null) ?? '';
            $r['ref2_mobile'] = WorkActivityController::maskPhone($r['ref2_mobile'] ?? null) ?? '';
            fputcsv($out, array_values($r));
        }
        fclose($out);
        exit;
    }

    private static function resolveBulkCandidateCases(PDO $pdo, array $ctx, array $body, bool $forUpdate = false): array
    {
        $rawIds = is_array($body['case_ids'] ?? null) ? $body['case_ids'] : [];
        $parsedIds = array_values(array_filter(array_map('intval', $rawIds), fn($v) => $v > 0));
        $lockClause = $forUpdate ? ' FOR UPDATE' : '';

        if ($parsedIds !== []) {
            $inSql = implode(',', $parsedIds);
            $stmt = $pdo->prepare(
                "SELECT c.* FROM cases c
                 WHERE c.organization_id = :org_id AND c.id IN ({$inSql}){$lockClause}"
            );
            $stmt->execute([':org_id' => $ctx['organization_id']]);
            return $stmt->fetchAll();
        }

        $filters = is_array($body['filters'] ?? null) ? $body['filters'] : [];
        [$whereSql, $params] = self::buildFilterSql($ctx, $filters);
        $stmt = $pdo->prepare(
            "SELECT c.*
             FROM cases c
             LEFT JOIN client_settings cs ON cs.client_id = c.client_id
             LEFT JOIN users u ON u.id = c.current_owner_id
             WHERE {$whereSql}{$lockClause}"
        );
        $stmt->execute($params);
        return $stmt->fetchAll();
    }

    public static function insertNotificationSafe(PDO $pdo, int $orgId, int $userId, string $category, string $title, string $body, string $route): void
    {
        try {
            $pdo->prepare(
                'INSERT INTO notifications (organization_id, user_id, category, title, body, link_route, is_read)
                 VALUES (:org_id, :uid, :cat, :title, :body, :route, 0)'
            )->execute([
                ':org_id' => $orgId,
                ':uid' => $userId,
                ':cat' => $category,
                ':title' => mb_substr($title, 0, 180),
                ':body' => mb_substr($body, 0, 500),
                ':route' => $route,
            ]);
        } catch (\Throwable) {
            // Non-blocking notification insert
        }
    }

    public static function notifyManagementUsersSafe(PDO $pdo, int $orgId, string $category, string $title, string $body, string $route, ?int $excludeUid = null): void
    {
        try {
            $sql = "SELECT u.id
                    FROM users u
                    INNER JOIN roles r ON r.id = u.role_id
                    WHERE u.organization_id = :org_id AND r.code = 'MANAGEMENT' AND u.status = 'ACTIVE'";
            $params = [':org_id' => $orgId];
            if ($excludeUid !== null && $excludeUid > 0) {
                $sql .= ' AND u.id <> :ex_uid';
                $params[':ex_uid'] = $excludeUid;
            }
            $stmt = $pdo->prepare($sql);
            $stmt->execute($params);
            foreach ($stmt->fetchAll() as $row) {
                self::insertNotificationSafe($pdo, $orgId, (int)$row['id'], $category, $title, $body, $route);
            }
        } catch (\Throwable) {
            // Non-blocking notification broadcast
        }
    }

    public static function bulkRelease(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $dryRun = !empty($body['dry_run']);
        $reason = trim((string)($body['reason'] ?? ''));
        if (!$dryRun && $reason === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Audit reason is required to bulk release cases.', [
                'reason' => 'Provide a clear reason for releasing these accounts.',
            ]);
        }

        $orgId = (int)$ctx['organization_id'];
        $pdo->beginTransaction();
        try {
            $candidates = self::resolveBulkCandidateCases($pdo, $ctx, $body, !$dryRun);

            $inTransferMap = [];
            if ($candidates !== []) {
                $candIdsSql = implode(',', array_map(fn($c) => (int)$c['id'], $candidates));
                $trStmt = $pdo->query(
                    "SELECT DISTINCT tri.case_id
                     FROM transfer_request_items tri
                     INNER JOIN transfer_requests tr ON tr.id = tri.transfer_request_id
                     WHERE tri.case_id IN ({$candIdsSql})
                       AND tr.status IN ('PENDING_RECIPIENT','PENDING_MANAGEMENT')"
                );
                foreach ($trStmt->fetchAll() as $trRow) {
                    $inTransferMap[(int)$trRow['case_id']] = true;
                }
            }

            $eligible = [];
            $skippedReasons = [];
            $bumpSkip = static function (string $key) use (&$skippedReasons): void {
                $skippedReasons[$key] = ($skippedReasons[$key] ?? 0) + 1;
            };

            foreach ($candidates as $c) {
                $cid = (int)$c['id'];
                if (empty($c['current_owner_id'])) {
                    $bumpSkip('NOT_ASSIGNED');
                    continue;
                }
                if (!empty($c['is_locked'])) {
                    $bumpSkip('LOCKED');
                    continue;
                }
                if ($c['settlement_status'] === 'CONFIRMED_SETTLED' || $c['case_status'] === 'ALREADY_PAID') {
                    $bumpSkip('SETTLED_OR_PAID');
                    continue;
                }
                if (!in_array($c['case_status'], ['ACTIVE', 'RELEASE_REQUESTED'], true)) {
                    $bumpSkip('STATUS_' . $c['case_status']);
                    continue;
                }
                if (!empty($inTransferMap[$cid])) {
                    $bumpSkip('PENDING_TRANSFER');
                    continue;
                }
                $eligible[] = $c;
            }

            $eligiblePosPaise = 0;
            $eligibleIds = [];
            $affectedOwners = [];
            foreach ($eligible as $c) {
                $eligiblePosPaise += \Mahavtaar\Services\AllocationEngine::toPaise((string)$c['principal_outstanding']);
                $eligibleIds[] = (int)$c['id'];
                $oid = (int)$c['current_owner_id'];
                $affectedOwners[$oid] = ($affectedOwners[$oid] ?? 0) + 1;
            }
            $eligiblePos = \Mahavtaar\Services\AllocationEngine::paiseToDecimal($eligiblePosPaise);
            $skippedCount = count($candidates) - count($eligible);

            if ($dryRun) {
                $pdo->commit();
                Http::success([
                    'dry_run' => true,
                    'eligible_count' => count($eligible),
                    'eligible_pos' => $eligiblePos,
                    'eligible_case_ids' => $eligibleIds,
                    'skipped_count' => $skippedCount,
                    'skipped_reasons' => $skippedReasons,
                    'affected_owners_count' => count($affectedOwners),
                ]);
            }

            if ($eligible === []) {
                $pdo->rollBack();
                Http::error(422, 'NO_ELIGIBLE_CASES', 'No eligible active assigned cases found to release.');
            }

            $closeOh = $pdo->prepare('UPDATE case_ownership_history SET released_at = UTC_TIMESTAMP(6) WHERE case_id = :cid AND released_at IS NULL');
            $findOpenRr = $pdo->prepare(
                "SELECT id FROM release_requests
                 WHERE organization_id = :org_id AND case_id = :cid AND status IN ('PENDING','NEEDS_CLARIFICATION')"
            );
            $approveRr = $pdo->prepare(
                "UPDATE release_requests
                 SET status = 'APPROVED', decision_by = :uid, decision_reason = :reason, decided_at = UTC_TIMESTAMP(6)
                 WHERE id = :id"
            );
            $addRrEvent = $pdo->prepare(
                "INSERT INTO release_request_events (release_request_id, organization_id, actor_id, event_type, message)
                 VALUES (:rid, :org_id, :actor, 'APPROVED', :msg)"
            );
            $updCase = $pdo->prepare(
                "UPDATE cases SET current_owner_id = NULL, case_status = 'READY_TO_ASSIGN', row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :id"
            );
            $insCsh = $pdo->prepare(
                "INSERT INTO case_status_history (organization_id, client_id, case_id, from_status, to_status, trigger_event, changed_by, request_id)
                 VALUES (:org_id, :cid, :case_id, :from_st, 'READY_TO_ASSIGN', 'BULK_FEEDBACK_RELEASE', :uid, :req_id)"
            );

            $closedReleaseReqs = 0;
            $reqId = Http::requestId();
            foreach ($eligible as $c) {
                $cid = (int)$c['id'];
                $closeOh->execute([':cid' => $cid]);

                $findOpenRr->execute([':org_id' => $orgId, ':cid' => $cid]);
                foreach ($findOpenRr->fetchAll() as $rr) {
                    $rrId = (int)$rr['id'];
                    $approveRr->execute([':uid' => $ctx['user_id'], ':reason' => $reason, ':id' => $rrId]);
                    $addRrEvent->execute([
                        ':rid' => $rrId,
                        ':org_id' => $orgId,
                        ':actor' => $ctx['user_id'],
                        ':msg' => 'Bulk released to Ready Pool: ' . $reason,
                    ]);
                    $closedReleaseReqs++;
                }

                $updCase->execute([':id' => $cid]);
                $insCsh->execute([
                    ':org_id' => $orgId,
                    ':cid' => (int)$c['client_id'],
                    ':case_id' => $cid,
                    ':from_st' => (string)$c['case_status'],
                    ':uid' => $ctx['user_id'],
                    ':req_id' => $reqId,
                ]);
            }

            foreach ($affectedOwners as $ownerId => $cnt) {
                self::insertNotificationSafe(
                    $pdo,
                    $orgId,
                    (int)$ownerId,
                    'BULK_RELEASE',
                    "{$cnt} case(s) moved to Ready Pool",
                    "Management released {$cnt} case(s) from your queue: {$reason}",
                    '/my-cases'
                );
            }

            self::notifyManagementUsersSafe(
                $pdo,
                $orgId,
                'READY_POOL_ENTRY',
                count($eligible) . ' case(s) moved to Ready-to-Assign',
                "{$ctx['full_name']} released " . count($eligible) . " case(s) (POS ₹{$eligiblePos}) into Ready Pool: {$reason}",
                '/releases?tab=ready'
            );

            AuditService::log(
                $pdo,
                $orgId,
                null,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'BULK_FEEDBACK_RELEASE',
                'case_bulk_action',
                count($eligible) . '_cases',
                ['candidate_count' => count($candidates), 'affected_owners_count' => count($affectedOwners)],
                [
                    'released_count' => count($eligible),
                    'released_pos' => $eligiblePos,
                    'closed_release_requests_count' => $closedReleaseReqs,
                    'reason' => $reason,
                ]
            );

            $pdo->commit();
            Http::success([
                'dry_run' => false,
                'eligible_count' => count($eligible),
                'eligible_pos' => $eligiblePos,
                'eligible_case_ids' => $eligibleIds,
                'skipped_count' => $skippedCount,
                'skipped_reasons' => $skippedReasons,
                'affected_owners_count' => count($affectedOwners),
                'released_count' => count($eligible),
                'closed_release_requests_count' => $closedReleaseReqs,
            ]);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function bulkQuickAssign(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $dryRun = !empty($body['dry_run']);
        $targetExecId = (int)($body['target_executive_id'] ?? 0);
        $overrideCapacity = !empty($body['override_capacity']);
        $reason = trim((string)($body['reason'] ?? ''));

        $orgId = (int)$ctx['organization_id'];
        $eStmt = $pdo->prepare(
            "SELECT u.id, u.full_name, u.employee_code, r.code AS role_code,
                    COALESCE(ecs.max_active_cases, 250) AS max_active_cases,
                    COALESCE(ecs.max_active_pos, '10000000.00') AS max_active_pos
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             LEFT JOIN executive_capacity_settings ecs ON ecs.user_id = u.id AND ecs.organization_id = u.organization_id
             WHERE u.id = :eid AND u.organization_id = :org_id AND r.code IN ('EMPLOYEE', 'MANAGEMENT') AND u.status = 'ACTIVE'
             LIMIT 1"
        );
        $eStmt->execute([':eid' => $targetExecId, ':org_id' => $orgId]);
        $targetExec = $eStmt->fetch();
        if (!$targetExec) {
            Http::error(422, 'INVALID_EXECUTIVE', 'Select a valid active employee or management owner to assign cases.', [
                'target_executive_id' => 'Select an active owner.',
            ]);
        }

        if (!$dryRun && $reason === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Audit reason is required to quick-assign cases.', [
                'reason' => 'Provide a clear reason for quick-assigning these accounts.',
            ]);
        }

        $caStmt = $pdo->prepare('SELECT client_id FROM user_client_permissions WHERE organization_id = :org_id AND user_id = :uid AND can_view = 1');
        $caStmt->execute([':org_id' => $orgId, ':uid' => $targetExecId]);
        $execClientSet = array_flip(array_map('intval', array_column($caStmt->fetchAll(), 'client_id')));

        $pdo->beginTransaction();
        try {
            $candidates = self::resolveBulkCandidateCases($pdo, $ctx, $body, !$dryRun);

            $inTransferMap = [];
            if ($candidates !== []) {
                $candIdsSql = implode(',', array_map(fn($c) => (int)$c['id'], $candidates));
                $trStmt = $pdo->query(
                    "SELECT DISTINCT tri.case_id
                     FROM transfer_request_items tri
                     INNER JOIN transfer_requests tr ON tr.id = tri.transfer_request_id
                     WHERE tri.case_id IN ({$candIdsSql})
                       AND tr.status IN ('PENDING_RECIPIENT','PENDING_MANAGEMENT')"
                );
                foreach ($trStmt->fetchAll() as $trRow) {
                    $inTransferMap[(int)$trRow['case_id']] = true;
                }
            }

            $eligible = [];
            $skippedReasons = [];
            $skippedPaidCount = 0;
            $skippedPaidPosPaise = 0;
            $bumpSkip = static function (string $key) use (&$skippedReasons): void {
                $skippedReasons[$key] = ($skippedReasons[$key] ?? 0) + 1;
            };

            foreach ($candidates as $c) {
                $cid = (int)$c['id'];
                if ($c['settlement_status'] === 'CONFIRMED_SETTLED' || $c['case_status'] === 'ALREADY_PAID') {
                    $bumpSkip('SETTLED_OR_PAID');
                    $skippedPaidCount++;
                    $skippedPaidPosPaise += AllocationEngine::toPaise((string)$c['principal_outstanding']);
                    continue;
                }
                if ($c['current_owner_id'] !== null) {
                    $bumpSkip('ALREADY_ASSIGNED');
                    continue;
                }
                if (!empty($c['is_locked'])) {
                    $bumpSkip('LOCKED');
                    continue;
                }
                if (!in_array($c['case_status'], ['UNASSIGNED', 'READY_TO_ASSIGN'], true)) {
                    $bumpSkip('STATUS_' . $c['case_status']);
                    continue;
                }
                if (!isset($execClientSet[(int)$c['client_id']])) {
                    $bumpSkip('UNAUTHORIZED_CLIENT');
                    continue;
                }
                if (!empty($inTransferMap[$cid])) {
                    $bumpSkip('PENDING_TRANSFER');
                    continue;
                }
                $eligible[] = $c;
            }

            $loadStmt = $pdo->prepare(
                "SELECT COUNT(*) AS cnt, COALESCE(SUM(principal_outstanding), 0.00) AS pos
                 FROM cases
                 WHERE organization_id = :org_id AND current_owner_id = :eid AND case_status IN ('ACTIVE','RELEASE_REQUESTED')"
            );
            $loadStmt->execute([':org_id' => $orgId, ':eid' => $targetExecId]);
            $loadRow = $loadStmt->fetch();
            $currentActiveCases = (int)($loadRow['cnt'] ?? 0);
            $currentActivePos = (string)($loadRow['pos'] ?? '0.00');

            $eligiblePosPaise = 0;
            $eligibleIds = [];
            $versionsMap = [];
            foreach ($eligible as $c) {
                $eligiblePosPaise += AllocationEngine::toPaise((string)$c['principal_outstanding']);
                $eligibleIds[] = (int)$c['id'];
                $versionsMap[(string)$c['id']] = (int)$c['row_version'];
            }
            $eligiblePos = AllocationEngine::paiseToDecimal($eligiblePosPaise);
            $projectedCases = $currentActiveCases + count($eligible);
            $projectedPosPaise = AllocationEngine::toPaise($currentActivePos) + $eligiblePosPaise;
            $projectedPos = AllocationEngine::paiseToDecimal($projectedPosPaise);
            $maxCases = (int)$targetExec['max_active_cases'];
            $maxPosStr = (string)$targetExec['max_active_pos'];
            $exceedsCapacity = ($projectedCases > $maxCases) || ($projectedPosPaise > AllocationEngine::toPaise($maxPosStr));

            $basePayload = [
                'dry_run' => $dryRun,
                'target_executive' => [
                    'id' => $targetExecId,
                    'full_name' => (string)$targetExec['full_name'],
                    'employee_code' => (string)$targetExec['employee_code'],
                    'role' => (string)$targetExec['role_code'],
                    'current_active_cases' => $currentActiveCases,
                    'current_active_pos' => $currentActivePos,
                    'max_active_cases' => $maxCases,
                    'max_active_pos' => $maxPosStr,
                ],
                'eligible_count' => count($eligible),
                'eligible_pos' => $eligiblePos,
                'eligible_case_ids' => $eligibleIds,
                'skipped_count' => count($candidates) - count($eligible),
                'skipped_reasons' => $skippedReasons,
                'skipped_paid_count' => $skippedPaidCount,
                'skipped_paid_pos' => AllocationEngine::paiseToDecimal($skippedPaidPosPaise),
                'projected_active_cases' => $projectedCases,
                'projected_active_pos' => $projectedPos,
                'exceeds_capacity' => $exceedsCapacity,
            ];

            if ($dryRun) {
                $pdo->commit();
                Http::success($basePayload);
            }

            if ($eligible === []) {
                $pdo->rollBack();
                Http::error(422, 'NO_ELIGIBLE_CASES', 'No eligible unassigned or ready-pool cases found.');
            }
            if ($exceedsCapacity && !$overrideCapacity) {
                $pdo->rollBack();
                Http::error(
                    422,
                    'CAPACITY_EXCEEDED',
                    "{$targetExec['full_name']} would exceed capacity ({$projectedCases}/{$maxCases} cases). Confirm capacity override to proceed."
                );
            }

            $batchStmt = $pdo->prepare(
                'INSERT INTO allocation_batches
                 (organization_id, client_id, strategy_id, source_mode, method_code, status, config_json, filters_json,
                  case_versions_json, total_selected_cases, total_selected_pos, allocated_cases_count,
                  allocated_pos, unallocated_cases_count, override_capacity_violations, allow_reassign_existing,
                  imbalance_spread_pos, imbalance_cv_pct, created_by, committed_by, previewed_at, committed_at)
                 VALUES (:org_id, NULL, NULL, "MANUAL", "BULK_DIRECT", "COMMITTED", :cfg, :flt, :vers,
                         :tc, :tpos, :ac, :apos, 0, :ocap, 0, 0.00, 0, :uid, :uid2, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))'
            );
            $batchStmt->execute([
                ':org_id' => $orgId,
                ':cfg' => json_encode(['target_executive_id' => $targetExecId, 'reason' => $reason], JSON_UNESCAPED_UNICODE),
                ':flt' => !empty($body['filters']) ? json_encode($body['filters'], JSON_UNESCAPED_UNICODE) : null,
                ':vers' => json_encode($versionsMap),
                ':tc' => count($eligible),
                ':tpos' => $eligiblePos,
                ':ac' => count($eligible),
                ':apos' => $eligiblePos,
                ':ocap' => $overrideCapacity ? 1 : 0,
                ':uid' => $ctx['user_id'],
                ':uid2' => $ctx['user_id'],
            ]);
            $batchId = (int)$pdo->lastInsertId();

            $aeIns = $pdo->prepare(
                'INSERT INTO allocation_executives
                 (batch_id, user_id, current_cases_count, current_pos, proposed_cases_delta, proposed_pos_delta, capacity_max_cases, capacity_max_pos, capacity_violated)
                 VALUES (:bid, :uid, :cc, :cpos, :dc, :dpos, :mc, :mpos, :viol)'
            );
            $aeIns->execute([
                ':bid' => $batchId,
                ':uid' => $targetExecId,
                ':cc' => $currentActiveCases,
                ':cpos' => $currentActivePos,
                ':dc' => count($eligible),
                ':dpos' => $eligiblePos,
                ':mc' => $maxCases,
                ':mpos' => $maxPosStr,
                ':viol' => $exceedsCapacity ? 1 : 0,
            ]);

            $aprIns = $pdo->prepare(
                'INSERT INTO allocation_preview_results
                 (batch_id, sequence_order, case_id, agreement_id, executive_id, previous_owner_id, group_label, bucket, city, principal_outstanding, case_row_version)
                 VALUES (:bid, :seq, :cid, :aid, :eid, :prev, :grp, :bkt, :city, :pos, :ver)'
            );

            $openOh = $pdo->prepare(
                'INSERT INTO case_ownership_history
                 (organization_id, client_id, case_id, owner_id, assigned_at, released_at, assignment_type, assigned_by, assignment_batch_id)
                 VALUES (:org_id, :cid, :case_id, :oid, UTC_TIMESTAMP(6), NULL, "MANUAL_ASSIGN", :aby, :bid)'
            );
            $updCase = $pdo->prepare(
                'UPDATE cases SET current_owner_id = :oid, case_status = "ACTIVE", row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :id'
            );
            $insCsh = $pdo->prepare(
                "INSERT INTO case_status_history (organization_id, client_id, case_id, from_status, to_status, trigger_event, changed_by, request_id)
                 VALUES (:org_id, :cid, :case_id, :from_st, 'ACTIVE', 'BULK_QUICK_ASSIGN', :uid, :req_id)"
            );
            $reqId = Http::requestId();

            foreach ($eligible as $seq => $c) {
                $cid = (int)$c['id'];
                $aprIns->execute([
                    ':bid' => $batchId,
                    ':seq' => $seq + 1,
                    ':cid' => $cid,
                    ':aid' => (string)$c['agreement_id'],
                    ':eid' => $targetExecId,
                    ':prev' => $c['current_owner_id'] !== null ? (int)$c['current_owner_id'] : null,
                    ':grp' => (string)$c['bucket'],
                    ':bkt' => (string)$c['bucket'],
                    ':city' => (string)$c['city'],
                    ':pos' => (string)$c['principal_outstanding'],
                    ':ver' => (int)$c['row_version'],
                ]);
                $openOh->execute([
                    ':org_id' => $orgId,
                    ':cid' => (int)$c['client_id'],
                    ':case_id' => $cid,
                    ':oid' => $targetExecId,
                    ':aby' => $ctx['user_id'],
                    ':bid' => $batchId,
                ]);
                $updCase->execute([':oid' => $targetExecId, ':id' => $cid]);
                $insCsh->execute([
                    ':org_id' => $orgId,
                    ':cid' => (int)$c['client_id'],
                    ':case_id' => $cid,
                    ':from_st' => (string)$c['case_status'],
                    ':uid' => $ctx['user_id'],
                    ':req_id' => $reqId,
                ]);
            }

            self::insertNotificationSafe(
                $pdo,
                $orgId,
                $targetExecId,
                'ALLOCATION_COMMITTED',
                count($eligible) . ' case(s) assigned to you',
                'Management quick-assigned ' . count($eligible) . " case(s) (POS {$eligiblePos}): {$reason}",
                '/my-cases'
            );

            AuditService::log(
                $pdo,
                $orgId,
                null,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'BULK_QUICK_ASSIGN',
                'allocation_batch',
                $batchId,
                ['target_executive_id' => $targetExecId, 'current_active_cases' => $currentActiveCases],
                [
                    'assigned_count' => count($eligible),
                    'assigned_pos' => $eligiblePos,
                    'projected_active_cases' => $projectedCases,
                    'override_capacity' => $overrideCapacity,
                    'reason' => $reason,
                ]
            );

            $pdo->commit();
            Http::success(array_merge($basePayload, [
                'assigned_count' => count($eligible),
                'batch_id' => $batchId,
            ]));
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function holdAction(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $action = strtoupper(trim((string)($body['action'] ?? '')));
        $reason = trim((string)($body['reason'] ?? ''));

        if (!in_array($action, ['RESTRICT', 'RETURN_ACTIVE', 'RELEASE_TO_POOL'], true)) {
            Http::error(422, 'VALIDATION_ERROR', 'Action must be RESTRICT, RETURN_ACTIVE, or RELEASE_TO_POOL.');
        }
        if ($reason === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Audit reason is required.', [
                'reason' => 'Provide a clear reason for this disposition decision.',
            ]);
        }

        $orgId = (int)$ctx['organization_id'];
        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $cStmt->execute([':id' => $caseId, ':org_id' => $orgId]);
            $case = $cStmt->fetch();
            if (!$case) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'Case not found.');
            }
            AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);
            if ($case['case_status'] === 'ALREADY_PAID' || $case['settlement_status'] === 'CONFIRMED_SETTLED') {
                $pdo->rollBack();
                Http::error(409, 'CASE_SETTLED', 'Settled / Already Paid cases cannot be modified via Hold actions.');
            }

            $before = [
                'case_status' => (string)$case['case_status'],
                'is_locked' => (bool)$case['is_locked'],
                'current_owner_id' => $case['current_owner_id'] !== null ? (int)$case['current_owner_id'] : null,
            ];
            $newStatus = $before['case_status'];
            $newLocked = $before['is_locked'];
            $newOwnerId = $before['current_owner_id'];
            $reqId = Http::requestId();

            $insCsh = $pdo->prepare(
                "INSERT INTO case_status_history (organization_id, client_id, case_id, from_status, to_status, trigger_event, changed_by, request_id)
                 VALUES (:org_id, :cid, :case_id, :from_st, :to_st, :trig, :uid, :req_id)"
            );

            if ($action === 'RESTRICT') {
                $newStatus = 'RESTRICTED';
                $newLocked = true;
                $pdo->prepare(
                    "UPDATE cases SET case_status = 'RESTRICTED', is_locked = 1, row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :id"
                )->execute([':id' => $caseId]);

                $insCsh->execute([
                    ':org_id' => $orgId,
                    ':cid' => (int)$case['client_id'],
                    ':case_id' => $caseId,
                    ':from_st' => $before['case_status'],
                    ':to_st' => 'RESTRICTED',
                    ':trig' => 'HOLD_RESTRICTED',
                    ':uid' => $ctx['user_id'],
                    ':req_id' => $reqId,
                ]);
            } elseif ($action === 'RETURN_ACTIVE') {
                $ohCheck = $pdo->prepare('SELECT COUNT(*) FROM case_ownership_history WHERE case_id = :cid');
                $ohCheck->execute([':cid' => $caseId]);
                $hasOh = (int)$ohCheck->fetchColumn() > 0;

                $newStatus = $newOwnerId !== null ? 'ACTIVE' : ($hasOh ? 'READY_TO_ASSIGN' : 'UNASSIGNED');
                $newLocked = false;

                $openRrStmt = $pdo->prepare(
                    "SELECT id FROM release_requests WHERE organization_id = :org_id AND case_id = :cid AND status IN ('PENDING','NEEDS_CLARIFICATION')"
                );
                $openRrStmt->execute([':org_id' => $orgId, ':cid' => $caseId]);
                $openRrs = $openRrStmt->fetchAll();
                foreach ($openRrs as $rr) {
                    $rrId = (int)$rr['id'];
                    $pdo->prepare(
                        "UPDATE release_requests SET status = 'REJECTED', decision_by = :uid, decision_reason = :reason, decided_at = UTC_TIMESTAMP(6) WHERE id = :id"
                    )->execute([':uid' => $ctx['user_id'], ':reason' => $reason, ':id' => $rrId]);
                    $pdo->prepare(
                        "INSERT INTO release_request_events (release_request_id, organization_id, actor_id, event_type, message)
                         VALUES (:rid, :org_id, :actor, 'REJECTED', :msg)"
                    )->execute([':rid' => $rrId, ':org_id' => $orgId, ':actor' => $ctx['user_id'], ':msg' => "Returned to {$newStatus}: {$reason}"]);
                }

                $pdo->prepare(
                    'UPDATE cases SET case_status = :st, is_locked = 0, row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :id'
                )->execute([':st' => $newStatus, ':id' => $caseId]);

                $insCsh->execute([
                    ':org_id' => $orgId,
                    ':cid' => (int)$case['client_id'],
                    ':case_id' => $caseId,
                    ':from_st' => $before['case_status'],
                    ':to_st' => $newStatus,
                    ':trig' => 'HOLD_CLEARED',
                    ':uid' => $ctx['user_id'],
                    ':req_id' => $reqId,
                ]);
            } else {
                // RELEASE_TO_POOL
                $prevOwnerId = $newOwnerId;
                $newOwnerId = null;
                $newStatus = 'READY_TO_ASSIGN';
                $newLocked = false;

                $pdo->prepare('UPDATE case_ownership_history SET released_at = UTC_TIMESTAMP(6) WHERE case_id = :cid AND released_at IS NULL')
                    ->execute([':cid' => $caseId]);

                $openRrStmt = $pdo->prepare(
                    "SELECT id FROM release_requests WHERE organization_id = :org_id AND case_id = :cid AND status IN ('PENDING','NEEDS_CLARIFICATION')"
                );
                $openRrStmt->execute([':org_id' => $orgId, ':cid' => $caseId]);
                foreach ($openRrStmt->fetchAll() as $rr) {
                    $rrId = (int)$rr['id'];
                    $pdo->prepare(
                        "UPDATE release_requests SET status = 'APPROVED', decision_by = :uid, decision_reason = :reason, decided_at = UTC_TIMESTAMP(6) WHERE id = :id"
                    )->execute([':uid' => $ctx['user_id'], ':reason' => $reason, ':id' => $rrId]);
                    $pdo->prepare(
                        "INSERT INTO release_request_events (release_request_id, organization_id, actor_id, event_type, message)
                         VALUES (:rid, :org_id, :actor, 'APPROVED', :msg)"
                    )->execute([':rid' => $rrId, ':org_id' => $orgId, ':actor' => $ctx['user_id'], ':msg' => "Released from Hold Hub: {$reason}"]);
                }

                $pdo->prepare(
                    "UPDATE cases SET current_owner_id = NULL, case_status = 'READY_TO_ASSIGN', is_locked = 0, row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :id"
                )->execute([':id' => $caseId]);

                $insCsh->execute([
                    ':org_id' => $orgId,
                    ':cid' => (int)$case['client_id'],
                    ':case_id' => $caseId,
                    ':from_st' => $before['case_status'],
                    ':to_st' => 'READY_TO_ASSIGN',
                    ':trig' => 'HOLD_RELEASED_TO_POOL',
                    ':uid' => $ctx['user_id'],
                    ':req_id' => $reqId,
                ]);

                if ($prevOwnerId !== null && $prevOwnerId > 0) {
                    self::insertNotificationSafe(
                        $pdo,
                        $orgId,
                        $prevOwnerId,
                        'RELEASE_APPROVED',
                        "{$case['agreement_id']} moved to Ready Pool",
                        "Management moved {$case['agreement_id']} to Ready Pool: {$reason}",
                        '/my-cases'
                    );
                }
                self::notifyManagementUsersSafe(
                    $pdo,
                    $orgId,
                    'READY_POOL_ENTRY',
                    "{$case['agreement_id']} moved to Ready Pool",
                    "{$ctx['full_name']} released {$case['agreement_id']} (POS ₹{$case['principal_outstanding']}) to Ready Pool.",
                    '/releases?tab=ready'
                );
            }

            AuditService::log(
                $pdo,
                $orgId,
                (int)$case['client_id'],
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                "CASE_HOLD_ACTION_{$action}",
                'case',
                $caseId,
                $before,
                [
                    'case_status' => $newStatus,
                    'is_locked' => $newLocked,
                    'current_owner_id' => $newOwnerId,
                    'reason' => $reason,
                ]
            );

            $pdo->commit();
            Http::success([
                'id' => $caseId,
                'agreement_id' => (string)$case['agreement_id'],
                'case_status' => $newStatus,
                'is_locked' => $newLocked,
                'current_owner_id' => $newOwnerId,
            ]);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function bulkDirectReassign(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $dryRun = !empty($body['dry_run']);
        $targetUserId = (int)($body['target_executive_id'] ?? ($body['target_user_id'] ?? 0));
        $reason = trim((string)($body['reason'] ?? ''));
        $orgId = (int)$ctx['organization_id'];

        $uStmt = $pdo->prepare(
            "SELECT u.id, u.full_name, u.employee_code, r.code AS role_code
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             WHERE u.id = :uid AND u.organization_id = :org_id AND r.code IN ('EMPLOYEE', 'MANAGEMENT') AND u.status = 'ACTIVE'
             LIMIT 1"
        );
        $uStmt->execute([':uid' => $targetUserId, ':org_id' => $orgId]);
        $targetUser = $uStmt->fetch();
        if (!$targetUser) {
            Http::error(422, 'INVALID_EXECUTIVE', 'Select a valid active executive or management owner.', [
                'target_executive_id' => 'Select an active owner.',
            ]);
        }
        if (!$dryRun && $reason === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Audit reason is required to bulk-reassign cases.', [
                'reason' => 'Provide a clear reason for reassigning these accounts.',
            ]);
        }

        $caStmt = $pdo->prepare('SELECT client_id FROM user_client_permissions WHERE organization_id = :org_id AND user_id = :uid AND can_view = 1');
        $caStmt->execute([':org_id' => $orgId, ':uid' => $targetUserId]);
        $execClientSet = array_flip(array_map('intval', array_column($caStmt->fetchAll(), 'client_id')));

        $pdo->beginTransaction();
        try {
            $candidates = self::resolveBulkCandidateCases($pdo, $ctx, $body, !$dryRun);

            $inTransferMap = [];
            if ($candidates !== []) {
                $candIdsSql = implode(',', array_map(fn($c) => (int)$c['id'], $candidates));
                $trStmt = $pdo->query(
                    "SELECT DISTINCT tri.case_id
                     FROM transfer_request_items tri
                     INNER JOIN transfer_requests tr ON tr.id = tri.transfer_request_id
                     WHERE tri.case_id IN ({$candIdsSql})
                       AND tr.status IN ('PENDING_RECIPIENT','PENDING_MANAGEMENT')"
                );
                foreach ($trStmt->fetchAll() as $trRow) {
                    $inTransferMap[(int)$trRow['case_id']] = true;
                }
            }

            $eligible = [];
            $skippedReasons = [];
            $bumpSkip = static function (string $key) use (&$skippedReasons): void {
                $skippedReasons[$key] = ($skippedReasons[$key] ?? 0) + 1;
            };

            foreach ($candidates as $c) {
                $cid = (int)$c['id'];
                if (!empty($c['is_locked']) || $c['settlement_status'] === 'CONFIRMED_SETTLED' || $c['case_status'] === 'ALREADY_PAID') {
                    $bumpSkip('LOCKED_OR_PAID');
                    continue;
                }
                if ($c['case_status'] === 'RELEASE_REQUESTED') {
                    $bumpSkip('PENDING_RELEASE_REQUEST');
                    continue;
                }
                if ($c['current_owner_id'] !== null && (int)$c['current_owner_id'] === $targetUserId) {
                    $bumpSkip('ALREADY_WITH_TARGET_OWNER');
                    continue;
                }
                if (!isset($execClientSet[(int)$c['client_id']])) {
                    $bumpSkip('UNAUTHORIZED_CLIENT');
                    continue;
                }
                if (!empty($inTransferMap[$cid])) {
                    $bumpSkip('PENDING_TRANSFER');
                    continue;
                }
                $eligible[] = $c;
            }

            $eligiblePosPaise = 0;
            $eligibleIds = [];
            $priorOwnersMap = [];
            foreach ($eligible as $c) {
                $eligiblePosPaise += AllocationEngine::toPaise((string)$c['principal_outstanding']);
                $eligibleIds[] = (int)$c['id'];
                if ($c['current_owner_id'] !== null) {
                    $oid = (int)$c['current_owner_id'];
                    $priorOwnersMap[$oid] = ($priorOwnersMap[$oid] ?? 0) + 1;
                }
            }
            $eligiblePos = AllocationEngine::paiseToDecimal($eligiblePosPaise);

            $previewPayload = [
                'dry_run' => $dryRun,
                'target_executive' => [
                    'id' => $targetUserId,
                    'full_name' => (string)$targetUser['full_name'],
                    'employee_code' => (string)$targetUser['employee_code'],
                    'role' => (string)$targetUser['role_code'],
                ],
                'eligible_count' => count($eligible),
                'eligible_pos' => $eligiblePos,
                'eligible_case_ids' => $eligibleIds,
                'skipped_count' => count($candidates) - count($eligible),
                'skipped_reasons' => $skippedReasons,
                'affected_prior_owners_count' => count($priorOwnersMap),
            ];

            if ($dryRun) {
                $pdo->commit();
                Http::success($previewPayload);
            }
            if ($eligible === []) {
                $pdo->rollBack();
                Http::error(422, 'NO_ELIGIBLE_CASES', 'No eligible cases matched your City/Bucket/Feedback criteria for reassignment.');
            }

            $pdo->prepare(
                "INSERT INTO transfer_requests
                 (organization_id, requesting_user_id, receiving_user_id, request_kind, reason, status,
                  requires_management_approval, management_decision_by, management_decision_reason, management_decided_at, final_ownership_at)
                 VALUES (:org_id, :req_by, :recv_id, 'MANAGEMENT_DIRECT_REASSIGN', :reason, 'APPROVED', 0, :mgr_id, :mgr_reason, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))"
            )->execute([
                ':org_id' => $orgId,
                ':req_by' => $ctx['user_id'],
                ':recv_id' => $targetUserId,
                ':reason' => $reason,
                ':mgr_id' => $ctx['user_id'],
                ':mgr_reason' => $reason,
            ]);
            $trId = (int)$pdo->lastInsertId();

            $closeOh = $pdo->prepare('UPDATE case_ownership_history SET released_at = UTC_TIMESTAMP(6) WHERE case_id = :cid AND released_at IS NULL');
            $openOh = $pdo->prepare(
                "INSERT INTO case_ownership_history
                 (organization_id, client_id, case_id, owner_id, assigned_at, released_at, assignment_type, assigned_by, transfer_reference)
                 VALUES (:org_id, :cid, :case_id, :oid, UTC_TIMESTAMP(6), NULL, 'MANAGEMENT_REASSIGN', :aby, :tr_id)"
            );
            $insTri = $pdo->prepare(
                "INSERT INTO transfer_request_items
                 (transfer_request_id, organization_id, client_id, case_id, agreement_id, case_row_version, item_status)
                 VALUES (:tr_id, :org_id, :cid, :case_id, :aid, :ver, 'TRANSFERRED')"
            );
            $updCase = $pdo->prepare(
                "UPDATE cases SET current_owner_id = :oid, case_status = 'ACTIVE', row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :id"
            );
            $insCsh = $pdo->prepare(
                "INSERT INTO case_status_history (organization_id, client_id, case_id, from_status, to_status, trigger_event, changed_by, request_id)
                 VALUES (:org_id, :cid, :case_id, :from_st, 'ACTIVE', 'BULK_DIRECT_REASSIGN', :uid, :req_id)"
            );
            $reqId = Http::requestId();

            foreach ($eligible as $c) {
                $cid = (int)$c['id'];
                $prevOwner = $c['current_owner_id'] !== null ? (int)$c['current_owner_id'] : null;
                $prevStatus = (string)$c['case_status'];

                $closeOh->execute([':cid' => $cid]);
                $openOh->execute([
                    ':org_id' => $orgId,
                    ':cid' => (int)$c['client_id'],
                    ':case_id' => $cid,
                    ':oid' => $targetUserId,
                    ':aby' => $ctx['user_id'],
                    ':tr_id' => $trId,
                ]);
                $insTri->execute([
                    ':tr_id' => $trId,
                    ':org_id' => $orgId,
                    ':cid' => (int)$c['client_id'],
                    ':case_id' => $cid,
                    ':aid' => (string)$c['agreement_id'],
                    ':ver' => (int)$c['row_version'],
                ]);
                $updCase->execute([':oid' => $targetUserId, ':id' => $cid]);
                $insCsh->execute([
                    ':org_id' => $orgId,
                    ':cid' => (int)$c['client_id'],
                    ':case_id' => $cid,
                    ':from_st' => $prevStatus,
                    ':uid' => $ctx['user_id'],
                    ':req_id' => $reqId,
                ]);

                AuditService::log(
                    $pdo,
                    $orgId,
                    (int)$c['client_id'],
                    (int)$ctx['user_id'],
                    (string)$ctx['role_code'],
                    'BULK_DIRECT_REASSIGN_CASE',
                    'case',
                    $cid,
                    ['owner_id' => $prevOwner, 'case_status' => $prevStatus],
                    ['owner_id' => $targetUserId, 'case_status' => 'ACTIVE', 'reason' => $reason, 'transfer_request_id' => $trId]
                );
            }

            self::insertNotificationSafe(
                $pdo,
                $orgId,
                $targetUserId,
                'TRANSFER_DIRECT_REASSIGN',
                count($eligible) . ' Case(s) Bulk Assigned to You',
                "{$ctx['full_name']} reassigned " . count($eligible) . " case(s) (POS ₹{$eligiblePos}) to you: {$reason}",
                '/my-cases'
            );

            foreach ($priorOwnersMap as $prevId => $cnt) {
                self::insertNotificationSafe(
                    $pdo,
                    $orgId,
                    (int)$prevId,
                    'BULK_REASSIGNED_OUT',
                    "{$cnt} case(s) reassigned by Management",
                    "{$cnt} case(s) were moved to {$targetUser['full_name']}: {$reason}",
                    '/my-cases'
                );
            }

            $pdo->commit();
            Http::success(array_merge($previewPayload, [
                'reassigned_count' => count($eligible),
                'transfer_request_id' => $trId,
            ]));
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function bulkMarkAlreadyPaidZeroCredit(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $dryRun = !empty($body['dry_run']);
        $reason = trim((string)($body['reason'] ?? ''));
        if (!$dryRun && $reason === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Audit reason is mandatory to mark NO / Non Contactable cases as Paid (0 Credit).', [
                'reason' => 'Provide a clear audit reason.',
            ]);
        }

        $orgId = (int)$ctx['organization_id'];
        $pdo->beginTransaction();
        try {
            $candidates = self::resolveBulkCandidateCases($pdo, $ctx, $body, !$dryRun);

            $paidCaseIds = [];
            if ($candidates !== []) {
                $candIdsSql = implode(',', array_map(fn($c) => (int)$c['id'], $candidates));
                $ptStmt = $pdo->prepare(
                    "SELECT DISTINCT case_id FROM payment_transactions
                     WHERE organization_id = :org_id AND case_id IN ({$candIdsSql}) AND decision_status = 'PAID'"
                );
                $ptStmt->execute([':org_id' => $orgId]);
                foreach ($ptStmt->fetchAll() as $ptRow) {
                    $paidCaseIds[(int)$ptRow['case_id']] = true;
                }
            }

            $eligible = [];
            $skippedReasons = [];
            $bumpSkip = static function (string $key) use (&$skippedReasons): void {
                $skippedReasons[$key] = ($skippedReasons[$key] ?? 0) + 1;
            };

            foreach ($candidates as $c) {
                $cid = (int)$c['id'];
                if ($c['case_status'] === 'ALREADY_PAID' || $c['settlement_status'] === 'CONFIRMED_SETTLED') {
                    $bumpSkip('ALREADY_PAID_OR_SETTLED');
                    continue;
                }
                if (!empty($c['is_locked'])) {
                    $bumpSkip('LOCKED');
                    continue;
                }
                if (!empty($paidCaseIds[$cid])) {
                    $bumpSkip('HAS_VERIFIED_PAID_TRANSACTION');
                    continue;
                }
                $eligible[] = $c;
            }

            $eligiblePosPaise = 0;
            $eligibleIds = [];
            $ownerCounts = [];
            foreach ($eligible as $c) {
                $eligiblePosPaise += AllocationEngine::toPaise((string)$c['principal_outstanding']);
                $eligibleIds[] = (int)$c['id'];
                if ($c['current_owner_id'] !== null) {
                    $oid = (int)$c['current_owner_id'];
                    $ownerCounts[$oid] = ($ownerCounts[$oid] ?? 0) + 1;
                }
            }
            $eligiblePos = AllocationEngine::paiseToDecimal($eligiblePosPaise);

            $preview = [
                'dry_run' => $dryRun,
                'eligible_count' => count($eligible),
                'eligible_pos' => $eligiblePos,
                'eligible_case_ids' => $eligibleIds,
                'skipped_count' => count($candidates) - count($eligible),
                'skipped_reasons' => $skippedReasons,
                'affected_owners_count' => count($ownerCounts),
                'zero_credit_guarantee' => true,
            ];

            if ($dryRun) {
                $pdo->commit();
                Http::success($preview);
            }
            if ($eligible === []) {
                $pdo->rollBack();
                Http::error(422, 'NO_ELIGIBLE_CASES', 'No eligible non-paid unlocked cases found for zero-credit exclusion.');
            }

            $closeOh = $pdo->prepare('UPDATE case_ownership_history SET released_at = UTC_TIMESTAMP(6) WHERE case_id = :cid AND released_at IS NULL');
            $findOpenRr = $pdo->prepare(
                "SELECT id FROM release_requests WHERE organization_id = :org_id AND case_id = :cid AND status IN ('PENDING','NEEDS_CLARIFICATION')"
            );
            $approveRr = $pdo->prepare(
                "UPDATE release_requests SET status = 'APPROVED', decision_by = :uid, decision_reason = :reason, decided_at = UTC_TIMESTAMP(6) WHERE id = :id"
            );
            $updCase = $pdo->prepare(
                "UPDATE cases
                 SET current_owner_id = NULL, case_status = 'ALREADY_PAID', is_locked = 1,
                     zero_credit_excluded = 1, zero_credit_reason = :reason,
                     row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6)
                 WHERE id = :id"
            );
            $insCsh = $pdo->prepare(
                "INSERT INTO case_status_history (organization_id, client_id, case_id, from_status, to_status, trigger_event, changed_by, request_id)
                 VALUES (:org_id, :cid, :case_id, :from_st, 'ALREADY_PAID', 'NO_WORK_ALREADY_PAID_ZERO_CREDIT', :uid, :req_id)"
            );
            $reqId = Http::requestId();
            $closedReleaseReqs = 0;

            foreach ($eligible as $c) {
                $cid = (int)$c['id'];
                $prevOwner = $c['current_owner_id'] !== null ? (int)$c['current_owner_id'] : null;
                $prevStatus = (string)$c['case_status'];

                $closeOh->execute([':cid' => $cid]);
                $findOpenRr->execute([':org_id' => $orgId, ':cid' => $cid]);
                foreach ($findOpenRr->fetchAll() as $rr) {
                    $approveRr->execute([
                        ':uid' => $ctx['user_id'],
                        ':reason' => "Closed via NO/NC Zero-Credit Paid Audit: {$reason}",
                        ':id' => (int)$rr['id'],
                    ]);
                    $closedReleaseReqs++;
                }

                $updCase->execute([':reason' => mb_substr($reason, 0, 255), ':id' => $cid]);
                $insCsh->execute([
                    ':org_id' => $orgId,
                    ':cid' => (int)$c['client_id'],
                    ':case_id' => $cid,
                    ':from_st' => $prevStatus,
                    ':uid' => $ctx['user_id'],
                    ':req_id' => $reqId,
                ]);

                AuditService::log(
                    $pdo,
                    $orgId,
                    (int)$c['client_id'],
                    (int)$ctx['user_id'],
                    (string)$ctx['role_code'],
                    'CASE_NO_WORK_ALREADY_PAID_ZERO_CREDIT',
                    'case',
                    $cid,
                    ['owner_id' => $prevOwner, 'case_status' => $prevStatus],
                    ['owner_id' => null, 'case_status' => 'ALREADY_PAID', 'zero_credit_excluded' => true, 'reason' => $reason]
                );
            }

            foreach ($ownerCounts as $ownerId => $cnt) {
                self::insertNotificationSafe(
                    $pdo,
                    $orgId,
                    (int)$ownerId,
                    'ZERO_CREDIT_PAID_AUDIT',
                    "{$cnt} NO/Non-Contactable case(s) closed by Admin (0 Credit)",
                    "Management marked {$cnt} NO/Non-Contactable case(s) as Already Paid (0 credit attributed): {$reason}",
                    '/my-cases'
                );
            }

            $pdo->commit();
            Http::success(array_merge($preview, [
                'closed_count' => count($eligible),
                'closed_release_requests_count' => $closedReleaseReqs,
            ]));
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function pingManagement(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();
        $orgId = (int)$ctx['organization_id'];

        $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $cStmt->execute([':id' => $caseId, ':org_id' => $orgId]);
        $case = $cStmt->fetch();
        if (!$case) {
            Http::error(404, 'CASE_NOT_FOUND', 'Case record not found.');
        }
        AuthMiddleware::assertClientScope($ctx, (int)$case['client_id']);
        if ($ctx['role_code'] !== 'MANAGEMENT' && (int)$case['current_owner_id'] !== (int)$ctx['user_id']) {
            Http::error(403, 'FORBIDDEN_CASE_ACCESS', 'You can only ping Management on cases assigned to you.');
        }

        $rawCat = strtoupper(trim((string)($body['category'] ?? 'ATTENTION_NEEDED')));
        $category = in_array($rawCat, ['ATTENTION_NEEDED', 'PAID_VERIFICATION', 'ESCALATION', 'DISPUTE', 'OTHER'], true)
            ? $rawCat
            : 'ATTENTION_NEEDED';
        $note = trim((string)($body['note'] ?? ''));
        if ($note === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Please enter a short message explaining what Management needs to check.', [
                'note' => 'Message is required.',
            ]);
        }
        $noteClean = mb_substr($note, 0, 600);

        $ins = $pdo->prepare(
            "INSERT INTO management_pings (organization_id, client_id, case_id, agreement_id, from_user_id, category, note, status)
             VALUES (:org_id, :cid, :case_id, :aid, :uid, :cat, :note, 'OPEN')"
        );
        $ins->execute([
            ':org_id' => $orgId,
            ':cid' => (int)$case['client_id'],
            ':case_id' => $caseId,
            ':aid' => (string)$case['agreement_id'],
            ':uid' => $ctx['user_id'],
            ':cat' => $category,
            ':note' => $noteClean,
        ]);
        $pingId = (int)$pdo->lastInsertId();

        self::notifyManagementUsersSafe(
            $pdo,
            $orgId,
            'CASE_MANAGEMENT_PING',
            "Ping on {$case['agreement_id']} (" . str_replace('_', ' ', $category) . ')',
            "{$ctx['full_name']} ({$ctx['employee_code']}): " . mb_substr($noteClean, 0, 140),
            "/telecalling?case_id={$caseId}",
            (int)$ctx['user_id']
        );

        AuditService::log(
            $pdo,
            $orgId,
            (int)$case['client_id'],
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'CASE_MANAGEMENT_PING_CREATED',
            'case',
            $caseId,
            null,
            ['ping_id' => $pingId, 'category' => $category, 'note' => $noteClean]
        );

        $rStmt = $pdo->prepare('SELECT * FROM management_pings WHERE id = :id LIMIT 1');
        $rStmt->execute([':id' => $pingId]);
        $ping = $rStmt->fetch() ?: [];
        $ping['from_user_name'] = (string)$ctx['full_name'];
        $ping['from_employee_code'] = (string)($ctx['employee_code'] ?? '');

        Http::success($ping, null, 201);
    }

    public static function listManagementPings(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $orgId = (int)$ctx['organization_id'];
        $statusFilter = strtoupper(trim((string)($_GET['status'] ?? '')));
        $caseIdFilter = (int)($_GET['case_id'] ?? 0);

        $where = ['mp.organization_id = :org_id'];
        $params = [':org_id' => $orgId];

        if ($ctx['role_code'] !== 'MANAGEMENT') {
            $where[] = 'mp.from_user_id = :self_uid';
            $params[':self_uid'] = (int)$ctx['user_id'];
        }
        if ($statusFilter !== '' && $statusFilter !== 'ALL') {
            if ($statusFilter === 'ACTIVE') {
                $where[] = "mp.status IN ('OPEN', 'ACKNOWLEDGED')";
            } elseif (in_array($statusFilter, ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'], true)) {
                $where[] = 'mp.status = :st';
                $params[':st'] = $statusFilter;
            }
        }
        if ($caseIdFilter > 0) {
            $where[] = 'mp.case_id = :cid';
            $params[':cid'] = $caseIdFilter;
        }

        $stmt = $pdo->prepare(
            'SELECT mp.*,
                    c.customer_name, c.city, c.bucket, c.principal_outstanding,
                    fu.full_name AS from_user_name, fu.employee_code AS from_employee_code,
                    ru.full_name AS resolved_by_name
             FROM management_pings mp
             LEFT JOIN cases c ON c.id = mp.case_id
             LEFT JOIN users fu ON fu.id = mp.from_user_id
             LEFT JOIN users ru ON ru.id = mp.resolved_by
             WHERE ' . implode(' AND ', $where) . '
             ORDER BY mp.created_at DESC, mp.id DESC'
        );
        $stmt->execute($params);
        Http::success($stmt->fetchAll());
    }

    public static function resolveManagementPing(PDO $pdo, int $pingId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $orgId = (int)$ctx['organization_id'];

        $pStmt = $pdo->prepare('SELECT * FROM management_pings WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $pStmt->execute([':id' => $pingId, ':org_id' => $orgId]);
        $ping = $pStmt->fetch();
        if (!$ping) {
            Http::error(404, 'PING_NOT_FOUND', 'Management ping not found.');
        }

        $nextRaw = strtoupper(trim((string)($body['status'] ?? 'RESOLVED')));
        $nextStatus = $nextRaw === 'ACKNOWLEDGED' ? 'ACKNOWLEDGED' : 'RESOLVED';
        $resNote = trim((string)($body['resolution_note'] ?? '')) ?: null;

        if ($nextStatus === 'RESOLVED') {
            $pdo->prepare(
                "UPDATE management_pings SET status = 'RESOLVED', resolved_by = :uid, resolution_note = :note, resolved_at = UTC_TIMESTAMP(6) WHERE id = :id"
            )->execute([':uid' => $ctx['user_id'], ':note' => $resNote, ':id' => $pingId]);
        } else {
            $pdo->prepare(
                "UPDATE management_pings SET status = 'ACKNOWLEDGED', resolved_by = :uid, resolution_note = :note WHERE id = :id"
            )->execute([':uid' => $ctx['user_id'], ':note' => $resNote, ':id' => $pingId]);
        }

        $notifMsg = $ctx['full_name'] . ': ' . ($resNote ?? ($nextStatus === 'RESOLVED' ? 'Checked and closed.' : 'Under review.'));
        self::insertNotificationSafe(
            $pdo,
            $orgId,
            (int)$ping['from_user_id'],
            'MANAGEMENT_PING_UPDATED',
            'Management ' . ($nextStatus === 'RESOLVED' ? 'Resolved' : 'Acknowledged') . " Ping on {$ping['agreement_id']}",
            $notifMsg,
            "/telecalling?case_id={$ping['case_id']}"
        );

        AuditService::log(
            $pdo,
            $orgId,
            (int)$ping['client_id'],
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            "CASE_MANAGEMENT_PING_{$nextStatus}",
            'management_ping',
            $pingId,
            null,
            ['status' => $nextStatus, 'resolution_note' => $resNote]
        );

        $rStmt = $pdo->prepare('SELECT * FROM management_pings WHERE id = :id LIMIT 1');
        $rStmt->execute([':id' => $pingId]);
        $updated = $rStmt->fetch() ?: [];
        $updated['resolved_by_name'] = (string)$ctx['full_name'];
        Http::success($updated);
    }
}
