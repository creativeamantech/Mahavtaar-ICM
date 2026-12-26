<?php
declare(strict_types=1);

namespace Mahavtaar\Services;

use DateTimeImmutable;
use DateTimeZone;
use PDO;

final class EmiAnalyticsService
{
    public const IDFC_DEFAULT_BUCKETS = [
        ['bucket_code' => 'B0', 'display_label' => 'Bucket 0 / X (1 EMI)', 'required_emis' => 1],
        ['bucket_code' => 'B1', 'display_label' => 'Bucket 1 (2 EMIs)', 'required_emis' => 2],
        ['bucket_code' => 'B2', 'display_label' => 'Bucket 2 (3 EMIs)', 'required_emis' => 3],
        ['bucket_code' => 'B3', 'display_label' => 'Bucket 3 (4 EMIs)', 'required_emis' => 4],
        ['bucket_code' => 'B4', 'display_label' => 'Bucket 4 (5 EMIs)', 'required_emis' => 5],
        ['bucket_code' => 'B5', 'display_label' => 'Bucket 5 (6 EMIs)', 'required_emis' => 6],
        ['bucket_code' => 'B6+', 'display_label' => 'Bucket 6+ (6 EMIs)', 'required_emis' => 6],
        ['bucket_code' => 'RECOVERY', 'display_label' => 'Recovery Pool', 'required_emis' => 1],
        ['bucket_code' => 'CROSS_SELL', 'display_label' => 'Cross Sell', 'required_emis' => 1],
    ];

    public const POS_BANDS = [
        ['band_key' => 'POS_LT_25K', 'label' => 'Small (< ₹25K)', 'min_p' => 0, 'max_p' => 2499999, 'min_amount' => '0', 'max_amount' => '24999.99', 'drill_params' => 'pos_min=0&pos_max=24999.99'],
        ['band_key' => 'POS_25K_1L', 'label' => 'Lower-Mid (₹25K–₹1L)', 'min_p' => 2500000, 'max_p' => 10000000, 'min_amount' => '25000', 'max_amount' => '100000', 'drill_params' => 'pos_min=25000&pos_max=100000'],
        ['band_key' => 'POS_1L_3L', 'label' => 'Upper-Mid (₹1L–₹3L)', 'min_p' => 10000001, 'max_p' => 30000000, 'min_amount' => '100000.01', 'max_amount' => '300000', 'drill_params' => 'pos_min=100000.01&pos_max=300000'],
        ['band_key' => 'POS_3L_10L', 'label' => 'High (₹3L–₹10L)', 'min_p' => 30000001, 'max_p' => 100000000, 'min_amount' => '300000.01', 'max_amount' => '1000000', 'drill_params' => 'pos_min=300000.01&pos_max=1000000'],
        ['band_key' => 'POS_GT_10L', 'label' => 'Large (> ₹10L)', 'min_p' => 100000001, 'max_p' => null, 'min_amount' => '1000000.01', 'max_amount' => null, 'drill_params' => 'pos_min=1000000.01'],
    ];

    public const EMI_BANDS = [
        ['band_key' => 'EMI_LE_2K', 'label' => 'Micro (≤ ₹2K)', 'min_p' => 0, 'max_p' => 200000, 'min_amount' => '0', 'max_amount' => '2000', 'drill_params' => 'emi_max=2000'],
        ['band_key' => 'EMI_2K_5K', 'label' => 'Small (₹2K–₹5K)', 'min_p' => 200001, 'max_p' => 500000, 'min_amount' => '2000.01', 'max_amount' => '5000', 'drill_params' => 'emi_min=2000.01&emi_max=5000'],
        ['band_key' => 'EMI_5K_15K', 'label' => 'Medium (₹5K–₹15K)', 'min_p' => 500001, 'max_p' => 1500000, 'min_amount' => '5000.01', 'max_amount' => '15000', 'drill_params' => 'emi_min=5000.01&emi_max=15000'],
        ['band_key' => 'EMI_15K_35K', 'label' => 'High (₹15K–₹35K)', 'min_p' => 1500001, 'max_p' => 3500000, 'min_amount' => '15000.01', 'max_amount' => '35000', 'drill_params' => 'emi_min=15000.01&emi_max=35000'],
        ['band_key' => 'EMI_GT_35K', 'label' => 'Prime (> ₹35K)', 'min_p' => 3500001, 'max_p' => null, 'min_amount' => '35000.01', 'max_amount' => null, 'drill_params' => 'emi_min=35000.01'],
    ];

    public static function getPosBand(int $posPaise): array
    {
        foreach (self::POS_BANDS as $b) {
            if ($posPaise >= $b['min_p'] && ($b['max_p'] === null || $posPaise <= $b['max_p'])) {
                return $b;
            }
        }
        return self::POS_BANDS[0];
    }

    public static function getEmiBand(int $emiPaise): array
    {
        foreach (self::EMI_BANDS as $b) {
            if ($emiPaise >= $b['min_p'] && ($b['max_p'] === null || $emiPaise <= $b['max_p'])) {
                return $b;
            }
        }
        return self::EMI_BANDS[0];
    }

    private static function initBands(array $defs): array
    {
        $out = [];
        foreach ($defs as $b) {
            $out[$b['band_key']] = [
                'band_key' => $b['band_key'],
                'label' => $b['label'],
                'min_amount' => $b['min_amount'],
                'max_amount' => $b['max_amount'],
                'drill_params' => $b['drill_params'],
                'case_count' => 0,
                'total_pos' => 0,
                'total_emi' => 0,
                'assigned_cases' => 0,
                'unassigned_cases' => 0,
                'paid_cases' => 0,
                'unpaid_cases' => 0,
                'total_paid' => 0,
            ];
        }
        return $out;
    }

    private static function formatBands(array $bands): array
    {
        $out = [];
        foreach ($bands as $b) {
            $out[] = [
                'band_key' => $b['band_key'],
                'label' => $b['label'],
                'min_amount' => $b['min_amount'],
                'max_amount' => $b['max_amount'],
                'case_count' => $b['case_count'],
                'total_pos' => AllocationEngine::paiseToDecimal($b['total_pos']),
                'total_emi' => AllocationEngine::paiseToDecimal($b['total_emi']),
                'assigned_cases' => $b['assigned_cases'],
                'unassigned_cases' => $b['unassigned_cases'],
                'paid_cases' => $b['paid_cases'],
                'unpaid_cases' => $b['unpaid_cases'],
                'total_paid' => AllocationEngine::paiseToDecimal($b['total_paid']),
                'drill_params' => $b['drill_params'],
            ];
        }
        return $out;
    }

    public static function normalizeBucketCode(string $raw): string
    {
        $u = strtoupper(trim($raw));
        if ($u === '' || $u === 'X' || $u === '0' || $u === 'B0' || $u === 'BUCKET 0' || $u === 'SMA-0' || $u === 'CURRENT') {
            return 'B0';
        }
        if ($u === '1' || $u === 'B1' || $u === 'BUCKET 1') return 'B1';
        if ($u === '2' || $u === 'B2' || $u === 'BUCKET 2') return 'B2';
        if ($u === '3' || $u === 'B3' || $u === 'BUCKET 3') return 'B3';
        if ($u === '4' || $u === 'B4' || $u === 'BUCKET 4') return 'B4';
        if ($u === '5' || $u === 'B5' || $u === 'BUCKET 5') return 'B5';
        if ($u === '6' || $u === 'B6' || $u === 'B6+' || str_contains($u, '6+') || str_contains($u, 'NPA') || str_contains($u, 'WRITE')) {
            return 'B6+';
        }
        if (str_contains($u, 'RECOV')) return 'RECOVERY';
        if (str_contains($u, 'CROSS')) return 'CROSS_SELL';
        return $u;
    }

    public static function computeApproxForeclosure(string $pos, string $bcc, string $penal): string
    {
        $sum = AllocationEngine::toPaise($pos) + AllocationEngine::toPaise($bcc) + AllocationEngine::toPaise($penal);
        return AllocationEngine::paiseToDecimal($sum);
    }

    public static function pctOfPaise(int $num, int $den): string
    {
        if ($den <= 0 || $num <= 0) {
            return '0.00';
        }
        $bp = intdiv($num * 10000 + intdiv($den, 2), $den);
        return AllocationEngine::paiseToDecimal($bp);
    }

    public static function dividePaiseToDecimalRatio(int $numPaise, int $denPaise): string
    {
        if ($denPaise <= 0 || $numPaise <= 0) {
            return '0.00';
        }
        $hundredths = intdiv($numPaise * 100 + intdiv($denPaise, 2), $denPaise);
        return AllocationEngine::paiseToDecimal($hundredths);
    }

    public static function targetPosPaise(int $totalPosPaise, string $pctStr): int
    {
        if ($totalPosPaise <= 0) {
            return 0;
        }
        $bp = AllocationEngine::toPaise($pctStr);
        if ($bp <= 0) {
            return 0;
        }
        return intdiv($totalPosPaise * $bp + 5000, 10000);
    }

    public static function calcRemainingDaysIst(string $endDate): int
    {
        $ist = new DateTimeZone('Asia/Kolkata');
        $today = new DateTimeImmutable('today', $ist);
        $end = DateTimeImmutable::createFromFormat('!Y-m-d', $endDate, $ist);
        if (!$end) {
            return 1;
        }
        $diff = (int)$today->diff($end)->format('%r%a');
        return max(1, $diff + 1);
    }

    public static function dividePaiseByDays(int $paise, int $days): string
    {
        if ($paise <= 0) {
            return '0.00';
        }
        $d = max(1, $days);
        $perDay = intdiv($paise + intdiv($d, 2), $d);
        return AllocationEngine::paiseToDecimal($perDay);
    }

    public static function seedDefaultBucketRulesForClient(PDO $pdo, int $orgId, int $clientId): array
    {
        $stmt = $pdo->prepare(
            'SELECT * FROM client_bucket_rules WHERE organization_id = :org_id AND client_id = :cid ORDER BY id ASC'
        );
        $stmt->execute([':org_id' => $orgId, ':cid' => $clientId]);
        $existing = $stmt->fetchAll();

        $byCode = [];
        foreach ($existing as $row) {
            $byCode[(string)$row['bucket_code']] = $row;
        }

        $ins = $pdo->prepare(
            'INSERT INTO client_bucket_rules
             (organization_id, client_id, bucket_code, display_label, required_emis,
              main_min_emis, team_min_emis, rollback_min_emis,
              main_allows_pos_clear, team_allows_pos_clear,
              main_rollback_allows_pos_clear, team_rollback_allows_pos_clear,
              settlement_counts_for_main, settlement_counts_for_team,
              rollback_excludes_settlement, foreclosure_counts_for_main, foreclosure_counts_for_team, is_active)
             VALUES
             (:org_id, :cid, :bcode, :dlabel, :req_emis,
              1, 1, 2,
              1, 0,
              1, 0,
              1, 1,
              1, 1, 1, 1)'
        );

        $insertedAny = false;
        foreach (self::IDFC_DEFAULT_BUCKETS as $def) {
            if (!isset($byCode[$def['bucket_code']])) {
                $ins->execute([
                    ':org_id' => $orgId,
                    ':cid' => $clientId,
                    ':bcode' => $def['bucket_code'],
                    ':dlabel' => $def['display_label'],
                    ':req_emis' => $def['required_emis'],
                ]);
                $insertedAny = true;
            }
        }

        if ($insertedAny) {
            $stmt->execute([':org_id' => $orgId, ':cid' => $clientId]);
            $existing = $stmt->fetchAll();
        }

        foreach ($existing as &$row) {
            $row['id'] = (int)$row['id'];
            $row['organization_id'] = (int)$row['organization_id'];
            $row['client_id'] = (int)$row['client_id'];
            $row['required_emis'] = (int)$row['required_emis'];
            $row['main_min_emis'] = (int)$row['main_min_emis'];
            $row['team_min_emis'] = (int)$row['team_min_emis'];
            $row['rollback_min_emis'] = (int)$row['rollback_min_emis'];
            $row['main_allows_pos_clear'] = (bool)$row['main_allows_pos_clear'];
            $row['team_allows_pos_clear'] = (bool)$row['team_allows_pos_clear'];
            $row['main_rollback_allows_pos_clear'] = (bool)$row['main_rollback_allows_pos_clear'];
            $row['team_rollback_allows_pos_clear'] = (bool)$row['team_rollback_allows_pos_clear'];
            $row['settlement_counts_for_main'] = (bool)$row['settlement_counts_for_main'];
            $row['settlement_counts_for_team'] = (bool)$row['settlement_counts_for_team'];
            $row['rollback_excludes_settlement'] = (bool)$row['rollback_excludes_settlement'];
            $row['foreclosure_counts_for_main'] = (bool)$row['foreclosure_counts_for_main'];
            $row['foreclosure_counts_for_team'] = (bool)$row['foreclosure_counts_for_team'];
            $row['is_active'] = (bool)$row['is_active'];
        }
        unset($row);

        $order = array_flip(array_column(self::IDFC_DEFAULT_BUCKETS, 'bucket_code'));
        usort($existing, static function (array $a, array $b) use ($order): int {
            $ia = $order[$a['bucket_code']] ?? 99;
            $ib = $order[$b['bucket_code']] ?? 99;
            return $ia !== $ib ? ($ia <=> $ib) : strcmp((string)$a['bucket_code'], (string)$b['bucket_code']);
        });

        return $existing;
    }

    private static function loadRulesIndex(PDO $pdo, int $orgId): array
    {
        $stmt = $pdo->prepare(
            'SELECT * FROM client_bucket_rules WHERE organization_id = :org_id AND is_active = 1'
        );
        $stmt->execute([':org_id' => $orgId]);
        $index = [];
        foreach ($stmt->fetchAll() as $r) {
            $cid = (int)$r['client_id'];
            $code = (string)$r['bucket_code'];
            $index[$cid][$code] = $r;
        }
        return $index;
    }

    public static function resolveRule(array $rulesIndex, int $clientId, string $bucketRaw): array
    {
        $code = self::normalizeBucketCode($bucketRaw);
        if (isset($rulesIndex[$clientId][$code])) {
            return $rulesIndex[$clientId][$code];
        }
        $req = 1;
        $label = $bucketRaw !== '' ? $bucketRaw : $code;
        foreach (self::IDFC_DEFAULT_BUCKETS as $def) {
            if ($def['bucket_code'] === $code) {
                $req = $def['required_emis'];
                $label = $def['display_label'];
                break;
            }
        }
        return [
            'bucket_code' => $code,
            'display_label' => $label,
            'required_emis' => $req,
            'main_min_emis' => 1,
            'team_min_emis' => 1,
            'rollback_min_emis' => 2,
            'main_allows_pos_clear' => 1,
            'team_allows_pos_clear' => 0,
            'main_rollback_allows_pos_clear' => 1,
            'team_rollback_allows_pos_clear' => 0,
            'settlement_counts_for_main' => 1,
            'settlement_counts_for_team' => 1,
            'rollback_excludes_settlement' => 1,
            'foreclosure_counts_for_main' => 1,
            'foreclosure_counts_for_team' => 1,
        ];
    }

    public static function evaluateCase(array $case, array $paidTxs, array $rulesIndex): array
    {
        $dacPaise = 0;
        $ecsPaise = 0;
        $splPaise = 0;
        foreach ($paidTxs as $pt) {
            if (($pt['decision_status'] ?? '') !== 'PAID') {
                continue;
            }
            $amt = AllocationEngine::toPaise((string)$pt['amount']);
            if ($pt['payment_type'] === 'DAC') {
                $dacPaise += $amt;
            } elseif ($pt['payment_type'] === 'ECS') {
                $ecsPaise += $amt;
            } elseif ($pt['payment_type'] === 'SPECIAL') {
                $splPaise += $amt;
            }
        }

        $posPaise = AllocationEngine::toPaise((string)($case['principal_outstanding'] ?? '0.00'));
        $emiPaise = AllocationEngine::toPaise((string)($case['emi_amount'] ?? '0.00'));
        $fcPaise = AllocationEngine::toPaise((string)($case['approximate_foreclosure_amount'] ?? '0.00'));
        $rule = self::resolveRule($rulesIndex, (int)$case['client_id'], (string)($case['bucket'] ?? ''));

        $totalPaidPaise = $dacPaise + $ecsPaise + $splPaise;
        $remPosPaise = $posPaise > $totalPaidPaise ? ($posPaise - $totalPaidPaise) : 0;
        $remFcPaise = $fcPaise > $totalPaidPaise ? ($fcPaise - $totalPaidPaise) : 0;
        $totalEmis = self::dividePaiseToDecimalRatio($totalPaidPaise, $emiPaise);

        $effectiveTotal = $posPaise > 0 ? min($totalPaidPaise, $posPaise) : 0;
        $maxPosEmis = ($emiPaise > 0 && $posPaise > 0) ? intdiv($posPaise, $emiPaise) : 0;
        $fullEmisPaid = ($emiPaise > 0 && $effectiveTotal > 0) ? intdiv($effectiveTotal, $emiPaise) : 0;

        $isPosCleared = ($posPaise > 0 && $totalPaidPaise >= $posPaise) || ($posPaise === 0 && $totalPaidPaise > 0);
        $isSettled = ((string)($case['settlement_status'] ?? '') === 'CONFIRMED_SETTLED');
        $isForeclosed = ($fcPaise > 0 && $totalPaidPaise >= $fcPaise);

        $zeroCredit = !empty($case['zero_credit_excluded']);

        $qualifiesMainPaid =
            !$zeroCredit &&
            ($fullEmisPaid >= (int)$rule['main_min_emis'] ||
                (!empty($rule['main_allows_pos_clear']) && $isPosCleared) ||
                (!empty($rule['settlement_counts_for_main']) && $isSettled) ||
                (!empty($rule['foreclosure_counts_for_main']) && $isForeclosed));

        $qualifiesTeamPaid =
            !$zeroCredit &&
            ($fullEmisPaid >= (int)$rule['team_min_emis'] ||
                (!empty($rule['team_allows_pos_clear']) && $isPosCleared) ||
                (!empty($rule['settlement_counts_for_team']) && $isSettled) ||
                (!empty($rule['foreclosure_counts_for_team']) && $isForeclosed));

        $rbAllowed = !$zeroCredit && !(!empty($rule['rollback_excludes_settlement']) && $isSettled);
        $qualifiesMainRb = $rbAllowed && (
            $fullEmisPaid >= (int)$rule['rollback_min_emis'] ||
            (!empty($rule['main_rollback_allows_pos_clear']) && $isPosCleared) ||
            (!empty($rule['foreclosure_counts_for_main']) && $isForeclosed)
        );
        $qualifiesTeamRb = $rbAllowed && (
            $fullEmisPaid >= (int)$rule['rollback_min_emis'] ||
            (!empty($rule['team_rollback_allows_pos_clear']) && $isPosCleared) ||
            (!empty($rule['foreclosure_counts_for_team']) && $isForeclosed)
        );

        $shorts = [0, 0, 0, 0, 0];
        $nextStep = null;
        $totalNextShort = 0;
        if ($emiPaise > 0 && $totalPaidPaise > 0 && !$isPosCleared && !$isSettled && !$isForeclosed) {
            for ($k = 1; $k <= 5; $k++) {
                if ($posPaise < ($k * $emiPaise)) {
                    break;
                }
                $lower = ($k - 1) * $emiPaise;
                $upper = $k * $emiPaise;
                if ($totalPaidPaise > $lower && $totalPaidPaise < $upper) {
                    $shorts[$k - 1] = $upper - $totalPaidPaise;
                    $nextStep = $k;
                    $totalNextShort = $upper - $totalPaidPaise;
                    break;
                }
            }
        }

        return [
            'dac_paid' => AllocationEngine::paiseToDecimal($dacPaise),
            'ecs_paid' => AllocationEngine::paiseToDecimal($ecsPaise),
            'special_paid' => AllocationEngine::paiseToDecimal($splPaise),
            'total_paid_amount' => AllocationEngine::paiseToDecimal($totalPaidPaise),
            'remaining_pos' => AllocationEngine::paiseToDecimal($remPosPaise),
            'remaining_foreclosure' => AllocationEngine::paiseToDecimal($remFcPaise),
            'total_emis' => $totalEmis,
            'effective_dac_for_emi' => AllocationEngine::paiseToDecimal($effectiveTotal),
            'full_emis_paid' => $fullEmisPaid,
            'max_pos_emis' => $maxPosEmis,
            'required_emis' => (int)$rule['required_emis'],
            'is_pos_cleared' => $isPosCleared,
            'is_settled' => $isSettled,
            'is_foreclosed' => $isForeclosed,
            'qualifies_main_paid' => $qualifiesMainPaid,
            'qualifies_team_paid' => $qualifiesTeamPaid,
            'qualifies_main_rollback' => $qualifiesMainRb,
            'qualifies_team_rollback' => $qualifiesTeamRb,
            'emi_1_short' => AllocationEngine::paiseToDecimal($shorts[0]),
            'emi_2_short' => AllocationEngine::paiseToDecimal($shorts[1]),
            'emi_3_short' => AllocationEngine::paiseToDecimal($shorts[2]),
            'emi_4_short' => AllocationEngine::paiseToDecimal($shorts[3]),
            'emi_5_short' => AllocationEngine::paiseToDecimal($shorts[4]),
            'total_next_shortfall' => AllocationEngine::paiseToDecimal($totalNextShort),
            'next_emi_step' => $nextStep,
        ];
    }

    public static function evaluateCaseById(PDO $pdo, int $orgId, array $case): array
    {
        $rulesIndex = self::loadRulesIndex($pdo, $orgId);
        $pStmt = $pdo->prepare(
            "SELECT payment_type, amount, decision_status
             FROM payment_transactions
             WHERE organization_id = :org_id AND case_id = :cid AND decision_status = 'PAID'"
        );
        $pStmt->execute([':org_id' => $orgId, ':cid' => (int)$case['id']]);
        return self::evaluateCase($case, $pStmt->fetchAll(), $rulesIndex);
    }

    private static function evaluateTargets(array $targets, int $totalPosPaise, int $mainPaidPosPaise, int $teamPaidPosPaise): array
    {
        $out = [];
        foreach ($targets as $t) {
            $tPos = self::targetPosPaise($totalPosPaise, (string)$t['target_percentage']);
            $mainNeeded = max(0, $tPos - $mainPaidPosPaise);
            $teamNeeded = max(0, $tPos - $teamPaidPosPaise);
            $remDays = (int)$t['remaining_days'];
            $out[] = [
                'target_id' => (int)$t['id'],
                'target_name' => (string)$t['target_name'],
                'target_month' => (string)$t['target_month'],
                'target_percentage' => (string)$t['target_percentage'],
                'end_date' => (string)$t['end_date'],
                'remaining_days' => $remDays,
                'target_scope' => (string)$t['target_scope'],
                'target_pos' => AllocationEngine::paiseToDecimal($tPos),
                'main_needed_pos' => AllocationEngine::paiseToDecimal($mainNeeded),
                'team_needed_pos' => AllocationEngine::paiseToDecimal($teamNeeded),
                'main_drr' => self::dividePaiseByDays($mainNeeded, $remDays),
                'team_drr' => self::dividePaiseByDays($teamNeeded, $remDays),
            ];
        }
        return $out;
    }

    public static function computeBundle(
        PDO $pdo,
        int $orgId,
        string $whereSql,
        array $params,
        array $payDateClauses,
        array $payDateParams,
        array $query
    ): array {
        $rulesIndex = self::loadRulesIndex($pdo, $orgId);

        // Fetch scoped targets (portfolio-level vs executive-level)
        $tWhere = ['m.organization_id = :org_id', 'm.is_active = 1'];
        $tParams = [':org_id' => $orgId];
        $monthFilter = trim((string)($query['target_month'] ?? ''));
        if ($monthFilter !== '') {
            $tWhere[] = 'm.target_month = :tmonth';
            $tParams[':tmonth'] = $monthFilter;
        }
        $clientFilter = (int)($query['client_id'] ?? 0);
        if ($clientFilter > 0) {
            $tWhere[] = '(m.client_id IS NULL OR m.client_id = :tcid)';
            $tParams[':tcid'] = $clientFilter;
        }
        $bucketFilter = trim((string)($query['bucket'] ?? ''));
        if ($bucketFilter !== '') {
            $tWhere[] = '(m.bucket_code IS NULL OR m.bucket_code = :tbkt)';
            $tParams[':tbkt'] = self::normalizeBucketCode($bucketFilter);
        }
        $tStmt = $pdo->prepare(
            'SELECT m.*, cl.name AS client_name
             FROM monthly_collection_targets m
             LEFT JOIN clients cl ON cl.id = m.client_id
             WHERE ' . implode(' AND ', $tWhere) . '
             ORDER BY m.end_date ASC, m.id ASC'
        );
        $tStmt->execute($tParams);
        $activeTargets = [];
        $execTargetsByUid = [];
        foreach ($tStmt->fetchAll() as $tr) {
            $tr['id'] = (int)$tr['id'];
            $tr['organization_id'] = (int)$tr['organization_id'];
            $tr['client_id'] = $tr['client_id'] !== null ? (int)$tr['client_id'] : null;
            $tr['executive_id'] = isset($tr['executive_id']) && $tr['executive_id'] !== null ? (int)$tr['executive_id'] : null;
            $tr['is_active'] = (bool)$tr['is_active'];
            $tr['remaining_days'] = self::calcRemainingDaysIst((string)$tr['end_date']);
            if ($tr['executive_id'] !== null) {
                $execTargetsByUid[$tr['executive_id']][] = $tr;
            } else {
                $activeTargets[] = $tr;
            }
        }

        // Fetch scoped unique cases
        $cStmt = $pdo->prepare(
            "SELECT c.id, c.client_id, c.agreement_id, c.customer_name, c.city, c.bucket,
                    c.emi_amount, c.principal_outstanding, c.bcc_pending, c.penal_pending,
                    c.approximate_foreclosure_amount, c.current_owner_id, c.case_status, c.settlement_status,
                    c.zero_credit_excluded, c.first_call_owner_id, c.first_called_at,
                    c.last_feedback_at, c.last_availability, c.last_standard_feedback,
                    c.last_non_contactable_reason, c.last_feedback_type,
                    c.last_ref1_availability, c.last_ref1_standard_feedback,
                    c.last_ref2_availability, c.last_ref2_standard_feedback,
                    u.full_name AS owner_name, u.employee_code AS owner_code, u.city AS owner_city,
                    ur.code AS owner_role,
                    CASE WHEN EXISTS (
                        SELECT 1 FROM payment_transactions pt_x
                        WHERE pt_x.case_id = c.id
                          AND (pt_x.decision_status = 'PENDING_REVIEW'
                               OR pt_x.attribution_status IN ('EXCEPTION_NO_OWNER','EXCEPTION_AMBIGUOUS','EXCEPTION_NO_TIMESTAMP'))
                    ) THEN 1 ELSE 0 END AS has_open_exception
             FROM cases c
             LEFT JOIN users u ON u.id = c.current_owner_id
             LEFT JOIN roles ur ON ur.id = u.role_id
             WHERE {$whereSql}"
        );
        $cStmt->execute($params);
        $cases = $cStmt->fetchAll();

        // Fetch paid transactions in scope
        $payWhere = [$whereSql, "pt.decision_status = 'PAID'"];
        foreach ($payDateClauses as $pc) {
            $payWhere[] = $pc;
        }
        $pStmt = $pdo->prepare(
            "SELECT pt.case_id, pt.payment_type, pt.amount, pt.decision_status
             FROM payment_transactions pt
             INNER JOIN cases c ON c.id = pt.case_id
             WHERE " . implode(' AND ', $payWhere)
        );
        $pStmt->execute(array_merge($params, $payDateParams));
        $txsByCase = [];
        foreach ($pStmt->fetchAll() as $tx) {
            $txsByCase[(int)$tx['case_id']][] = $tx;
        }

        $totPos = 0;
        $totEmi = 0;
        $totBcc = 0;
        $totPenal = 0;
        $totFc = 0;
        $totDac = 0;
        $totEcs = 0;
        $totSpl = 0;
        $totPaidAll = 0;
        $totRemPos = 0;
        $totRemFc = 0;
        $totEmisH = 0;
        $mainPaidCases = 0;
        $mainPaidPos = 0;
        $teamPaidCases = 0;
        $teamPaidPos = 0;
        $mainRbCases = 0;
        $mainRbPos = 0;
        $teamRbCases = 0;
        $teamRbPos = 0;
        $s1Tot = 0;
        $s2Tot = 0;
        $s3Tot = 0;
        $s4Tot = 0;
        $s5Tot = 0;
        $totShort = 0;
        $shortCasesCnt = 0;

        $cityMap = [];
        $execMap = [];
        $bucketMap = [];
        $shortfallRows = [];

        $makeExecRow = static function (int $eid, string $name, string $code, ?string $city, int $maxCases = 0, string $maxPos = '0.00'): array {
            return [
                'executive_id' => $eid,
                'executive_name' => $name,
                'employee_code' => $code,
                'city' => $city,
                'max_active_cases' => $maxCases,
                'max_active_pos' => $maxPos,
                'case_count' => 0, 'paid_cases' => 0, 'unpaid_cases' => 0, 'unclassified_cases' => 0,
                'total_pos' => 0, 'dac' => 0, 'ecs' => 0, 'spl' => 0,
                'total_paid' => 0, 'rem_pos' => 0, 'rem_fc' => 0, 'total_emis_h' => 0,
                'full_emis_count' => 0, 'team_paid_cases' => 0, 'team_paid_pos' => 0,
                'team_rb_cases' => 0, 'team_rb_pos' => 0,
                's1' => 0, 's2' => 0, 's3' => 0, 's4' => 0, 's5' => 0,
            ];
        };

        // Pre-seed ALL active EMPLOYEE staff authorized in scope (including 0-case staff)
        $uWhere = ["u.organization_id = :u_org_id", "r.code = 'EMPLOYEE'", "u.status = 'ACTIVE'"];
        $uParams = [':u_org_id' => $orgId];
        if ($clientFilter > 0) {
            $uWhere[] = "EXISTS (SELECT 1 FROM user_client_access uca WHERE uca.user_id = u.id AND uca.client_id = :u_cid)";
            $uParams[':u_cid'] = $clientFilter;
        }
        $execFilter = (int)($query['executive_id'] ?? 0);
        if ($execFilter > 0) {
            $uWhere[] = "u.id = :u_eid";
            $uParams[':u_eid'] = $execFilter;
        }
        $cityFilter = trim((string)($query['city'] ?? ''));
        if ($cityFilter !== '') {
            $uWhere[] = "(u.city IS NULL OR u.city = '' OR u.city = :u_city)";
            $uParams[':u_city'] = $cityFilter;
        }
        $uStmt = $pdo->prepare(
            "SELECT u.id, u.full_name, u.employee_code, u.city,
                    COALESCE(ecs.max_active_cases, 0) AS max_active_cases,
                    COALESCE(ecs.max_active_pos, '0.00') AS max_active_pos
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             LEFT JOIN executive_capacity_settings ecs ON ecs.user_id = u.id AND ecs.organization_id = u.organization_id
             WHERE " . implode(' AND ', $uWhere) . "
             ORDER BY u.full_name ASC"
        );
        $uStmt->execute($uParams);
        $execMetaMap = [];
        foreach ($uStmt->fetchAll() as $ur) {
            $eid = (int)$ur['id'];
            $execMetaMap[$eid] = $ur;
            $execMap[$eid] = $makeExecRow(
                $eid,
                (string)$ur['full_name'],
                (string)$ur['employee_code'],
                $ur['city'] !== null ? (string)$ur['city'] : null,
                (int)$ur['max_active_cases'],
                (string)$ur['max_active_pos']
            );
        }

        foreach ($cases as $c) {
            $cid = (int)$c['id'];
            $eval = self::evaluateCase($c, $txsByCase[$cid] ?? [], $rulesIndex);
            $posP = AllocationEngine::toPaise((string)$c['principal_outstanding']);
            $emiP = AllocationEngine::toPaise((string)$c['emi_amount']);
            $bccP = AllocationEngine::toPaise((string)($c['bcc_pending'] ?? '0.00'));
            $penalP = AllocationEngine::toPaise((string)($c['penal_pending'] ?? '0.00'));
            $fcP = AllocationEngine::toPaise((string)$c['approximate_foreclosure_amount']);
            $dacP = AllocationEngine::toPaise($eval['dac_paid']);
            $ecsP = AllocationEngine::toPaise($eval['ecs_paid']);
            $splP = AllocationEngine::toPaise($eval['special_paid']);
            $totalPaidP = AllocationEngine::toPaise($eval['total_paid_amount']);
            $remPosP = AllocationEngine::toPaise($eval['remaining_pos']);
            $remFcP = AllocationEngine::toPaise($eval['remaining_foreclosure']);
            $emisH = AllocationEngine::toPaise($eval['total_emis']);
            $s1 = AllocationEngine::toPaise($eval['emi_1_short']);
            $s2 = AllocationEngine::toPaise($eval['emi_2_short']);
            $s3 = AllocationEngine::toPaise($eval['emi_3_short']);
            $s4 = AllocationEngine::toPaise($eval['emi_4_short']);
            $s5 = AllocationEngine::toPaise($eval['emi_5_short']);
            $sTot = AllocationEngine::toPaise($eval['total_next_shortfall']);

            $totPos += $posP;
            $totEmi += $emiP;
            $totBcc += $bccP;
            $totPenal += $penalP;
            $totFc += $fcP;
            $totDac += $dacP;
            $totEcs += $ecsP;
            $totSpl += $splP;
            $totPaidAll += $totalPaidP;
            $totRemPos += $remPosP;
            $totRemFc += $remFcP;
            $totEmisH += $emisH;

            if ($eval['qualifies_main_paid']) { $mainPaidCases++; $mainPaidPos += $posP; }
            if ($eval['qualifies_team_paid']) { $teamPaidCases++; $teamPaidPos += $posP; }
            if ($eval['qualifies_main_rollback']) { $mainRbCases++; $mainRbPos += $posP; }
            if ($eval['qualifies_team_rollback']) { $teamRbCases++; $teamRbPos += $posP; }

            $s1Tot += $s1;
            $s2Tot += $s2;
            $s3Tot += $s3;
            $s4Tot += $s4;
            $s5Tot += $s5;
            $totShort += $sTot;
            if ($sTot > 0) $shortCasesCnt++;

            $isAssigned = $c['current_owner_id'] !== null;
            $isPaid = ((string)($c['case_status'] ?? '') === 'ALREADY_PAID' || (string)($c['settlement_status'] ?? '') === 'CONFIRMED_SETTLED');
            $isUnc = !$isPaid && ((string)($c['case_status'] ?? '') === 'RESTRICTED' || !empty($c['has_open_exception']));
            $isUnpaid = !$isPaid && !$isUnc;

            $cityKey = (string)($c['city'] ?: 'Unknown');
            if (!isset($cityMap[$cityKey])) {
                $cityMap[$cityKey] = [
                    'city' => $cityKey, 'case_count' => 0,
                    'assigned_cases' => 0, 'unassigned_cases' => 0,
                    'paid_cases' => 0, 'unpaid_cases' => 0, 'unclassified_cases' => 0,
                    'total_pos' => 0, 'total_fc' => 0,
                    'dac' => 0, 'ecs' => 0, 'spl' => 0, 'total_paid' => 0, 'rem_pos' => 0, 'rem_fc' => 0, 'total_emis_h' => 0,
                    'main_paid_cases' => 0, 'main_paid_pos' => 0, 'team_paid_cases' => 0, 'team_paid_pos' => 0,
                    'main_rb_cases' => 0, 'main_rb_pos' => 0, 'team_rb_cases' => 0, 'team_rb_pos' => 0,
                    's1' => 0, 's2' => 0, 's3' => 0, 's4' => 0, 's5' => 0,
                    'pos_bands' => self::initBands(self::POS_BANDS),
                    'emi_bands' => self::initBands(self::EMI_BANDS),
                ];
            }
            $cityMap[$cityKey]['case_count']++;
            if ($isAssigned) $cityMap[$cityKey]['assigned_cases']++; else $cityMap[$cityKey]['unassigned_cases']++;
            if ($isPaid) $cityMap[$cityKey]['paid_cases']++;
            elseif ($isUnc) $cityMap[$cityKey]['unclassified_cases']++;
            else $cityMap[$cityKey]['unpaid_cases']++;

            $cityMap[$cityKey]['total_pos'] += $posP;
            $cityMap[$cityKey]['total_fc'] += $fcP;
            $cityMap[$cityKey]['dac'] += $dacP;
            $cityMap[$cityKey]['ecs'] += $ecsP;
            $cityMap[$cityKey]['spl'] += $splP;
            $cityMap[$cityKey]['total_paid'] += $totalPaidP;
            $cityMap[$cityKey]['rem_pos'] += $remPosP;
            $cityMap[$cityKey]['rem_fc'] += $remFcP;
            $cityMap[$cityKey]['total_emis_h'] += $emisH;
            if ($eval['qualifies_main_paid']) { $cityMap[$cityKey]['main_paid_cases']++; $cityMap[$cityKey]['main_paid_pos'] += $posP; }
            if ($eval['qualifies_team_paid']) { $cityMap[$cityKey]['team_paid_cases']++; $cityMap[$cityKey]['team_paid_pos'] += $posP; }
            if ($eval['qualifies_main_rollback']) { $cityMap[$cityKey]['main_rb_cases']++; $cityMap[$cityKey]['main_rb_pos'] += $posP; }
            if ($eval['qualifies_team_rollback']) { $cityMap[$cityKey]['team_rb_cases']++; $cityMap[$cityKey]['team_rb_pos'] += $posP; }
            $cityMap[$cityKey]['s1'] += $s1;
            $cityMap[$cityKey]['s2'] += $s2;
            $cityMap[$cityKey]['s3'] += $s3;
            $cityMap[$cityKey]['s4'] += $s4;
            $cityMap[$cityKey]['s5'] += $s5;

            $pbKey = self::getPosBand($posP)['band_key'];
            $cityMap[$cityKey]['pos_bands'][$pbKey]['case_count']++;
            $cityMap[$cityKey]['pos_bands'][$pbKey]['total_pos'] += $posP;
            $cityMap[$cityKey]['pos_bands'][$pbKey]['total_emi'] += $emiP;
            if ($isAssigned) $cityMap[$cityKey]['pos_bands'][$pbKey]['assigned_cases']++; else $cityMap[$cityKey]['pos_bands'][$pbKey]['unassigned_cases']++;
            if ($isPaid) $cityMap[$cityKey]['pos_bands'][$pbKey]['paid_cases']++; elseif ($isUnpaid) $cityMap[$cityKey]['pos_bands'][$pbKey]['unpaid_cases']++;
            $cityMap[$cityKey]['pos_bands'][$pbKey]['total_paid'] += $totalPaidP;

            $ebKey = self::getEmiBand($emiP)['band_key'];
            $cityMap[$cityKey]['emi_bands'][$ebKey]['case_count']++;
            $cityMap[$cityKey]['emi_bands'][$ebKey]['total_pos'] += $posP;
            $cityMap[$cityKey]['emi_bands'][$ebKey]['total_emi'] += $emiP;
            if ($isAssigned) $cityMap[$cityKey]['emi_bands'][$ebKey]['assigned_cases']++; else $cityMap[$cityKey]['emi_bands'][$ebKey]['unassigned_cases']++;
            if ($isPaid) $cityMap[$cityKey]['emi_bands'][$ebKey]['paid_cases']++; elseif ($isUnpaid) $cityMap[$cityKey]['emi_bands'][$ebKey]['unpaid_cases']++;
            $cityMap[$cityKey]['emi_bands'][$ebKey]['total_paid'] += $totalPaidP;

            $normBkt = self::normalizeBucketCode((string)$c['bucket']);
            if (!isset($bucketMap[$normBkt])) {
                $bucketMap[$normBkt] = [
                    'bucket' => $normBkt, 'required_emis' => $eval['required_emis'], 'case_count' => 0,
                    'total_pos' => 0, 'main_paid_pos' => 0, 'team_paid_pos' => 0,
                    'main_rb_pos' => 0, 'team_rb_pos' => 0, 'total_short' => 0,
                ];
            }
            $bucketMap[$normBkt]['case_count']++;
            $bucketMap[$normBkt]['total_pos'] += $posP;
            if ($eval['qualifies_main_paid']) $bucketMap[$normBkt]['main_paid_pos'] += $posP;
            if ($eval['qualifies_team_paid']) $bucketMap[$normBkt]['team_paid_pos'] += $posP;
            if ($eval['qualifies_main_rollback']) $bucketMap[$normBkt]['main_rb_pos'] += $posP;
            if ($eval['qualifies_team_rollback']) $bucketMap[$normBkt]['team_rb_pos'] += $posP;
            $bucketMap[$normBkt]['total_short'] += $sTot;

            if ($c['current_owner_id'] !== null) {
                $oid = (int)$c['current_owner_id'];
                if (!isset($execMap[$oid])) {
                    $metaU = $execMetaMap[$oid] ?? null;
                    $execMap[$oid] = $makeExecRow(
                        $oid,
                        (string)($c['owner_name'] ?: ($metaU['full_name'] ?? "User #{$oid}")),
                        (string)($c['owner_code'] ?: ($metaU['employee_code'] ?? '')),
                        $c['owner_city'] ?? ($metaU['city'] ?? null),
                        (int)($metaU['max_active_cases'] ?? 0),
                        (string)($metaU['max_active_pos'] ?? '0.00')
                    );
                }
                $execMap[$oid]['case_count']++;
                if ($isPaid) $execMap[$oid]['paid_cases']++;
                elseif ($isUnc) $execMap[$oid]['unclassified_cases']++;
                else $execMap[$oid]['unpaid_cases']++;
                $execMap[$oid]['total_pos'] += $posP;
                $execMap[$oid]['dac'] += $dacP;
                $execMap[$oid]['ecs'] += $ecsP;
                $execMap[$oid]['spl'] += $splP;
                $execMap[$oid]['total_paid'] += $totalPaidP;
                $execMap[$oid]['rem_pos'] += $remPosP;
                $execMap[$oid]['rem_fc'] += $remFcP;
                $execMap[$oid]['total_emis_h'] += $emisH;
                $execMap[$oid]['full_emis_count'] += $eval['full_emis_paid'];
                if ($eval['qualifies_team_paid']) { $execMap[$oid]['team_paid_cases']++; $execMap[$oid]['team_paid_pos'] += $posP; }
                if ($eval['qualifies_team_rollback']) { $execMap[$oid]['team_rb_cases']++; $execMap[$oid]['team_rb_pos'] += $posP; }
                $execMap[$oid]['s1'] += $s1;
                $execMap[$oid]['s2'] += $s2;
                $execMap[$oid]['s3'] += $s3;
                $execMap[$oid]['s4'] += $s4;
                $execMap[$oid]['s5'] += $s5;
            }

            if ($sTot > 0 || $totalPaidP > 0) {
                $shortfallRows[] = [
                    'case_id' => $cid,
                    'agreement_id' => (string)$c['agreement_id'],
                    'customer_name' => (string)$c['customer_name'],
                    'city' => (string)$c['city'],
                    'bucket' => (string)$c['bucket'],
                    'owner_name' => $c['owner_name'] ?? null,
                    'emi_amount' => (string)$c['emi_amount'],
                    'principal_outstanding' => (string)$c['principal_outstanding'],
                    'bcc_pending' => (string)($c['bcc_pending'] ?? '0.00'),
                    'penal_pending' => (string)($c['penal_pending'] ?? '0.00'),
                    'approximate_foreclosure_amount' => (string)$c['approximate_foreclosure_amount'],
                    'dac_paid' => $eval['dac_paid'],
                    'ecs_paid' => $eval['ecs_paid'],
                    'special_paid' => $eval['special_paid'],
                    'total_paid_amount' => $eval['total_paid_amount'],
                    'remaining_pos' => $eval['remaining_pos'],
                    'remaining_foreclosure' => $eval['remaining_foreclosure'],
                    'total_emis' => $eval['total_emis'],
                    'full_emis_paid' => $eval['full_emis_paid'],
                    'required_emis' => $eval['required_emis'],
                    'qualifies_main_paid' => $eval['qualifies_main_paid'],
                    'qualifies_team_paid' => $eval['qualifies_team_paid'],
                    'qualifies_main_rollback' => $eval['qualifies_main_rollback'],
                    'qualifies_team_rollback' => $eval['qualifies_team_rollback'],
                    'emi_1_short' => $eval['emi_1_short'],
                    'emi_2_short' => $eval['emi_2_short'],
                    'emi_3_short' => $eval['emi_3_short'],
                    'emi_4_short' => $eval['emi_4_short'],
                    'emi_5_short' => $eval['emi_5_short'],
                    'next_emi_step' => $eval['next_emi_step'],
                    'total_next_shortfall' => $eval['total_next_shortfall'],
                    '_sort_short' => $sTot,
                    '_sort_paid' => $totalPaidP,
                ];
            }
        }

        $cityList = array_values($cityMap);
        usort($cityList, static function (array $a, array $b): int {
            if ($b['case_count'] !== $a['case_count']) return $b['case_count'] <=> $a['case_count'];
            if ($b['total_pos'] !== $a['total_pos']) return $b['total_pos'] <=> $a['total_pos'];
            return strcmp($a['city'], $b['city']);
        });

        $cityPerf = [];
        foreach ($cityList as $idx => $ca) {
            $denCnt = max(1, (int)$ca['case_count']);
            $cityPerf[] = [
                'priority_rank' => $idx + 1,
                'city' => $ca['city'],
                'case_count' => $ca['case_count'],
                'assigned_cases' => $ca['assigned_cases'],
                'assigned_pct' => self::pctOfPaise($ca['assigned_cases'], $denCnt),
                'unassigned_cases' => $ca['unassigned_cases'],
                'unassigned_pct' => self::pctOfPaise($ca['unassigned_cases'], $denCnt),
                'paid_cases' => $ca['paid_cases'],
                'paid_pct' => self::pctOfPaise($ca['paid_cases'], $denCnt),
                'unpaid_cases' => $ca['unpaid_cases'],
                'unpaid_pct' => self::pctOfPaise($ca['unpaid_cases'], $denCnt),
                'unclassified_cases' => $ca['unclassified_cases'],
                'total_pos' => AllocationEngine::paiseToDecimal($ca['total_pos']),
                'total_approx_foreclosure' => AllocationEngine::paiseToDecimal($ca['total_fc']),
                'dac_collection' => AllocationEngine::paiseToDecimal($ca['dac']),
                'ecs_collection' => AllocationEngine::paiseToDecimal($ca['ecs']),
                'special_collection' => AllocationEngine::paiseToDecimal($ca['spl']),
                'total_paid_collection' => AllocationEngine::paiseToDecimal($ca['total_paid']),
                'total_remaining_pos' => AllocationEngine::paiseToDecimal($ca['rem_pos']),
                'total_remaining_foreclosure' => AllocationEngine::paiseToDecimal($ca['rem_fc']),
                'total_emis_sum' => AllocationEngine::paiseToDecimal($ca['total_emis_h']),
                'main_paid_cases' => $ca['main_paid_cases'],
                'main_paid_pos' => AllocationEngine::paiseToDecimal($ca['main_paid_pos']),
                'main_paid_pct' => self::pctOfPaise($ca['main_paid_pos'], $ca['total_pos']),
                'team_paid_cases' => $ca['team_paid_cases'],
                'team_paid_pos' => AllocationEngine::paiseToDecimal($ca['team_paid_pos']),
                'team_paid_pct' => self::pctOfPaise($ca['team_paid_pos'], $ca['total_pos']),
                'main_rollback_cases' => $ca['main_rb_cases'],
                'main_rollback_pos' => AllocationEngine::paiseToDecimal($ca['main_rb_pos']),
                'main_rollback_pct' => self::pctOfPaise($ca['main_rb_pos'], $ca['total_pos']),
                'team_rollback_cases' => $ca['team_rb_cases'],
                'team_rollback_pos' => AllocationEngine::paiseToDecimal($ca['team_rb_pos']),
                'team_rollback_pct' => self::pctOfPaise($ca['team_rb_pos'], $ca['total_pos']),
                'emi_1_short_total' => AllocationEngine::paiseToDecimal($ca['s1']),
                'emi_2_short_total' => AllocationEngine::paiseToDecimal($ca['s2']),
                'emi_3_short_total' => AllocationEngine::paiseToDecimal($ca['s3']),
                'emi_4_short_total' => AllocationEngine::paiseToDecimal($ca['s4']),
                'emi_5_short_total' => AllocationEngine::paiseToDecimal($ca['s5']),
                'target_evaluations' => self::evaluateTargets($activeTargets, $ca['total_pos'], $ca['main_paid_pos'], $ca['team_paid_pos']),
                'pos_ranges' => self::formatBands($ca['pos_bands']),
                'emi_ranges' => self::formatBands($ca['emi_bands']),
            ];
        }

        $scorecardByExec = self::computeCallingScorecardsBatch($pdo, $orgId, array_column($cases, 'id'));

        $execList = array_values($execMap);
        usort($execList, static function (array $a, array $b): int {
            $aHas = $a['case_count'] > 0 ? 1 : 0;
            $bHas = $b['case_count'] > 0 ? 1 : 0;
            if ($bHas !== $aHas) return $bHas <=> $aHas;
            if ($b['team_paid_pos'] !== $a['team_paid_pos']) return $b['team_paid_pos'] <=> $a['team_paid_pos'];
            if ($b['case_count'] !== $a['case_count']) return $b['case_count'] <=> $a['case_count'];
            return strcmp((string)$a['executive_name'], (string)$b['executive_name']);
        });
        $teamPerf = array_map(static function (array $ea) use ($scorecardByExec, $execTargetsByUid): array {
            $eid = (int)$ea['executive_id'];
            $sc = $scorecardByExec[$eid] ?? [
                'calls_logged' => 0,
                'calls_today_ist' => 0,
                'contactable_calls' => 0,
                'contactable_pct' => '0.00',
                'rnr_nc_calls' => 0,
                'ptps_logged' => 0,
                'ptps_converted' => 0,
                'ptp_conversion_pct' => '0.00',
                'overdue_followups' => 0,
            ];
            $pTargets = $execTargetsByUid[$eid] ?? [];
            return [
                'executive_id' => $eid,
                'executive_name' => $ea['executive_name'],
                'employee_code' => $ea['employee_code'],
                'city' => $ea['city'],
                'is_assigned' => $ea['case_count'] > 0,
                'max_active_cases' => $ea['max_active_cases'],
                'max_active_pos' => $ea['max_active_pos'],
                'case_count' => $ea['case_count'],
                'paid_cases' => $ea['paid_cases'],
                'unpaid_cases' => $ea['unpaid_cases'],
                'unclassified_cases' => $ea['unclassified_cases'],
                'total_pos' => AllocationEngine::paiseToDecimal($ea['total_pos']),
                'dac_collection' => AllocationEngine::paiseToDecimal($ea['dac']),
                'ecs_collection' => AllocationEngine::paiseToDecimal($ea['ecs']),
                'special_collection' => AllocationEngine::paiseToDecimal($ea['spl']),
                'total_paid_collection' => AllocationEngine::paiseToDecimal($ea['total_paid']),
                'total_remaining_pos' => AllocationEngine::paiseToDecimal($ea['rem_pos']),
                'total_remaining_foreclosure' => AllocationEngine::paiseToDecimal($ea['rem_fc']),
                'total_emis_sum' => AllocationEngine::paiseToDecimal($ea['total_emis_h']),
                'full_emis_count' => $ea['full_emis_count'],
                'team_paid_cases' => $ea['team_paid_cases'],
                'team_paid_pos' => AllocationEngine::paiseToDecimal($ea['team_paid_pos']),
                'team_paid_pct' => self::pctOfPaise($ea['team_paid_pos'], $ea['total_pos']),
                'team_rollback_cases' => $ea['team_rb_cases'],
                'team_rollback_pos' => AllocationEngine::paiseToDecimal($ea['team_rb_pos']),
                'team_rollback_pct' => self::pctOfPaise($ea['team_rb_pos'], $ea['total_pos']),
                'emi_1_short_total' => AllocationEngine::paiseToDecimal($ea['s1']),
                'emi_2_short_total' => AllocationEngine::paiseToDecimal($ea['s2']),
                'emi_3_short_total' => AllocationEngine::paiseToDecimal($ea['s3']),
                'emi_4_short_total' => AllocationEngine::paiseToDecimal($ea['s4']),
                'emi_5_short_total' => AllocationEngine::paiseToDecimal($ea['s5']),
                'calls_logged' => $sc['calls_logged'],
                'calls_today_ist' => $sc['calls_today_ist'],
                'contactable_calls' => $sc['contactable_calls'],
                'contactable_pct' => $sc['contactable_pct'],
                'rnr_nc_calls' => $sc['rnr_nc_calls'],
                'ptps_logged' => $sc['ptps_logged'],
                'ptps_converted' => $sc['ptps_converted'],
                'ptp_conversion_pct' => $sc['ptp_conversion_pct'],
                'overdue_followups' => $sc['overdue_followups'],
                'personal_target_evaluations' => self::evaluateTargets($pTargets, $ea['total_pos'], $ea['team_paid_pos'], $ea['team_paid_pos']),
            ];
        }, $execList);

        $order = array_flip(array_column(self::IDFC_DEFAULT_BUCKETS, 'bucket_code'));
        $bktList = array_values($bucketMap);
        usort($bktList, static fn(array $a, array $b): int => ($order[$a['bucket']] ?? 99) <=> ($order[$b['bucket']] ?? 99));
        $bucketPerf = array_map(static fn(array $ba): array => [
            'bucket' => $ba['bucket'],
            'required_emis' => $ba['required_emis'],
            'case_count' => $ba['case_count'],
            'total_pos' => AllocationEngine::paiseToDecimal($ba['total_pos']),
            'main_paid_pos' => AllocationEngine::paiseToDecimal($ba['main_paid_pos']),
            'main_paid_pct' => self::pctOfPaise($ba['main_paid_pos'], $ba['total_pos']),
            'team_paid_pos' => AllocationEngine::paiseToDecimal($ba['team_paid_pos']),
            'team_paid_pct' => self::pctOfPaise($ba['team_paid_pos'], $ba['total_pos']),
            'main_rollback_pos' => AllocationEngine::paiseToDecimal($ba['main_rb_pos']),
            'main_rollback_pct' => self::pctOfPaise($ba['main_rb_pos'], $ba['total_pos']),
            'team_rollback_pos' => AllocationEngine::paiseToDecimal($ba['team_rb_pos']),
            'team_rollback_pct' => self::pctOfPaise($ba['team_rb_pos'], $ba['total_pos']),
            'total_shortfall' => AllocationEngine::paiseToDecimal($ba['total_short']),
        ], $bktList);

        usort($shortfallRows, static fn(array $a, array $b): int => $b['_sort_short'] <=> $a['_sort_short'] ?: $b['_sort_paid'] <=> $a['_sort_paid']);
        $shortfallRows = array_slice(array_map(static function (array $r): array {
            unset($r['_sort_short'], $r['_sort_paid']);
            return $r;
        }, $shortfallRows), 0, 100);

        $callersByCase = [];
        $ohCountByCase = [];
        if ($cases !== []) {
            $cfCallerStmt = $pdo->prepare('SELECT DISTINCT case_id, user_id FROM case_feedback WHERE organization_id = :org_id');
            $cfCallerStmt->execute([':org_id' => $orgId]);
            foreach ($cfCallerStmt->fetchAll() as $fr) {
                $callersByCase[(int)$fr['case_id']][(int)$fr['user_id']] = true;
            }
            $ohCntStmt = $pdo->prepare('SELECT case_id, COUNT(*) AS cnt FROM case_ownership_history WHERE organization_id = :org_id GROUP BY case_id');
            $ohCntStmt->execute([':org_id' => $orgId]);
            foreach ($ohCntStmt->fetchAll() as $ohr) {
                $ohCountByCase[(int)$ohr['case_id']] = (int)$ohr['cnt'];
            }
        }

        $cityPipeMap = [];
        foreach ($cases as $c) {
            $cid = (int)$c['id'];
            $cityKey = (string)($c['city'] ?: 'Unknown');
            if (!isset($cityPipeMap[$cityKey])) {
                $cityPipeMap[$cityKey] = [
                    'city' => $cityKey,
                    'total_cases' => 0,
                    'total_pos' => 0,
                    'assigned_cases' => 0,
                    'assigned_pos' => 0,
                    'unassigned_cases' => 0,
                    'unassigned_pos' => 0,
                    'ready_pool_cases' => 0,
                    'ready_pool_pos' => 0,
                    'switched_call_cases' => 0,
                    'execs' => [],
                ];
            }
            $posP = AllocationEngine::toPaise((string)$c['principal_outstanding']);
            $callersCnt = isset($callersByCase[$cid]) ? count($callersByCase[$cid]) : 0;
            $ohCnt = $ohCountByCase[$cid] ?? 0;
            $firstCallOwner = $c['first_call_owner_id'] !== null ? (int)$c['first_call_owner_id'] : null;
            $currOwnerId = $c['current_owner_id'] !== null ? (int)$c['current_owner_id'] : null;
            $isSwitched = ($callersCnt > 1)
                || ($firstCallOwner !== null && $currOwnerId !== null && $firstCallOwner !== $currOwnerId)
                || ($ohCnt >= 2 && $callersCnt >= 1);

            $cityPipeMap[$cityKey]['total_cases']++;
            $cityPipeMap[$cityKey]['total_pos'] += $posP;
            if ($isSwitched) {
                $cityPipeMap[$cityKey]['switched_call_cases']++;
            }

            if ($currOwnerId !== null) {
                $cityPipeMap[$cityKey]['assigned_cases']++;
                $cityPipeMap[$cityKey]['assigned_pos'] += $posP;
                if (!isset($cityPipeMap[$cityKey]['execs'][$currOwnerId])) {
                    $cityPipeMap[$cityKey]['execs'][$currOwnerId] = [
                        'user_id' => $currOwnerId,
                        'full_name' => (string)($c['owner_name'] ?? "User #{$currOwnerId}"),
                        'employee_code' => (string)($c['owner_code'] ?? ''),
                        'role' => (string)($c['owner_role'] ?? 'EMPLOYEE'),
                        'case_count' => 0,
                        'pos' => 0,
                        'first_call_cases' => 0,
                        'switched_call_cases' => 0,
                    ];
                }
                $cityPipeMap[$cityKey]['execs'][$currOwnerId]['case_count']++;
                $cityPipeMap[$cityKey]['execs'][$currOwnerId]['pos'] += $posP;
                if ($firstCallOwner === $currOwnerId) {
                    $cityPipeMap[$cityKey]['execs'][$currOwnerId]['first_call_cases']++;
                } elseif ($firstCallOwner !== null && $firstCallOwner !== $currOwnerId) {
                    $cityPipeMap[$cityKey]['execs'][$currOwnerId]['switched_call_cases']++;
                }
            } else {
                $cityPipeMap[$cityKey]['unassigned_cases']++;
                $cityPipeMap[$cityKey]['unassigned_pos'] += $posP;
                if (($c['case_status'] ?? '') === 'READY_TO_ASSIGN') {
                    $cityPipeMap[$cityKey]['ready_pool_cases']++;
                    $cityPipeMap[$cityKey]['ready_pool_pos'] += $posP;
                }
            }
        }

        $cityPipeline = array_map(static function (array $acc): array {
            $execs = array_values($acc['execs']);
            usort($execs, static fn(array $a, array $b): int => $b['case_count'] <=> $a['case_count']);
            $execsFormatted = array_map(static fn(array $ex): array => [
                'user_id' => $ex['user_id'],
                'full_name' => $ex['full_name'],
                'employee_code' => $ex['employee_code'],
                'role' => $ex['role'],
                'case_count' => $ex['case_count'],
                'pos' => AllocationEngine::paiseToDecimal($ex['pos']),
                'first_call_cases' => $ex['first_call_cases'],
                'switched_call_cases' => $ex['switched_call_cases'],
            ], $execs);

            return [
                'city' => $acc['city'],
                'total_cases' => $acc['total_cases'],
                'total_pos' => AllocationEngine::paiseToDecimal($acc['total_pos']),
                'assigned_cases' => $acc['assigned_cases'],
                'assigned_pos' => AllocationEngine::paiseToDecimal($acc['assigned_pos']),
                'unassigned_cases' => $acc['unassigned_cases'],
                'unassigned_pos' => AllocationEngine::paiseToDecimal($acc['unassigned_pos']),
                'ready_pool_cases' => $acc['ready_pool_cases'],
                'ready_pool_pos' => AllocationEngine::paiseToDecimal($acc['ready_pool_pos']),
                'switched_call_cases' => $acc['switched_call_cases'],
                'executives' => $execsFormatted,
            ];
        }, array_values($cityPipeMap));
        usort($cityPipeline, static function (array $a, array $b): int {
            if ($b['total_cases'] !== $a['total_cases']) return $b['total_cases'] <=> $a['total_cases'];
            return strcmp($a['city'], $b['city']);
        });

        return [
            'banking_summary' => [
                'total_cases' => count($cases),
                'total_pos' => AllocationEngine::paiseToDecimal($totPos),
                'total_emi_demand' => AllocationEngine::paiseToDecimal($totEmi),
                'total_bcc_pending' => AllocationEngine::paiseToDecimal($totBcc),
                'total_penal_pending' => AllocationEngine::paiseToDecimal($totPenal),
                'total_approx_foreclosure' => AllocationEngine::paiseToDecimal($totFc),
                'dac_collection' => AllocationEngine::paiseToDecimal($totDac),
                'ecs_collection' => AllocationEngine::paiseToDecimal($totEcs),
                'special_collection' => AllocationEngine::paiseToDecimal($totSpl),
                'total_paid_collection' => AllocationEngine::paiseToDecimal($totPaidAll),
                'total_remaining_pos' => AllocationEngine::paiseToDecimal($totRemPos),
                'total_remaining_foreclosure' => AllocationEngine::paiseToDecimal($totRemFc),
                'total_emis_sum' => AllocationEngine::paiseToDecimal($totEmisH),
                'main_paid_cases' => $mainPaidCases,
                'main_paid_pos' => AllocationEngine::paiseToDecimal($mainPaidPos),
                'main_paid_pct' => self::pctOfPaise($mainPaidPos, $totPos),
                'team_paid_cases' => $teamPaidCases,
                'team_paid_pos' => AllocationEngine::paiseToDecimal($teamPaidPos),
                'team_paid_pct' => self::pctOfPaise($teamPaidPos, $totPos),
                'main_rollback_cases' => $mainRbCases,
                'main_rollback_pos' => AllocationEngine::paiseToDecimal($mainRbPos),
                'main_rollback_pct' => self::pctOfPaise($mainRbPos, $totPos),
                'team_rollback_cases' => $teamRbCases,
                'team_rollback_pos' => AllocationEngine::paiseToDecimal($teamRbPos),
                'team_rollback_pct' => self::pctOfPaise($teamRbPos, $totPos),
                'emi_1_short_total' => AllocationEngine::paiseToDecimal($s1Tot),
                'emi_2_short_total' => AllocationEngine::paiseToDecimal($s2Tot),
                'emi_3_short_total' => AllocationEngine::paiseToDecimal($s3Tot),
                'emi_4_short_total' => AllocationEngine::paiseToDecimal($s4Tot),
                'emi_5_short_total' => AllocationEngine::paiseToDecimal($s5Tot),
                'total_shortfall' => AllocationEngine::paiseToDecimal($totShort),
                'shortfall_cases_count' => $shortCasesCnt,
                'target_evaluations' => self::evaluateTargets($activeTargets, $totPos, $mainPaidPos, $teamPaidPos),
            ],
            'active_targets' => $activeTargets,
            'city_performance' => $cityPerf,
            'city_pipeline' => $cityPipeline,
            'team_performance' => $teamPerf,
            'bucket_performance' => $bucketPerf,
            'shortfall_cases' => $shortfallRows,
            'feedback_analytics' => self::computeFeedbackAnalytics($cases),
        ];
    }

    public static function computeFeedbackAnalytics(array $cases): array
    {
        $totalPosP = 0;
        $calledCases = 0;
        $neverCalledCases = 0;
        $neverCalledPosP = 0;
        $contactableCases = 0;
        $ptpCases = 0;
        $ptpPosP = 0;
        $unreachableCases = 0;
        $unreachablePosP = 0;
        $holdCases = 0;
        $releaseTaggedCases = 0;
        $paidTaggedCases = 0;
        $refVerifiedOnUnreachable = 0;

        $makeAcc = static fn(string $key, string $label, string $drill): array => [
            'category_key' => $key,
            'label' => $label,
            'case_count' => 0,
            'total_pos' => 0,
            'paid_cases' => 0,
            'paid_pos' => 0,
            'unpaid_cases' => 0,
            'unpaid_pos' => 0,
            'drill_params' => $drill,
        ];

        $mainMap = [];
        foreach (FeedbackTaxonomy::STANDARD_FEEDBACK_OPTIONS as $opt) {
            $mainMap[$opt] = $makeAcc($opt, $opt, 'standard_feedback=' . rawurlencode($opt));
        }
        $mainMap['NO_FEEDBACK'] = $makeAcc('NO_FEEDBACK', 'Never Called / No Feedback', 'standard_feedback=NO_FEEDBACK');

        $ref1Map = [];
        foreach (FeedbackTaxonomy::STANDARD_FEEDBACK_OPTIONS as $opt) {
            $ref1Map[$opt] = $makeAcc($opt, $opt, 'ref1_standard_feedback=' . rawurlencode($opt));
        }
        $ref1Map['NO_REF1_FEEDBACK'] = $makeAcc('NO_REF1_FEEDBACK', 'No REF 1 Feedback Logged', 'ref1_standard_feedback=NO_FEEDBACK');

        $ref2Map = [];
        foreach (FeedbackTaxonomy::STANDARD_FEEDBACK_OPTIONS as $opt) {
            $ref2Map[$opt] = $makeAcc($opt, $opt, 'ref2_standard_feedback=' . rawurlencode($opt));
        }
        $ref2Map['NO_REF2_FEEDBACK'] = $makeAcc('NO_REF2_FEEDBACK', 'No REF 2 Feedback Logged', 'ref2_standard_feedback=NO_FEEDBACK');

        $ncMap = [];
        foreach (FeedbackTaxonomy::NON_CONTACTABLE_REASONS as $r) {
            $ncMap[$r] = $makeAcc($r, $r, 'non_contactable_reason=' . rawurlencode($r));
        }

        $typeMap = [];
        foreach (FeedbackTaxonomy::FEEDBACK_TYPE_OPTIONS as $t) {
            $typeMap[$t] = $makeAcc($t, $t, 'feedback_type=' . rawurlencode($t));
        }
        $typeMap['UNTAGGED'] = $makeAcc('UNTAGGED', 'Untagged / No Feedback', 'standard_feedback=NO_FEEDBACK');

        $availMap = [];
        foreach (FeedbackTaxonomy::AVAILABILITY_OPTIONS as $a) {
            $availMap[$a] = $makeAcc($a, $a, 'availability=' . rawurlencode($a));
        }
        $availMap['NOT_CALLED'] = $makeAcc('NOT_CALLED', 'Not Called Yet', 'standard_feedback=NO_FEEDBACK');

        $addTo = static function (array &$map, string $key, int $posP, bool $isPaid): void {
            if (!isset($map[$key])) {
                return;
            }
            $map[$key]['case_count']++;
            $map[$key]['total_pos'] += $posP;
            if ($isPaid) {
                $map[$key]['paid_cases']++;
                $map[$key]['paid_pos'] += $posP;
            } else {
                $map[$key]['unpaid_cases']++;
                $map[$key]['unpaid_pos'] += $posP;
            }
        };

        foreach ($cases as $c) {
            $posP = AllocationEngine::toPaise((string)$c['principal_outstanding']);
            $isPaid = ((string)($c['case_status'] ?? '') === 'ALREADY_PAID' || (string)($c['settlement_status'] ?? '') === 'CONFIRMED_SETTLED');
            $totalPosP += $posP;

            $mainStd = (string)($c['last_standard_feedback'] ?? '');
            $mainAvail = (string)($c['last_availability'] ?? '');
            $ncReason = (string)($c['last_non_contactable_reason'] ?? '');
            $fbType = (string)($c['last_feedback_type'] ?? '');
            $ref1Std = (string)($c['last_ref1_standard_feedback'] ?? '');
            $ref2Std = (string)($c['last_ref2_standard_feedback'] ?? '');

            if ($mainStd === '' && empty($c['last_feedback_at'])) {
                $neverCalledCases++;
                $neverCalledPosP += $posP;
                $addTo($mainMap, 'NO_FEEDBACK', $posP, $isPaid);
                $addTo($availMap, 'NOT_CALLED', $posP, $isPaid);
                $addTo($typeMap, 'UNTAGGED', $posP, $isPaid);
            } else {
                $calledCases++;
                $addTo($mainMap, isset($mainMap[$mainStd]) ? $mainStd : 'NO_FEEDBACK', $posP, $isPaid);
                $addTo($availMap, isset($availMap[$mainAvail]) ? $mainAvail : 'NOT_CALLED', $posP, $isPaid);
                $addTo($typeMap, isset($typeMap[$fbType]) ? $fbType : 'UNTAGGED', $posP, $isPaid);
            }

            $addTo($ref1Map, isset($ref1Map[$ref1Std]) ? $ref1Std : 'NO_REF1_FEEDBACK', $posP, $isPaid);
            $addTo($ref2Map, isset($ref2Map[$ref2Std]) ? $ref2Std : 'NO_REF2_FEEDBACK', $posP, $isPaid);

            if ($mainAvail === 'Yes' || $mainAvail === 'Third Party') {
                $contactableCases++;
            }
            if ($mainStd === 'PTP' || $mainStd === 'Multiple PTP') {
                $ptpCases++;
                $ptpPosP += $posP;
            }
            if ($mainStd === 'RNR' || $mainStd === 'Non Contactable') {
                $unreachableCases++;
                $unreachablePosP += $posP;
                if ($ref1Std !== '' && $ref2Std !== '') {
                    $refVerifiedOnUnreachable++;
                }
                if ($mainStd === 'Non Contactable' && $ncReason !== '') {
                    $addTo($ncMap, $ncReason, $posP, $isPaid);
                }
            }
            if ($fbType === 'Hold') $holdCases++;
            elseif ($fbType === 'Release') $releaseTaggedCases++;
            elseif ($fbType === 'Paid') $paidTaggedCases++;
        }

        $totalCount = count($cases);
        $denCount = max(1, $totalCount);

        $comboMap = [
            'ALL_3_UNREACHABLE' => $makeAcc('ALL_3_UNREACHABLE', 'All 3 Unreachable (Main + REF 1 + REF 2 NC/No)', 'reachability_combo=ALL_3_UNREACHABLE'),
            'MAIN_NC_REF_REACHABLE' => $makeAcc('MAIN_NC_REF_REACHABLE', 'Main Unreachable · REF 1 or REF 2 Reachable', 'reachability_combo=MAIN_NC_REF_REACHABLE'),
            'MAIN_NC_REF_PENDING' => $makeAcc('MAIN_NC_REF_PENDING', 'Main Unreachable · REF Partial / Pending', 'reachability_combo=MAIN_NC_REF_PENDING'),
            'MAIN_REACHABLE' => $makeAcc('MAIN_REACHABLE', 'Main Contactable / Disputed', 'reachability_combo=MAIN_REACHABLE'),
            'NEVER_CALLED' => $makeAcc('NEVER_CALLED', 'Never Called (All 3 Pending)', 'reachability_combo=NEVER_CALLED'),
        ];
        $all3UnreachableCases = 0;
        $all3UnreachablePosP = 0;
        $mainNcRefReachableCases = 0;
        $mainNcRefReachablePosP = 0;

        foreach ($cases as $c) {
            $posP = AllocationEngine::toPaise((string)$c['principal_outstanding']);
            $isPaid = ((string)($c['case_status'] ?? '') === 'ALREADY_PAID' || (string)($c['settlement_status'] ?? '') === 'CONFIRMED_SETTLED');
            $combo = self::classifyCaseReachability($c);
            $addTo($comboMap, $combo, $posP, $isPaid);
            if ($combo === 'ALL_3_UNREACHABLE') {
                $all3UnreachableCases++;
                $all3UnreachablePosP += $posP;
            } elseif ($combo === 'MAIN_NC_REF_REACHABLE') {
                $mainNcRefReachableCases++;
                $mainNcRefReachablePosP += $posP;
            }
        }

        $formatList = static function (array $map, bool $keepZero) use ($denCount, $totalPosP): array {
            $out = [];
            foreach ($map as $r) {
                if (!$keepZero && $r['case_count'] <= 0) {
                    continue;
                }
                $out[] = [
                    'category_key' => $r['category_key'],
                    'label' => $r['label'],
                    'case_count' => $r['case_count'],
                    'case_pct' => self::pctOfPaise($r['case_count'], $denCount),
                    'total_pos' => AllocationEngine::paiseToDecimal($r['total_pos']),
                    'pos_pct' => self::pctOfPaise($r['total_pos'], $totalPosP),
                    'paid_cases' => $r['paid_cases'],
                    'paid_pos' => AllocationEngine::paiseToDecimal($r['paid_pos']),
                    'unpaid_cases' => $r['unpaid_cases'],
                    'unpaid_pos' => AllocationEngine::paiseToDecimal($r['unpaid_pos']),
                    'drill_params' => $r['drill_params'],
                ];
            }
            usort($out, static function (array $a, array $b): int {
                if ($b['case_count'] !== $a['case_count']) {
                    return $b['case_count'] <=> $a['case_count'];
                }
                return AllocationEngine::toPaise($b['total_pos']) <=> AllocationEngine::toPaise($a['total_pos']);
            });
            return $out;
        };

        return [
            'total_filtered_cases' => $totalCount,
            'total_filtered_pos' => AllocationEngine::paiseToDecimal($totalPosP),
            'called_cases' => $calledCases,
            'never_called_cases' => $neverCalledCases,
            'never_called_pos' => AllocationEngine::paiseToDecimal($neverCalledPosP),
            'contactable_cases' => $contactableCases,
            'ptp_pipeline_cases' => $ptpCases,
            'ptp_pipeline_pos' => AllocationEngine::paiseToDecimal($ptpPosP),
            'unreachable_cases' => $unreachableCases,
            'unreachable_pos' => AllocationEngine::paiseToDecimal($unreachablePosP),
            'hold_cases' => $holdCases,
            'release_tagged_cases' => $releaseTaggedCases,
            'paid_tagged_cases' => $paidTaggedCases,
            'ref_verified_on_unreachable' => $refVerifiedOnUnreachable,
            'all_3_unreachable_cases' => $all3UnreachableCases,
            'all_3_unreachable_pos' => AllocationEngine::paiseToDecimal($all3UnreachablePosP),
            'main_nc_ref_reachable_cases' => $mainNcRefReachableCases,
            'main_nc_ref_reachable_pos' => AllocationEngine::paiseToDecimal($mainNcRefReachablePosP),
            'by_main_standard' => $formatList($mainMap, false),
            'by_ref1_standard' => $formatList($ref1Map, false),
            'by_ref2_standard' => $formatList($ref2Map, false),
            'by_non_contactable_reason' => $formatList($ncMap, true),
            'by_feedback_type' => $formatList($typeMap, true),
            'by_availability' => $formatList($availMap, true),
            'by_reachability_combo' => $formatList($comboMap, true),
        ];
    }

    public static function isContactSlotUnreachable(?string $avail, ?string $stdFb): bool
    {
        return $avail === 'No' || $stdFb === 'RNR' || $stdFb === 'Non Contactable';
    }

    public static function isContactSlotReachable(?string $avail, ?string $stdFb): bool
    {
        if ($avail === 'Yes' || $avail === 'Third Party') {
            return true;
        }
        return ($avail === null || $avail === '') && ($stdFb !== null && $stdFb !== '') && $stdFb !== 'RNR' && $stdFb !== 'Non Contactable';
    }

    public static function classifyCaseReachability(array $c): string
    {
        $mainStd = $c['last_standard_feedback'] ?? null;
        if (($mainStd === null || $mainStd === '') && empty($c['last_feedback_at'])) {
            return 'NEVER_CALLED';
        }
        $mainAvail = $c['last_availability'] ?? null;
        if (!self::isContactSlotUnreachable($mainAvail !== null ? (string)$mainAvail : null, $mainStd !== null ? (string)$mainStd : null)) {
            return 'MAIN_REACHABLE';
        }
        $r1Avail = isset($c['last_ref1_availability']) ? (string)$c['last_ref1_availability'] : null;
        $r1Std = isset($c['last_ref1_standard_feedback']) ? (string)$c['last_ref1_standard_feedback'] : null;
        $r2Avail = isset($c['last_ref2_availability']) ? (string)$c['last_ref2_availability'] : null;
        $r2Std = isset($c['last_ref2_standard_feedback']) ? (string)$c['last_ref2_standard_feedback'] : null;

        if (self::isContactSlotUnreachable($r1Avail, $r1Std) && self::isContactSlotUnreachable($r2Avail, $r2Std)) {
            return 'ALL_3_UNREACHABLE';
        }
        if (self::isContactSlotReachable($r1Avail, $r1Std) || self::isContactSlotReachable($r2Avail, $r2Std)) {
            return 'MAIN_NC_REF_REACHABLE';
        }
        return 'MAIN_NC_REF_PENDING';
    }

    public static function computeEmployeeMetrics(PDO $pdo, int $orgId, int $userId, array $authorizedClientIds): array
    {
        if ($authorizedClientIds === []) {
            return [
                'team_paid_cases' => 0, 'team_paid_pos' => '0.00', 'team_paid_pct' => '0.00',
                'team_rollback_cases' => 0, 'team_rollback_pos' => '0.00', 'team_rollback_pct' => '0.00',
                'full_emis_total' => 0, 'total_emis_sum' => '0.00', 'shortfall_total' => '0.00',
            ];
        }
        $idsSql = implode(',', array_map('intval', $authorizedClientIds));
        $cStmt = $pdo->prepare(
            "SELECT id, client_id, bucket, emi_amount, principal_outstanding, approximate_foreclosure_amount, settlement_status, zero_credit_excluded
             FROM cases
             WHERE organization_id = :org_id AND client_id IN ({$idsSql})
               AND current_owner_id = :uid AND case_status IN ('ACTIVE','RELEASE_REQUESTED','ALREADY_PAID')"
        );
        $cStmt->execute([':org_id' => $orgId, ':uid' => $userId]);
        $cases = $cStmt->fetchAll();

        $pStmt = $pdo->prepare(
            "SELECT case_id, payment_type, amount, decision_status
             FROM payment_transactions
             WHERE organization_id = :org_id AND decision_status = 'PAID'
               AND case_id IN (SELECT id FROM cases WHERE organization_id = :org_id2 AND current_owner_id = :uid)"
        );
        $pStmt->execute([':org_id' => $orgId, ':org_id2' => $orgId, ':uid' => $userId]);
        $txByCase = [];
        foreach ($pStmt->fetchAll() as $pt) {
            $txByCase[(int)$pt['case_id']][] = $pt;
        }

        $rulesIndex = self::loadRulesIndex($pdo, $orgId);
        $teamPaidCases = 0;
        $teamPaidPos = 0;
        $teamRbCases = 0;
        $teamRbPos = 0;
        $teamTotPos = 0;
        $fullEmis = 0;
        $totalEmisH = 0;
        $shortTot = 0;

        foreach ($cases as $c) {
            $posP = AllocationEngine::toPaise((string)$c['principal_outstanding']);
            $teamTotPos += $posP;
            $eval = self::evaluateCase($c, $txByCase[(int)$c['id']] ?? [], $rulesIndex);
            $fullEmis += $eval['full_emis_paid'];
            $totalEmisH += AllocationEngine::toPaise($eval['total_emis']);
            $shortTot += AllocationEngine::toPaise($eval['total_next_shortfall']);
            if ($eval['qualifies_team_paid']) { $teamPaidCases++; $teamPaidPos += $posP; }
            if ($eval['qualifies_team_rollback']) { $teamRbCases++; $teamRbPos += $posP; }
        }

        return [
            'team_paid_cases' => $teamPaidCases,
            'team_paid_pos' => AllocationEngine::paiseToDecimal($teamPaidPos),
            'team_paid_pct' => self::pctOfPaise($teamPaidPos, $teamTotPos),
            'team_rollback_cases' => $teamRbCases,
            'team_rollback_pos' => AllocationEngine::paiseToDecimal($teamRbPos),
            'team_rollback_pct' => self::pctOfPaise($teamRbPos, $teamTotPos),
            'full_emis_total' => $fullEmis,
            'total_emis_sum' => AllocationEngine::paiseToDecimal($totalEmisH),
            'shortfall_total' => AllocationEngine::paiseToDecimal($shortTot),
        ];
    }

    public static function computeCallingScorecardsBatch(PDO $pdo, int $orgId, array $scopedCaseIds = [], ?int $onlyUserId = null): array
    {
        $istToday = (new \DateTimeImmutable('now', new \DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
        $where = ['organization_id = :org_id'];
        $params = [':org_id' => $orgId];
        if ($onlyUserId !== null) {
            $where[] = 'user_id = :uid';
            $params[':uid'] = $onlyUserId;
        }
        $fStmt = $pdo->prepare(
            'SELECT case_id, user_id, availability, standard_feedback, created_at
             FROM case_feedback
             WHERE ' . implode(' AND ', $where)
        );
        $fStmt->execute($params);
        $caseIdAllow = $scopedCaseIds !== [] ? array_flip(array_map('intval', $scopedCaseIds)) : null;

        $byUser = [];
        $ptpCasesByUser = [];
        foreach ($fStmt->fetchAll() as $f) {
            $cid = (int)$f['case_id'];
            if ($caseIdAllow !== null && !isset($caseIdAllow[$cid])) continue;
            $uid = (int)$f['user_id'];
            if (!isset($byUser[$uid])) {
                $byUser[$uid] = [
                    'calls_logged' => 0,
                    'calls_today_ist' => 0,
                    'contactable_calls' => 0,
                    'rnr_nc_calls' => 0,
                ];
            }
            $byUser[$uid]['calls_logged']++;
            $dt = (new \DateTimeImmutable((string)$f['created_at'], new \DateTimeZone('UTC')))
                ->setTimezone(new \DateTimeZone('Asia/Kolkata'))
                ->format('Y-m-d');
            if ($dt === $istToday) $byUser[$uid]['calls_today_ist']++;
            if ($f['availability'] === 'Yes' || $f['availability'] === 'Third Party') {
                $byUser[$uid]['contactable_calls']++;
            }
            if ($f['standard_feedback'] === 'RNR' || $f['standard_feedback'] === 'Non Contactable') {
                $byUser[$uid]['rnr_nc_calls']++;
            }
            if ($f['standard_feedback'] === 'PTP' || $f['standard_feedback'] === 'Multiple PTP') {
                $ptpCasesByUser[$uid][$cid] = true;
            }
        }

        $paidCasesByOwner = [];
        $pStmt = $pdo->prepare(
            "SELECT DISTINCT attributed_owner_id, case_id FROM payment_transactions
             WHERE organization_id = :org_id AND decision_status = 'PAID' AND attributed_owner_id IS NOT NULL"
        );
        $pStmt->execute([':org_id' => $orgId]);
        foreach ($pStmt->fetchAll() as $pr) {
            $paidCasesByOwner[(int)$pr['attributed_owner_id']][(int)$pr['case_id']] = true;
        }

        $fuWhere = ["c.organization_id = :org_id", "c.current_owner_id IS NOT NULL", "c.case_status IN ('ACTIVE','RELEASE_REQUESTED')"];
        $fuParams = [':org_id' => $orgId];
        if ($onlyUserId !== null) {
            $fuWhere[] = 'c.current_owner_id = :fuid';
            $fuParams[':fuid'] = $onlyUserId;
        }
        $fuStmt = $pdo->prepare(
            "SELECT c.id AS case_id, c.current_owner_id,
                    (SELECT cf.next_follow_up_at FROM case_feedback cf WHERE cf.case_id = c.id ORDER BY cf.created_at DESC, cf.id DESC LIMIT 1) AS next_follow_up_at
             FROM cases c
             WHERE " . implode(' AND ', $fuWhere)
        );
        $fuStmt->execute($fuParams);
        $followCounts = [];
        foreach ($fuStmt->fetchAll() as $fr) {
            $uid = (int)$fr['current_owner_id'];
            if (empty($fr['next_follow_up_at'])) continue;
            if ($caseIdAllow !== null && !isset($caseIdAllow[(int)$fr['case_id']])) continue;
            $fDate = (new \DateTimeImmutable((string)$fr['next_follow_up_at'], new \DateTimeZone('UTC')))
                ->setTimezone(new \DateTimeZone('Asia/Kolkata'))
                ->format('Y-m-d');
            if (!isset($followCounts[$uid])) $followCounts[$uid] = ['overdue' => 0, 'today' => 0, 'upcoming' => 0];
            if ($fDate < $istToday) $followCounts[$uid]['overdue']++;
            elseif ($fDate === $istToday) $followCounts[$uid]['today']++;
            else $followCounts[$uid]['upcoming']++;
        }

        $out = [];
        $allUids = array_unique(array_merge(array_keys($byUser), array_keys($followCounts)));
        foreach ($allUids as $uid) {
            $uStats = $byUser[$uid] ?? ['calls_logged' => 0, 'calls_today_ist' => 0, 'contactable_calls' => 0, 'rnr_nc_calls' => 0];
            $ptpCases = array_keys($ptpCasesByUser[$uid] ?? []);
            $ptpsLogged = count($ptpCases);
            $ptpsConv = 0;
            foreach ($ptpCases as $cid) {
                if (isset($paidCasesByOwner[$uid][$cid])) $ptpsConv++;
            }
            $totalCalls = $uStats['calls_logged'];
            $fu = $followCounts[$uid] ?? ['overdue' => 0, 'today' => 0, 'upcoming' => 0];
            $out[$uid] = [
                'calls_logged' => $totalCalls,
                'calls_today_ist' => $uStats['calls_today_ist'],
                'contactable_calls' => $uStats['contactable_calls'],
                'contactable_pct' => $totalCalls > 0 ? number_format(($uStats['contactable_calls'] / $totalCalls) * 100, 2, '.', '') : '0.00',
                'rnr_nc_calls' => $uStats['rnr_nc_calls'],
                'ptps_logged' => $ptpsLogged,
                'ptps_converted' => $ptpsConv,
                'ptp_conversion_pct' => $ptpsLogged > 0 ? number_format(($ptpsConv / $ptpsLogged) * 100, 2, '.', '') : '0.00',
                'overdue_followups' => $fu['overdue'],
                'due_today_followups' => $fu['today'],
                'upcoming_followups' => $fu['upcoming'],
            ];
        }
        return $out;
    }

    public const CITY_TO_STATE_MAP = [
        'indore' => 'Madhya Pradesh',
        'bhopal' => 'Madhya Pradesh',
        'ujjain' => 'Madhya Pradesh',
        'jabalpur' => 'Madhya Pradesh',
        'gwalior' => 'Madhya Pradesh',
        'dewas' => 'Madhya Pradesh',
        'ratlam' => 'Madhya Pradesh',
        'sagar' => 'Madhya Pradesh',
        'satna' => 'Madhya Pradesh',
        'rewa' => 'Madhya Pradesh',
        'jaipur' => 'Rajasthan',
        'udaipur' => 'Rajasthan',
        'jodhpur' => 'Rajasthan',
        'kota' => 'Rajasthan',
        'ajmer' => 'Rajasthan',
        'bikaner' => 'Rajasthan',
        'mumbai' => 'Maharashtra',
        'pune' => 'Maharashtra',
        'nagpur' => 'Maharashtra',
        'nashik' => 'Maharashtra',
        'thane' => 'Maharashtra',
        'aurangabad' => 'Maharashtra',
        'ahmedabad' => 'Gujarat',
        'surat' => 'Gujarat',
        'vadodara' => 'Gujarat',
        'rajkot' => 'Gujarat',
        'delhi' => 'Delhi',
        'new delhi' => 'Delhi',
        'noida' => 'Uttar Pradesh',
        'lucknow' => 'Uttar Pradesh',
        'kanpur' => 'Uttar Pradesh',
        'agra' => 'Uttar Pradesh',
        'varanasi' => 'Uttar Pradesh',
        'meerut' => 'Uttar Pradesh',
        'ghaziabad' => 'Uttar Pradesh',
        'gurugram' => 'Haryana',
        'faridabad' => 'Haryana',
        'chandigarh' => 'Chandigarh',
        'ludhiana' => 'Punjab',
        'amritsar' => 'Punjab',
        'jalandhar' => 'Punjab',
        'bengaluru' => 'Karnataka',
        'bangalore' => 'Karnataka',
        'mysuru' => 'Karnataka',
        'hyderabad' => 'Telangana',
        'chennai' => 'Tamil Nadu',
        'coimbatore' => 'Tamil Nadu',
        'kolkata' => 'West Bengal',
        'patna' => 'Bihar',
        'ranchi' => 'Jharkhand',
        'raipur' => 'Chhattisgarh',
        'bhubaneswar' => 'Odisha',
        'kochi' => 'Kerala',
        'visakhapatnam' => 'Andhra Pradesh',
        'dehradun' => 'Uttarakhand',
    ];

    public static function inferStateFromCity(?string $city, ?string $explicitState = null): ?string
    {
        $cleanExplicit = trim((string)($explicitState ?? ''));
        if ($cleanExplicit !== '') {
            return $cleanExplicit;
        }
        $key = strtolower(trim((string)($city ?? '')));
        if ($key === '') {
            return null;
        }
        return self::CITY_TO_STATE_MAP[$key] ?? null;
    }
}
