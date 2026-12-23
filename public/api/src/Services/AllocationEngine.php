<?php
declare(strict_types=1);

namespace Mahavtaar\Services;

final class AllocationEngine
{
    public const VALID_METHODS = [
        'EQUAL',
        'ROUND_ROBIN',
        'ABC_RATIO',
        'LOWER_MIDDLE_UPPER',
        'POS_BALANCED',
        'WEIGHTED',
        'RANDOM_SHUFFLE',
        'BUCKET_WISE',
        'CITY_WISE',
        'CAPACITY_BASED',
        'CUSTOM',
        'HYBRID',
    ];

    public static function toPaise(string|int|float $amount): int
    {
        $clean = str_replace(',', '', trim((string)$amount));
        if ($clean === '' || !is_numeric($clean)) {
            return 0;
        }
        $neg = str_starts_with($clean, '-');
        $abs = $neg ? substr($clean, 1) : $clean;
        $parts = explode('.', $abs, 2);
        $whole = (int)($parts[0] === '' ? '0' : $parts[0]);
        $frac = str_pad(substr($parts[1] ?? '00', 0, 2), 2, '0', STR_PAD_RIGHT);
        $paise = ($whole * 100) + (int)$frac;
        return $neg ? -$paise : $paise;
    }

    public static function paiseToDecimal(int $paise): string
    {
        $neg = $paise < 0;
        $abs = abs($paise);
        $whole = intdiv($abs, 100);
        $frac = str_pad((string)($abs % 100), 2, '0', STR_PAD_LEFT);
        return ($neg ? '-' : '') . $whole . '.' . $frac;
    }

    private static function resolveHmacSecret(): string
    {
        $env = getenv('APP_HMAC_SECRET');
        if (is_string($env) && strlen($env) >= 32) {
            return $env;
        }
        $storageDir = getenv('PRIVATE_STORAGE_DIR') ?: dirname(__DIR__, 4) . '/storage';
        if (!is_dir($storageDir)) {
            @mkdir($storageDir, 0750, true);
        }
        $keyFile = rtrim($storageDir, '/') . '/.hmac_secret';
        if (is_file($keyFile)) {
            $stored = trim((string)@file_get_contents($keyFile));
            if (strlen($stored) >= 32) {
                return $stored;
            }
        }
        $generated = bin2hex(random_bytes(32));
        @file_put_contents($keyFile, $generated, LOCK_EX);
        @chmod($keyFile, 0600);
        return $generated;
    }

    public static function computePreviewToken(int $batchId, array $cases, array $config): string
    {
        $secret = self::resolveHmacSecret();
        $sortedCases = $cases;
        usort($sortedCases, static fn(array $a, array $b): int => (int)$a['id'] <=> (int)$b['id']);
        $versions = implode(',', array_map(
            static fn(array $c): string => (int)$c['id'] . ':' . (int)$c['row_version'],
            $sortedCases
        ));
        $configHash = hash('sha256', json_encode($config, JSON_UNESCAPED_UNICODE | JSON_SORT_KEYS) ?: '{}');
        return hash_hmac('sha256', $batchId . '|' . $versions . '|' . $configHash, $secret);
    }

    /**
     * Canonical deterministic sort: principal_outstanding DESC, agreement_id ASC.
     */
    public static function sortCasesCanonical(array $cases): array
    {
        usort($cases, static function (array $a, array $b): int {
            $pa = self::toPaise((string)$a['principal_outstanding']);
            $pb = self::toPaise((string)$b['principal_outstanding']);
            if ($pa !== $pb) {
                return $pb <=> $pa;
            }
            return strcmp((string)$a['agreement_id'], (string)$b['agreement_id']);
        });
        return $cases;
    }

    /**
     * Deterministic Fisher-Yates using SHA-256 counter mode from hex seed (Section 33.6).
     */
    public static function seededShuffle(array $items, string $seedHex): array
    {
        $arr = array_values($items);
        $n = count($arr);
        for ($i = $n - 1; $i > 0; $i--) {
            $digest = hash('sha256', $seedHex . ':' . $i, true);
            $uint = unpack('N', substr($digest, 0, 4))[1];
            $j = $uint % ($i + 1);
            $tmp = $arr[$i];
            $arr[$i] = $arr[$j];
            $arr[$j] = $tmp;
        }
        return $arr;
    }

    /**
     * Hamilton largest-remainder share calculation (Section 33.2).
     * @return array<int,int> map user_id => target_count
     */
    public static function hamiltonCounts(int $totalCases, array $execIds, array $sharesByExecId, int $startExecId = 0): array
    {
        $count = count($execIds);
        if ($count === 0 || $totalCases <= 0) {
            return [];
        }
        $ordered = $execIds;
        if ($startExecId > 0) {
            $idx = array_search($startExecId, $ordered, true);
            if ($idx !== false && $idx > 0) {
                $ordered = array_merge(array_slice($ordered, $idx), array_slice($ordered, 0, $idx));
            }
        }

        $sumShare = 0.0;
        foreach ($ordered as $uid) {
            $sumShare += max(0.0, (float)($sharesByExecId[$uid] ?? 0.0));
        }
        if ($sumShare <= 0.0) {
            foreach ($ordered as $uid) {
                $sharesByExecId[$uid] = 1.0;
            }
            $sumShare = (float)$count;
        }

        $alloc = [];
        $remainders = [];
        $used = 0;
        foreach ($ordered as $pos => $uid) {
            $exact = $totalCases * (max(0.0, (float)($sharesByExecId[$uid] ?? 0.0)) / $sumShare);
            $base = (int)floor($exact);
            $alloc[$uid] = $base;
            $used += $base;
            $remainders[] = ['uid' => $uid, 'rem' => $exact - $base, 'rot' => $pos];
        }

        $leftover = $totalCases - $used;
        usort($remainders, static function (array $a, array $b): int {
            if (abs($a['rem'] - $b['rem']) > 1e-9) {
                return $b['rem'] <=> $a['rem'];
            }
            return $a['rot'] <=> $b['rot'];
        });
        for ($i = 0; $i < $leftover; $i++) {
            $alloc[$remainders[$i]['uid']]++;
        }
        return $alloc;
    }

    /**
     * Executes full preview simulation for all 12 methods and returns assignments + metrics.
     */
    public static function simulate(string $method, array $cases, array $executives, array $config): array
    {
        $sortedCases = self::sortCasesCanonical($cases);
        usort($executives, static fn(array $a, array $b): int => (int)$a['id'] <=> (int)$b['id']);

        $allowCapOverride = (bool)($config['allow_capacity_override'] ?? false);
        $allowReassign = (bool)($config['allow_reassign_existing'] ?? false);
        $includeExistingPos = (bool)($config['include_existing_workload'] ?? true);

        // Filter ineligible cases first (locked, settled, already assigned unless allowed)
        $eligibleCases = [];
        $excludedCases = [];
        foreach ($sortedCases as $c) {
            if ($c['case_status'] === 'ALREADY_PAID' || $c['settlement_status'] === 'CONFIRMED_SETTLED') {
                $excludedCases[] = ['case' => $c, 'reason_code' => 'CASE_SETTLED', 'reason' => 'Case is already paid or settled.'];
                continue;
            }
            if ((int)$c['is_locked'] === 1 || $c['case_status'] === 'RESTRICTED') {
                $excludedCases[] = ['case' => $c, 'reason_code' => 'CASE_LOCKED', 'reason' => 'Case is locked/restricted.'];
                continue;
            }
            if ($c['case_status'] === 'RELEASE_REQUESTED') {
                $excludedCases[] = ['case' => $c, 'reason_code' => 'PENDING_RELEASE_REQUEST', 'reason' => 'Case has a pending release request.'];
                continue;
            }
            if (!$allowReassign && $c['current_owner_id'] !== null) {
                $excludedCases[] = ['case' => $c, 'reason_code' => 'CASE_ALREADY_ASSIGNED', 'reason' => 'Case already has an active owner.'];
                continue;
            }
            $eligibleCases[] = $c;
        }

        // Mutable runtime tracker per executive
        $execState = [];
        foreach ($executives as $e) {
            $uid = (int)$e['id'];
            $execState[$uid] = [
                'id' => $uid,
                'full_name' => $e['full_name'],
                'employee_code' => $e['employee_code'],
                'city' => $e['city'],
                'authorized_client_ids' => array_map('intval', $e['authorized_client_ids'] ?? []),
                'eligible_cities' => $config['city_eligibilities'][(string)$uid] ?? ($e['city'] ? [$e['city']] : []),
                'eligible_buckets' => $config['bucket_eligibilities'][(string)$uid] ?? [],
                'current_cases' => (int)($e['active_cases_count'] ?? 0),
                'current_pos_paise' => self::toPaise((string)($e['active_pos'] ?? '0.00')),
                'max_cases' => (int)($e['max_active_cases'] ?? 100),
                'max_pos_paise' => self::toPaise((string)($e['max_active_pos'] ?? '50000000.00')),
                'weight' => (float)($config['weights'][(string)$uid] ?? $e['allocation_weight'] ?? 1.0),
                'new_cases' => 0,
                'new_pos_paise' => 0,
            ];
        }

        $canTake = static function (array $st, array $c, bool $checkCity, bool $checkBucket) use ($allowCapOverride): bool {
            if (!in_array((int)$c['client_id'], $st['authorized_client_ids'], true)) {
                return false;
            }
            if ($checkCity && $st['eligible_cities'] !== [] && !in_array((string)$c['city'], $st['eligible_cities'], true)) {
                return false;
            }
            if ($checkBucket && $st['eligible_buckets'] !== [] && !in_array((string)$c['bucket'], $st['eligible_buckets'], true)) {
                return false;
            }
            if (!$allowCapOverride) {
                $casePos = self::toPaise((string)$c['principal_outstanding']);
                if (($st['current_cases'] + $st['new_cases'] + 1) > $st['max_cases']) {
                    return false;
                }
                if (($st['current_pos_paise'] + $st['new_pos_paise'] + $casePos) > $st['max_pos_paise']) {
                    return false;
                }
            }
            return true;
        };

        $assignCase = static function (array $c, int $uid, ?string $groupLabel = null) use (&$execState): array {
            $pos = self::toPaise((string)$c['principal_outstanding']);
            $execState[$uid]['new_cases']++;
            $execState[$uid]['new_pos_paise'] += $pos;
            return [
                'case' => $c,
                'executive_id' => $uid,
                'group_label' => $groupLabel,
            ];
        };

        $assignments = [];
        $unallocated = [];
        $execIds = array_keys($execState);
        $startExecId = (int)($config['start_executive_id'] ?? 0);
        $seedHex = (string)($config['seed_hex'] ?? bin2hex(random_bytes(16)));

        if ($method === 'RANDOM_SHUFFLE') {
            $pool = self::seededShuffle($eligibleCases, $seedHex);
            $rot = $execIds;
            $idx = 0;
            foreach ($pool as $c) {
                $picked = null;
                for ($step = 0; $step < count($rot); $step++) {
                    $uid = $rot[($idx + $step) % count($rot)];
                    if ($canTake($execState[$uid], $c, false, false)) {
                        $picked = $uid;
                        $idx = ($idx + $step + 1) % count($rot);
                        break;
                    }
                }
                if ($picked !== null) {
                    $assignments[] = $assignCase($c, $picked, null);
                } else {
                    $unallocated[] = ['case' => $c, 'reason_code' => 'CAPACITY_OR_SCOPE_EXHAUSTED', 'reason' => 'No eligible executive with remaining capacity/client scope.'];
                }
            }
        } elseif ($method === 'ROUND_ROBIN' || $method === 'CAPACITY_BASED') {
            $rot = $execIds;
            if ($startExecId > 0) {
                $sIdx = array_search($startExecId, $rot, true);
                if ($sIdx !== false && $sIdx > 0) {
                    $rot = array_merge(array_slice($rot, $sIdx), array_slice($rot, 0, $sIdx));
                }
            }
            $cursor = 0;
            foreach ($eligibleCases as $c) {
                $picked = null;
                if ($method === 'CAPACITY_BASED') {
                    // Pick executive with greatest remaining case headroom (tie-break user_id)
                    $bestUid = null;
                    $bestRem = -1;
                    foreach ($rot as $uid) {
                        if ($canTake($execState[$uid], $c, false, false)) {
                            $rem = $execState[$uid]['max_cases'] - ($execState[$uid]['current_cases'] + $execState[$uid]['new_cases']);
                            if ($rem > $bestRem) {
                                $bestRem = $rem;
                                $bestUid = $uid;
                            }
                        }
                    }
                    $picked = $bestUid;
                } else {
                    for ($step = 0; $step < count($rot); $step++) {
                        $uid = $rot[($cursor + $step) % count($rot)];
                        if ($canTake($execState[$uid], $c, false, false)) {
                            $picked = $uid;
                            $cursor = ($cursor + $step + 1) % count($rot);
                            break;
                        }
                    }
                }
                if ($picked !== null) {
                    $assignments[] = $assignCase($c, $picked, null);
                } else {
                    $unallocated[] = ['case' => $c, 'reason_code' => 'CAPACITY_OR_SCOPE_EXHAUSTED', 'reason' => 'No eligible executive with remaining capacity/client scope.'];
                }
            }
        } elseif ($method === 'POS_BALANCED') {
            foreach ($eligibleCases as $c) {
                $bestUid = null;
                $bestScore = null;
                foreach ($execIds as $uid) {
                    if (!$canTake($execState[$uid], $c, false, false)) {
                        continue;
                    }
                    $st = $execState[$uid];
                    $score = ($includeExistingPos ? $st['current_pos_paise'] : 0) + $st['new_pos_paise'];
                    if ($bestScore === null || $score < $bestScore) {
                        $bestScore = $score;
                        $bestUid = $uid;
                    } elseif ($score === $bestScore && $bestUid !== null) {
                        if (($st['current_cases'] + $st['new_cases']) < ($execState[$bestUid]['current_cases'] + $execState[$bestUid]['new_cases'])) {
                            $bestUid = $uid;
                        }
                    }
                }
                if ($bestUid !== null) {
                    $assignments[] = $assignCase($c, $bestUid, null);
                } else {
                    $unallocated[] = ['case' => $c, 'reason_code' => 'CAPACITY_OR_SCOPE_EXHAUSTED', 'reason' => 'No eligible executive with remaining capacity/client scope.'];
                }
            }
        } elseif ($method === 'LOWER_MIDDLE_UPPER') {
            $metric = (string)($config['lmu_metric'] ?? 'principal_outstanding');
            $mode = (string)($config['lmu_mode'] ?? 'QUANTILE');
            $getMetric = static function (array $c) use ($metric): int {
                if ($metric === 'emi_amount') return self::toPaise((string)$c['emi_amount']);
                if ($metric === 'approximate_foreclosure_amount') return self::toPaise((string)$c['approximate_foreclosure_amount']);
                if ($metric === 'case_age_days') return max(0, (int)floor((time() - strtotime((string)$c['created_at'])) / 86400));
                return self::toPaise((string)$c['principal_outstanding']);
            };
            usort($eligibleCases, static fn(array $a, array $b): int => $getMetric($a) <=> $getMetric($b));
            $n = count($eligibleCases);
            $lowCut = intdiv($n, 3);
            $midCut = $lowCut + intdiv($n - $lowCut, 2);
            $t1 = self::toPaise((string)($config['lmu_threshold_low'] ?? '200000.00'));
            $t2 = self::toPaise((string)($config['lmu_threshold_mid'] ?? '500000.00'));

            $tierTargets = $config['lmu_tier_executives'] ?? [];
            foreach ($eligibleCases as $idx => $c) {
                $val = $getMetric($c);
                if ($mode === 'VALUE_RANGE') {
                    $grp = $val < $t1 ? 'Lower' : ($val < $t2 ? 'Middle' : 'Upper');
                } else {
                    $grp = $idx < $lowCut ? 'Lower' : ($idx < $midCut ? 'Middle' : 'Upper');
                }
                $tierPool = !empty($tierTargets[$grp]) ? array_map('intval', (array)$tierTargets[$grp]) : $execIds;
                $picked = null;
                foreach ($tierPool as $offset => $uid) {
                    $cand = $tierPool[($idx + $offset) % count($tierPool)];
                    if (isset($execState[$cand]) && $canTake($execState[$cand], $c, false, false)) {
                        $picked = $cand;
                        break;
                    }
                }
                if ($picked !== null) {
                    $assignments[] = $assignCase($c, $picked, $grp . ' (' . $metric . ')');
                } else {
                    $unallocated[] = ['case' => $c, 'reason_code' => 'CAPACITY_OR_SCOPE_EXHAUSTED', 'reason' => 'No eligible executive in ' . $grp . ' tier.'];
                }
            }
        } elseif ($method === 'CITY_WISE' || $method === 'BUCKET_WISE' || $method === 'HYBRID') {
            $checkCity = $method === 'CITY_WISE' || ($method === 'HYBRID' && in_array('FILTER_BY_CITY', (array)($config['hybrid_rules'] ?? []), true));
            $balancePos = $method === 'HYBRID' || (($config['within_bucket_mode'] ?? 'POS_BALANCED') === 'POS_BALANCED');
            foreach ($eligibleCases as $i => $c) {
                $candidates = [];
                foreach ($execIds as $uid) {
                    if ($canTake($execState[$uid], $c, $checkCity, false)) {
                        $candidates[] = $uid;
                    }
                }
                if ($candidates === [] && $method === 'CITY_WISE') {
                    $unallocated[] = ['case' => $c, 'reason_code' => 'NO_CITY_ELIGIBLE_EXEC', 'reason' => 'No selected executive mapped to city ' . $c['city'] . '.'];
                    continue;
                }
                if ($candidates === []) {
                    foreach ($execIds as $uid) {
                        if ($canTake($execState[$uid], $c, false, false)) {
                            $candidates[] = $uid;
                        }
                    }
                }
                if ($candidates === []) {
                    $unallocated[] = ['case' => $c, 'reason_code' => 'CAPACITY_OR_SCOPE_EXHAUSTED', 'reason' => 'No eligible executive with remaining capacity.'];
                    continue;
                }
                $picked = $candidates[$i % count($candidates)];
                if ($balancePos) {
                    usort($candidates, static fn(int $a, int $b): int =>
                        ($execState[$a]['current_pos_paise'] + $execState[$a]['new_pos_paise'])
                        <=> ($execState[$b]['current_pos_paise'] + $execState[$b]['new_pos_paise'])
                    );
                    $picked = $candidates[0];
                }
                $assignments[] = $assignCase($c, $picked, $method === 'BUCKET_WISE' ? $c['bucket'] : $c['city']);
            }
        } else {
            // EQUAL, ABC_RATIO, WEIGHTED, CUSTOM (Hamilton share distribution)
            $shares = [];
            foreach ($execIds as $uid) {
                if ($method === 'ABC_RATIO' || $method === 'CUSTOM') {
                    $shares[$uid] = (float)($config['ratios'][(string)$uid] ?? $config['custom_counts'][(string)$uid] ?? 1.0);
                } elseif ($method === 'WEIGHTED') {
                    $shares[$uid] = $execState[$uid]['weight'];
                } else {
                    $shares[$uid] = 1.0;
                }
            }
            $targets = self::hamiltonCounts(count($eligibleCases), $execIds, $shares, $startExecId);
            $rem = $targets;
            foreach ($eligibleCases as $c) {
                $picked = null;
                foreach ($execIds as $uid) {
                    if (($rem[$uid] ?? 0) > 0 && $canTake($execState[$uid], $c, false, false)) {
                        $picked = $uid;
                        $rem[$uid]--;
                        break;
                    }
                }
                if ($picked === null) {
                    foreach ($execIds as $uid) {
                        if ($canTake($execState[$uid], $c, false, false)) {
                            $picked = $uid;
                            break;
                        }
                    }
                }
                if ($picked !== null) {
                    $assignments[] = $assignCase($c, $picked, null);
                } else {
                    $unallocated[] = ['case' => $c, 'reason_code' => 'CAPACITY_OR_SCOPE_EXHAUSTED', 'reason' => 'No eligible executive with remaining capacity/client scope.'];
                }
            }
        }

        // Imbalance metrics across selected executives
        $projectedPosValues = array_map(
            static fn(array $st): int => $st['current_pos_paise'] + $st['new_pos_paise'],
            array_values($execState)
        );
        $spreadPaise = count($projectedPosValues) > 1 ? (max($projectedPosValues) - min($projectedPosValues)) : 0;
        $meanPos = count($projectedPosValues) > 0 ? array_sum($projectedPosValues) / count($projectedPosValues) : 0.0;
        $cvPct = 0.0;
        if ($meanPos > 0.0 && count($projectedPosValues) > 1) {
            $var = 0.0;
            foreach ($projectedPosValues as $v) {
                $var += ($v - $meanPos) ** 2;
            }
            $cvPct = round((sqrt($var / count($projectedPosValues)) / $meanPos) * 100.0, 2);
        }

        $execSummary = [];
        $hasCapacityViolation = false;
        foreach ($execState as $st) {
            $projCases = $st['current_cases'] + $st['new_cases'];
            $projPos = $st['current_pos_paise'] + $st['new_pos_paise'];
            $violated = $projCases > $st['max_cases'] || $projPos > $st['max_pos_paise'];
            if ($violated) {
                $hasCapacityViolation = true;
            }
            $execSummary[] = [
                'user_id' => $st['id'],
                'full_name' => $st['full_name'],
                'employee_code' => $st['employee_code'],
                'city' => $st['city'],
                'current_cases' => $st['current_cases'],
                'new_cases' => $st['new_cases'],
                'projected_cases' => $projCases,
                'max_cases' => $st['max_cases'],
                'current_pos' => self::paiseToDecimal($st['current_pos_paise']),
                'new_pos' => self::paiseToDecimal($st['new_pos_paise']),
                'projected_pos' => self::paiseToDecimal($projPos),
                'max_pos' => self::paiseToDecimal($st['max_pos_paise']),
                'capacity_violated' => $violated,
            ];
        }

        $skippedPaidCount = 0;
        $skippedPaidPosPaise = 0;
        foreach ($excludedCases as $ex) {
            if (($ex['reason_code'] ?? '') === 'CASE_SETTLED') {
                $skippedPaidCount++;
                $skippedPaidPosPaise += self::toPaise((string)($ex['case']['principal_outstanding'] ?? '0.00'));
            }
        }

        return [
            'seed_hex' => $seedHex,
            'assignments' => $assignments,
            'excluded' => $excludedCases,
            'unallocated' => $unallocated,
            'skipped_paid_count' => $skippedPaidCount,
            'skipped_paid_pos' => self::paiseToDecimal($skippedPaidPosPaise),
            'executives' => $execSummary,
            'has_capacity_violation' => $hasCapacityViolation,
            'imbalance_spread_pos' => self::paiseToDecimal($spreadPaise),
            'imbalance_cv_pct' => $cvPct,
        ];
    }
}
