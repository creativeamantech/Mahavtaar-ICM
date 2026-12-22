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

        $qualifiesMainPaid =
            $fullEmisPaid >= (int)$rule['main_min_emis'] ||
            (!empty($rule['main_allows_pos_clear']) && $isPosCleared) ||
            (!empty($rule['settlement_counts_for_main']) && $isSettled) ||
            (!empty($rule['foreclosure_counts_for_main']) && $isForeclosed);

        $qualifiesTeamPaid =
            $fullEmisPaid >= (int)$rule['team_min_emis'] ||
            (!empty($rule['team_allows_pos_clear']) && $isPosCleared) ||
            (!empty($rule['settlement_counts_for_team']) && $isSettled) ||
            (!empty($rule['foreclosure_counts_for_team']) && $isForeclosed);

        $rbAllowed = !(!empty($rule['rollback_excludes_settlement']) && $isSettled);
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

        // Fetch scoped targets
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
        foreach ($tStmt->fetchAll() as $tr) {
            $tr['id'] = (int)$tr['id'];
            $tr['organization_id'] = (int)$tr['organization_id'];
            $tr['client_id'] = $tr['client_id'] !== null ? (int)$tr['client_id'] : null;
            $tr['is_active'] = (bool)$tr['is_active'];
            $tr['remaining_days'] = self::calcRemainingDaysIst((string)$tr['end_date']);
            $activeTargets[] = $tr;
        }

        // Fetch scoped unique cases
        $cStmt = $pdo->prepare(
            "SELECT c.id, c.client_id, c.agreement_id, c.customer_name, c.city, c.bucket,
                    c.emi_amount, c.principal_outstanding, c.bcc_pending, c.penal_pending,
                    c.approximate_foreclosure_amount, c.current_owner_id, c.settlement_status,
                    u.full_name AS owner_name, u.employee_code AS owner_code, u.city AS owner_city
             FROM cases c
             LEFT JOIN users u ON u.id = c.current_owner_id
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

            $cityKey = (string)($c['city'] ?: 'Unknown');
            if (!isset($cityMap[$cityKey])) {
                $cityMap[$cityKey] = [
                    'city' => $cityKey, 'case_count' => 0, 'total_pos' => 0, 'total_fc' => 0,
                    'dac' => 0, 'ecs' => 0, 'spl' => 0, 'total_paid' => 0, 'rem_pos' => 0, 'rem_fc' => 0, 'total_emis_h' => 0,
                    'main_paid_cases' => 0, 'main_paid_pos' => 0, 'team_paid_cases' => 0, 'team_paid_pos' => 0,
                    'main_rb_cases' => 0, 'main_rb_pos' => 0, 'team_rb_cases' => 0, 'team_rb_pos' => 0,
                    's1' => 0, 's2' => 0, 's3' => 0, 's4' => 0, 's5' => 0,
                ];
            }
            $cityMap[$cityKey]['case_count']++;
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
                    $execMap[$oid] = [
                        'executive_id' => $oid,
                        'executive_name' => (string)($c['owner_name'] ?: "User #{$oid}"),
                        'employee_code' => (string)($c['owner_code'] ?: ''),
                        'city' => $c['owner_city'] ?? null,
                        'case_count' => 0, 'total_pos' => 0, 'dac' => 0, 'ecs' => 0, 'spl' => 0,
                        'total_paid' => 0, 'rem_pos' => 0, 'rem_fc' => 0, 'total_emis_h' => 0,
                        'full_emis_count' => 0, 'team_paid_cases' => 0, 'team_paid_pos' => 0,
                        'team_rb_cases' => 0, 'team_rb_pos' => 0,
                        's1' => 0, 's2' => 0, 's3' => 0, 's4' => 0, 's5' => 0,
                    ];
                }
                $execMap[$oid]['case_count']++;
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
            $cityPerf[] = [
                'priority_rank' => $idx + 1,
                'city' => $ca['city'],
                'case_count' => $ca['case_count'],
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
            ];
        }

        $execList = array_values($execMap);
        usort($execList, static fn(array $a, array $b): int => $b['team_paid_pos'] <=> $a['team_paid_pos'] ?: $b['case_count'] <=> $a['case_count']);
        $teamPerf = array_map(static fn(array $ea): array => [
            'executive_id' => $ea['executive_id'],
            'executive_name' => $ea['executive_name'],
            'employee_code' => $ea['employee_code'],
            'city' => $ea['city'],
            'case_count' => $ea['case_count'],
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
        ], $execList);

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
            'team_performance' => $teamPerf,
            'bucket_performance' => $bucketPerf,
            'shortfall_cases' => $shortfallRows,
        ];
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
            "SELECT id, client_id, bucket, emi_amount, principal_outstanding, approximate_foreclosure_amount, settlement_status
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
}
