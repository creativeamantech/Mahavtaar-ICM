import crypto from 'node:crypto';
import type {
  AllocationBatchItemError,
  AllocationExecutiveSnapshot,
  AllocationMethodCode,
  CaseRecord,
  UserRecord,
} from './store';
import { store } from './store';

export const VALID_ALLOCATION_METHODS: AllocationMethodCode[] = [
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

export function toPaise(amount: string | number | null | undefined): bigint {
  const clean = String(amount ?? '0').replace(/,/g, '').trim();
  if (!clean || !/^-?\d+(\.\d+)?$/.test(clean)) return 0n;
  const neg = clean.startsWith('-');
  const abs = neg ? clean.slice(1) : clean;
  const [whole = '0', frac = ''] = abs.split('.');
  const paise = BigInt(whole || '0') * 100n + BigInt((frac + '00').slice(0, 2));
  return neg ? -paise : paise;
}

export function paiseToDecimal(paise: bigint): string {
  const neg = paise < 0n;
  const abs = neg ? -paise : paise;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${whole.toString()}.${frac}`;
}

function stableJson(val: unknown): string {
  if (Array.isArray(val)) return `[${val.map(stableJson).join(',')}]`;
  if (val && typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(val);
}

const EPHEMERAL_HMAC_SECRET = crypto.randomBytes(32).toString('hex');

export function computePreviewToken(
  batchId: number,
  cases: Array<{ id: number; row_version: number }>,
  config: Record<string, unknown>
): string {
  const secret = process.env.APP_HMAC_SECRET || EPHEMERAL_HMAC_SECRET;
  const sortedVersions = [...cases]
    .sort((a, b) => a.id - b.id)
    .map((c) => `${c.id}:${c.row_version}`)
    .join(',');
  const configHash = crypto.createHash('sha256').update(stableJson(config)).digest('hex');
  return crypto.createHmac('sha256', secret).update(`${batchId}|${sortedVersions}|${configHash}`).digest('hex');
}

export function sortCasesCanonical(cases: CaseRecord[]): CaseRecord[] {
  return [...cases].sort((a, b) => {
    const pa = toPaise(a.principal_outstanding);
    const pb = toPaise(b.principal_outstanding);
    if (pa !== pb) return pb > pa ? 1 : -1;
    return a.agreement_id.localeCompare(b.agreement_id);
  });
}

export function seededShuffle<T>(items: T[], seedHex: string): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const digest = crypto.createHash('sha256').update(`${seedHex}:${i}`).digest();
    const uint = digest.readUInt32BE(0);
    const j = uint % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function hamiltonCounts(
  totalCases: number,
  execIds: number[],
  sharesByExecId: Record<number, number>,
  startExecId = 0
): Record<number, number> {
  if (execIds.length === 0 || totalCases <= 0) return {};
  let ordered = [...execIds];
  if (startExecId > 0) {
    const idx = ordered.indexOf(startExecId);
    if (idx > 0) ordered = [...ordered.slice(idx), ...ordered.slice(0, idx)];
  }

  let sumShare = ordered.reduce((acc, uid) => acc + Math.max(0, sharesByExecId[uid] ?? 0), 0);
  const normalized: Record<number, number> = {};
  if (sumShare <= 0) {
    for (const uid of ordered) normalized[uid] = 1;
    sumShare = ordered.length;
  } else {
    for (const uid of ordered) normalized[uid] = Math.max(0, sharesByExecId[uid] ?? 0);
  }

  const alloc: Record<number, number> = {};
  const remainders: Array<{ uid: number; rem: number; rot: number }> = [];
  let used = 0;

  ordered.forEach((uid, rot) => {
    const exact = totalCases * (normalized[uid] / sumShare);
    const base = Math.floor(exact);
    alloc[uid] = base;
    used += base;
    remainders.push({ uid, rem: exact - base, rot });
  });

  remainders.sort((a, b) => {
    if (Math.abs(a.rem - b.rem) > 1e-9) return b.rem - a.rem;
    return a.rot - b.rot;
  });

  const leftover = totalCases - used;
  for (let i = 0; i < leftover; i++) {
    alloc[remainders[i].uid]++;
  }
  return alloc;
}

export interface EngineExcludedItem {
  case_id: number;
  agreement_id: string;
  customer_name: string;
  bucket: string;
  city: string;
  principal_outstanding: string;
  reason_code: string;
  reason: string;
}

export interface EngineAssignmentItem {
  case: CaseRecord;
  executive_id: number;
  group_label: string | null;
}

interface ExecTracker {
  id: number;
  full_name: string;
  employee_code: string;
  city: string | null;
  authorized_client_ids: number[];
  eligible_cities: string[];
  eligible_buckets: string[];
  current_cases: number;
  current_pos_paise: bigint;
  max_cases: number;
  max_pos_paise: bigint;
  weight: number;
  new_cases: number;
  new_pos_paise: bigint;
}

function getExecutiveActiveCounts(userId: number): { casesCount: number; posPaise: bigint } {
  let casesCount = 0;
  let posPaise = 0n;
  for (const c of store.cases) {
    if (c.current_owner_id === userId && (c.case_status === 'ACTIVE' || c.case_status === 'RELEASE_REQUESTED')) {
      casesCount++;
      posPaise += toPaise(c.principal_outstanding);
    }
  }
  return { casesCount, posPaise };
}

export function simulateAllocation(
  method: AllocationMethodCode,
  cases: CaseRecord[],
  executives: UserRecord[],
  config: Record<string, unknown>
) {
  const sortedCases = sortCasesCanonical(cases);
  const sortedExecs = [...executives].sort((a, b) => a.id - b.id);

  const allowCapOverride = Boolean(config.allow_capacity_override);
  const allowReassign = Boolean(config.allow_reassign_existing);
  const includeExistingPos = config.include_existing_workload !== false;
  const startExecId = Number(config.start_executive_id ?? 0);
  const seedHex =
    typeof config.seed_hex === 'string' && /^[a-f0-9]{16,64}$/i.test(config.seed_hex.trim())
      ? config.seed_hex.trim().toLowerCase()
      : crypto.randomBytes(16).toString('hex');

  const excluded: EngineExcludedItem[] = [];
  const eligibleCases: CaseRecord[] = [];

  for (const c of sortedCases) {
    if (c.case_status === 'ALREADY_PAID' || c.settlement_status === 'CONFIRMED_SETTLED') {
      excluded.push({
        case_id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        bucket: c.bucket,
        city: c.city,
        principal_outstanding: c.principal_outstanding,
        reason_code: 'CASE_SETTLED',
        reason: 'Case is already paid or settled.',
      });
      continue;
    }
    if (c.is_locked || c.case_status === 'RESTRICTED') {
      excluded.push({
        case_id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        bucket: c.bucket,
        city: c.city,
        principal_outstanding: c.principal_outstanding,
        reason_code: 'CASE_LOCKED',
        reason: 'Case is locked or restricted.',
      });
      continue;
    }
    if (c.case_status === 'RELEASE_REQUESTED') {
      excluded.push({
        case_id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        bucket: c.bucket,
        city: c.city,
        principal_outstanding: c.principal_outstanding,
        reason_code: 'PENDING_RELEASE_REQUEST',
        reason: 'Case has a pending release request.',
      });
      continue;
    }
    if (!allowReassign && c.current_owner_id !== null) {
      excluded.push({
        case_id: c.id,
        agreement_id: c.agreement_id,
        customer_name: c.customer_name,
        bucket: c.bucket,
        city: c.city,
        principal_outstanding: c.principal_outstanding,
        reason_code: 'CASE_ALREADY_ASSIGNED',
        reason: 'Case already has an active owner (enable reassign to include).',
      });
      continue;
    }
    eligibleCases.push(c);
  }

  const cityEligMap = (config.city_eligibilities ?? {}) as Record<string, string[]>;
  const bucketEligMap = (config.bucket_eligibilities ?? {}) as Record<string, string[]>;
  const weightsMap = (config.weights ?? {}) as Record<string, number>;

  const trackerMap = new Map<number, ExecTracker>();
  for (const e of sortedExecs) {
    const active = getExecutiveActiveCounts(e.id);
    const customCities = cityEligMap[String(e.id)];
    const customBuckets = bucketEligMap[String(e.id)];
    trackerMap.set(e.id, {
      id: e.id,
      full_name: e.full_name,
      employee_code: e.employee_code,
      city: e.city,
      authorized_client_ids: e.authorized_client_ids,
      eligible_cities: Array.isArray(customCities) ? customCities : e.city ? [e.city] : [],
      eligible_buckets: Array.isArray(customBuckets) ? customBuckets : [],
      current_cases: active.casesCount,
      current_pos_paise: active.posPaise,
      max_cases: e.max_active_cases,
      max_pos_paise: toPaise(e.max_active_pos),
      weight: Number(weightsMap[String(e.id)] ?? e.allocation_weight) || 1.0,
      new_cases: 0,
      new_pos_paise: 0n,
    });
  }

  const execIds = Array.from(trackerMap.keys());

  const canTake = (uid: number, c: CaseRecord, checkCity: boolean, checkBucket: boolean): boolean => {
    const st = trackerMap.get(uid);
    if (!st) return false;
    if (!st.authorized_client_ids.includes(c.client_id)) return false;
    if (checkCity && st.eligible_cities.length > 0 && !st.eligible_cities.includes(c.city)) return false;
    if (checkBucket && st.eligible_buckets.length > 0 && !st.eligible_buckets.includes(c.bucket)) return false;
    if (!allowCapOverride) {
      const casePos = toPaise(c.principal_outstanding);
      if (st.current_cases + st.new_cases + 1 > st.max_cases) return false;
      if (st.current_pos_paise + st.new_pos_paise + casePos > st.max_pos_paise) return false;
    }
    return true;
  };

  const assignments: EngineAssignmentItem[] = [];
  const unallocated: EngineExcludedItem[] = [];

  const pushAssigned = (c: CaseRecord, uid: number, groupLabel: string | null) => {
    const st = trackerMap.get(uid)!;
    st.new_cases++;
    st.new_pos_paise += toPaise(c.principal_outstanding);
    assignments.push({ case: c, executive_id: uid, group_label: groupLabel });
  };

  const pushUnallocated = (c: CaseRecord, code: string, reason: string) => {
    unallocated.push({
      case_id: c.id,
      agreement_id: c.agreement_id,
      customer_name: c.customer_name,
      bucket: c.bucket,
      city: c.city,
      principal_outstanding: c.principal_outstanding,
      reason_code: code,
      reason,
    });
  };

  if (method === 'RANDOM_SHUFFLE') {
    const shuffled = seededShuffle(eligibleCases, seedHex);
    let cursor = 0;
    for (const c of shuffled) {
      let picked: number | null = null;
      for (let step = 0; step < execIds.length; step++) {
        const uid = execIds[(cursor + step) % execIds.length];
        if (canTake(uid, c, false, false)) {
          picked = uid;
          cursor = (cursor + step + 1) % execIds.length;
          break;
        }
      }
      if (picked !== null) pushAssigned(c, picked, null);
      else pushUnallocated(c, 'CAPACITY_OR_SCOPE_EXHAUSTED', 'No eligible executive with remaining capacity/client scope.');
    }
  } else if (method === 'ROUND_ROBIN' || method === 'CAPACITY_BASED') {
    let rot = [...execIds];
    if (startExecId > 0) {
      const idx = rot.indexOf(startExecId);
      if (idx > 0) rot = [...rot.slice(idx), ...rot.slice(0, idx)];
    }
    let cursor = 0;
    for (const c of eligibleCases) {
      let picked: number | null = null;
      if (method === 'CAPACITY_BASED') {
        let bestRem = -1;
        for (const uid of rot) {
          if (!canTake(uid, c, false, false)) continue;
          const st = trackerMap.get(uid)!;
          const rem = st.max_cases - (st.current_cases + st.new_cases);
          if (rem > bestRem) {
            bestRem = rem;
            picked = uid;
          }
        }
      } else {
        for (let step = 0; step < rot.length; step++) {
          const uid = rot[(cursor + step) % rot.length];
          if (canTake(uid, c, false, false)) {
            picked = uid;
            cursor = (cursor + step + 1) % rot.length;
            break;
          }
        }
      }
      if (picked !== null) pushAssigned(c, picked, null);
      else pushUnallocated(c, 'CAPACITY_OR_SCOPE_EXHAUSTED', 'No eligible executive with remaining capacity/client scope.');
    }
  } else if (method === 'POS_BALANCED') {
    const countTolerancePct = Math.max(0, Number(config.count_tolerance_pct ?? 25));
    for (const c of eligibleCases) {
      let bestUid: number | null = null;
      let bestScore: bigint | null = null;
      for (const uid of execIds) {
        if (!canTake(uid, c, false, false)) continue;
        const st = trackerMap.get(uid)!;
        const score = (includeExistingPos ? st.current_pos_paise : 0n) + st.new_pos_paise;
        if (bestScore === null || score < bestScore) {
          bestScore = score;
          bestUid = uid;
        } else if (score === bestScore && bestUid !== null) {
          const bestSt = trackerMap.get(bestUid)!;
          if (st.current_cases + st.new_cases < bestSt.current_cases + bestSt.new_cases) {
            bestUid = uid;
          }
        }
      }
      if (bestUid !== null) pushAssigned(c, bestUid, null);
      else pushUnallocated(c, 'CAPACITY_OR_SCOPE_EXHAUSTED', 'No eligible executive with remaining capacity/client scope.');
    }

    // Section 33.4 bounded pairwise swap post-pass (up to 2,000 iterations) to minimize POS spread
    const totalScore = (uid: number) => {
      const st = trackerMap.get(uid)!;
      return (includeExistingPos ? st.current_pos_paise : 0n) + st.new_pos_paise;
    };
    const avgNewCount = execIds.length > 0 ? assignments.length / execIds.length : 0;
    const maxCountAllowed = Math.ceil(avgNewCount * (1 + countTolerancePct / 100)) + 1;

    for (let iter = 0; iter < 2000 && execIds.length > 1 && assignments.length > 1; iter++) {
      let hiUid = execIds[0];
      let loUid = execIds[0];
      for (const uid of execIds) {
        if (totalScore(uid) > totalScore(hiUid)) hiUid = uid;
        if (totalScore(uid) < totalScore(loUid)) loUid = uid;
      }
      const currentSpread = totalScore(hiUid) - totalScore(loUid);
      if (currentSpread <= 0n || hiUid === loUid) break;

      let swapped = false;
      const hiItems = assignments.filter((a) => a.executive_id === hiUid);
      const loItems = assignments.filter((a) => a.executive_id === loUid);

      for (const ha of hiItems) {
        for (const la of loItems) {
          const haPos = toPaise(ha.case.principal_outstanding);
          const laPos = toPaise(la.case.principal_outstanding);
          if (haPos <= laPos) continue;
          const diff = haPos - laPos;
          const newHi = totalScore(hiUid) - diff;
          const newLo = totalScore(loUid) + diff;
          const nextPairSpread = newHi > newLo ? newHi - newLo : newLo - newHi;
          if (nextPairSpread < currentSpread && canTake(loUid, ha.case, false, false) && canTake(hiUid, la.case, false, false)) {
            ha.executive_id = loUid;
            la.executive_id = hiUid;
            trackerMap.get(hiUid)!.new_pos_paise -= diff;
            trackerMap.get(loUid)!.new_pos_paise += diff;
            swapped = true;
            break;
          }
        }
        if (swapped) break;
      }

      if (!swapped) {
        // Also try single-case move from highest POS exec to lowest POS exec within count tolerance
        const loSt = trackerMap.get(loUid)!;
        if (loSt.new_cases < maxCountAllowed) {
          for (const ha of hiItems) {
            const haPos = toPaise(ha.case.principal_outstanding);
            if (!canTake(loUid, ha.case, false, false)) continue;
            const newHi = totalScore(hiUid) - haPos;
            const newLo = totalScore(loUid) + haPos;
            const nextSpread = newHi > newLo ? newHi - newLo : newLo - newHi;
            if (nextSpread < currentSpread) {
              ha.executive_id = loUid;
              trackerMap.get(hiUid)!.new_cases--;
              trackerMap.get(hiUid)!.new_pos_paise -= haPos;
              loSt.new_cases++;
              loSt.new_pos_paise += haPos;
              swapped = true;
              break;
            }
          }
        }
      }
      if (!swapped) break;
    }
  } else if (method === 'LOWER_MIDDLE_UPPER') {
    const metric = String(config.lmu_metric ?? 'principal_outstanding');
    const mode = String(config.lmu_mode ?? 'QUANTILE');
    const keepTies = config.lmu_keep_ties_together !== false;
    const tLow = toPaise(String(config.lmu_threshold_low ?? '200000.00'));
    const tMid = toPaise(String(config.lmu_threshold_mid ?? '500000.00'));
    const tierTargets = (config.lmu_tier_executives ?? {}) as Record<string, number[]>;

    const getMetric = (c: CaseRecord): bigint => {
      if (metric === 'emi_amount') return toPaise(c.emi_amount);
      if (metric === 'approximate_foreclosure_amount') return toPaise(c.approximate_foreclosure_amount);
      if (metric === 'case_age_days') {
        const days = Math.max(0, Math.floor((Date.now() - new Date(c.created_at).getTime()) / 86400000));
        return BigInt(days * 100);
      }
      return toPaise(c.principal_outstanding);
    };

    const byMetric = [...eligibleCases].sort((a, b) => {
      const ma = getMetric(a);
      const mb = getMetric(b);
      if (ma !== mb) return ma > mb ? 1 : -1;
      return a.agreement_id.localeCompare(b.agreement_id);
    });

    const n = byMetric.length;
    const baseThird = Math.floor(n / 3);
    const rem = n % 3;
    const lowCount = baseThird;
    const midCount = baseThird + (rem >= 1 ? 1 : 0);
    const lowCutoffIdx = lowCount;
    const midCutoffIdx = lowCount + midCount;

    byMetric.forEach((c, idx) => {
      const val = getMetric(c);
      let grp: 'Lower' | 'Middle' | 'Upper';
      if (mode === 'VALUE_RANGE') {
        grp = val < tLow ? 'Lower' : val < tMid ? 'Middle' : 'Upper';
      } else {
        if (idx < lowCutoffIdx) grp = 'Lower';
        else if (idx < midCutoffIdx) {
          if (keepTies && lowCutoffIdx > 0 && val === getMetric(byMetric[lowCutoffIdx - 1])) grp = 'Lower';
          else grp = 'Middle';
        } else {
          if (keepTies && midCutoffIdx > 0 && val === getMetric(byMetric[midCutoffIdx - 1])) grp = 'Middle';
          else grp = 'Upper';
        }
      }

      const pool = Array.isArray(tierTargets[grp]) && tierTargets[grp].length > 0 ? tierTargets[grp] : execIds;
      let picked: number | null = null;
      for (let off = 0; off < pool.length; off++) {
        const cand = pool[(idx + off) % pool.length];
        if (canTake(cand, c, false, false)) {
          picked = cand;
          break;
        }
      }
      if (picked !== null) pushAssigned(c, picked, `${grp} (${metric})`);
      else pushUnallocated(c, 'CAPACITY_OR_SCOPE_EXHAUSTED', `No eligible executive available in ${grp} tier.`);
    });
  } else if (method === 'CITY_WISE' || method === 'BUCKET_WISE' || method === 'HYBRID') {
    const hybridRules = Array.isArray(config.hybrid_rules)
      ? (config.hybrid_rules as string[])
      : ['GROUP_BY_BUCKET', 'FILTER_BY_CITY', 'BALANCE_POS', 'ENFORCE_CAPACITY', 'ROUND_ROBIN_FALLBACK'];
    const checkCity = method === 'CITY_WISE' || (method === 'HYBRID' && hybridRules.includes('FILTER_BY_CITY'));
    const checkBucket = hybridRules.includes('FILTER_BY_BUCKET') || Object.keys(bucketEligMap).length > 0;
    const balancePos =
      method === 'HYBRID'
        ? hybridRules.includes('BALANCE_POS')
        : String(config.within_bucket_mode ?? 'POS_BALANCED') === 'POS_BALANCED';

    eligibleCases.forEach((c, idx) => {
      let candidates = execIds.filter((uid) => canTake(uid, c, checkCity, checkBucket));
      if (candidates.length === 0 && method === 'CITY_WISE') {
        pushUnallocated(c, 'NO_CITY_ELIGIBLE_EXEC', `No selected executive eligible for city ${c.city}.`);
        return;
      }
      if (candidates.length === 0 && (method === 'BUCKET_WISE' || (method === 'HYBRID' && hybridRules.includes('ROUND_ROBIN_FALLBACK')))) {
        candidates = execIds.filter((uid) => canTake(uid, c, false, false));
      }
      if (candidates.length === 0) {
        pushUnallocated(c, 'CAPACITY_OR_SCOPE_EXHAUSTED', 'No eligible executive with remaining capacity/scope.');
        return;
      }
      let picked = candidates[idx % candidates.length];
      if (balancePos) {
        candidates.sort((a, b) => {
          const sa = trackerMap.get(a)!;
          const sb = trackerMap.get(b)!;
          const pa = (includeExistingPos ? sa.current_pos_paise : 0n) + sa.new_pos_paise;
          const pb = (includeExistingPos ? sb.current_pos_paise : 0n) + sb.new_pos_paise;
          if (pa !== pb) return pa < pb ? -1 : 1;
          return a - b;
        });
        picked = candidates[0];
      }
      pushAssigned(c, picked, method === 'BUCKET_WISE' ? c.bucket : c.city);
    });
  } else {
    // EQUAL, ABC_RATIO, WEIGHTED, CUSTOM (Hamilton share calculation)
    const ratiosMap = (config.ratios ?? {}) as Record<string, number>;
    const customCountsMap = (config.custom_counts ?? {}) as Record<string, number>;
    const shares: Record<number, number> = {};
    for (const uid of execIds) {
      if (method === 'ABC_RATIO') shares[uid] = Number(ratiosMap[String(uid)] ?? 0);
      else if (method === 'CUSTOM') {
        if (config.custom_mode === 'PERCENTAGE') shares[uid] = Number(ratiosMap[String(uid)] ?? 0);
        else shares[uid] = Number(customCountsMap[String(uid)] ?? 0);
      } else if (method === 'WEIGHTED') shares[uid] = trackerMap.get(uid)!.weight;
      else shares[uid] = 1;
    }

    const targets =
      method === 'CUSTOM' && config.custom_mode !== 'PERCENTAGE'
        ? Object.fromEntries(execIds.map((uid) => [uid, Math.max(0, Math.round(Number(customCountsMap[String(uid)] ?? 0)))]))
        : hamiltonCounts(eligibleCases.length, execIds, shares, startExecId);

    const remaining = { ...targets };
    for (const c of eligibleCases) {
      let picked: number | null = null;
      for (const uid of execIds) {
        if ((remaining[uid] ?? 0) > 0 && canTake(uid, c, false, false)) {
          picked = uid;
          remaining[uid]--;
          break;
        }
      }
      if (picked === null && method !== 'CUSTOM') {
        for (const uid of execIds) {
          if (canTake(uid, c, false, false)) {
            picked = uid;
            break;
          }
        }
      }
      if (picked !== null) pushAssigned(c, picked, null);
      else pushUnallocated(c, 'CAPACITY_OR_SCOPE_EXHAUSTED', 'Remaining capacity or custom quota exhausted.');
    }
  }

  // Build summaries & breakdown matrices
  const executivesSummary: AllocationExecutiveSnapshot[] = [];
  const projPosNums: number[] = [];
  let hasCapacityViolation = false;
  let allocatedPosPaise = 0n;

  for (const uid of execIds) {
    const st = trackerMap.get(uid)!;
    const projCases = st.current_cases + st.new_cases;
    const projPosPaise = st.current_pos_paise + st.new_pos_paise;
    const violated = projCases > st.max_cases || projPosPaise > st.max_pos_paise;
    if (violated) hasCapacityViolation = true;
    allocatedPosPaise += st.new_pos_paise;
    projPosNums.push(Number(projPosPaise));

    executivesSummary.push({
      user_id: st.id,
      full_name: st.full_name,
      employee_code: st.employee_code,
      city: st.city,
      current_cases: st.current_cases,
      new_cases: st.new_cases,
      projected_cases: projCases,
      max_cases: st.max_cases,
      current_pos: paiseToDecimal(st.current_pos_paise),
      new_pos: paiseToDecimal(st.new_pos_paise),
      projected_pos: paiseToDecimal(projPosPaise),
      max_pos: paiseToDecimal(st.max_pos_paise),
      capacity_violated: violated,
    });
  }

  const maxPosNum = projPosNums.length > 0 ? Math.max(...projPosNums) : 0;
  const minPosNum = projPosNums.length > 0 ? Math.min(...projPosNums) : 0;
  const spreadPaise = BigInt(Math.round(maxPosNum - minPosNum));
  const meanPos = projPosNums.length > 0 ? projPosNums.reduce((a, b) => a + b, 0) / projPosNums.length : 0;
  let cvPct = 0;
  if (meanPos > 0 && projPosNums.length > 1) {
    const variance = projPosNums.reduce((acc, v) => acc + (v - meanPos) ** 2, 0) / projPosNums.length;
    cvPct = Math.round((Math.sqrt(variance) / meanPos) * 10000) / 100;
  }

  // Bucket & City & L/M/U matrices
  const bucketMap = new Map<string, { bucket: string; count: number; pos_paise: bigint }>();
  const cityMap = new Map<string, { city: string; count: number; pos_paise: bigint }>();
  const groupMap = new Map<string, { group_label: string; count: number; pos_paise: bigint }>();

  for (const a of assignments) {
    const pos = toPaise(a.case.principal_outstanding);
    const b = bucketMap.get(a.case.bucket) ?? { bucket: a.case.bucket, count: 0, pos_paise: 0n };
    b.count++;
    b.pos_paise += pos;
    bucketMap.set(a.case.bucket, b);

    const ct = cityMap.get(a.case.city) ?? { city: a.case.city, count: 0, pos_paise: 0n };
    ct.count++;
    ct.pos_paise += pos;
    cityMap.set(a.case.city, ct);

    if (a.group_label) {
      const gr = groupMap.get(a.group_label) ?? { group_label: a.group_label, count: 0, pos_paise: 0n };
      gr.count++;
      gr.pos_paise += pos;
      groupMap.set(a.group_label, gr);
    }
  }

  const settledExcluded = excluded.filter((x) => x.reason_code === 'CASE_SETTLED');
  const skippedPaidPosPaise = settledExcluded.reduce((acc, x) => acc + toPaise(x.principal_outstanding), 0n);

  return {
    seed_hex: seedHex,
    assignments,
    excluded,
    unallocated,
    executives: executivesSummary,
    has_capacity_violation: hasCapacityViolation,
    allocated_pos: paiseToDecimal(allocatedPosPaise),
    skipped_paid_count: settledExcluded.length,
    skipped_paid_pos: paiseToDecimal(skippedPaidPosPaise),
    imbalance_spread_pos: paiseToDecimal(spreadPaise),
    imbalance_cv_pct: cvPct,
    bucket_matrix: Array.from(bucketMap.values())
      .map((x) => ({ bucket: x.bucket, count: x.count, pos: paiseToDecimal(x.pos_paise) }))
      .sort((a, b) => a.bucket.localeCompare(b.bucket)),
    city_matrix: Array.from(cityMap.values())
      .map((x) => ({ city: x.city, count: x.count, pos: paiseToDecimal(x.pos_paise) }))
      .sort((a, b) => a.city.localeCompare(b.city)),
    lmu_breakdown: Array.from(groupMap.values()).map((x) => ({
      group_label: x.group_label,
      count: x.count,
      pos: paiseToDecimal(x.pos_paise),
    })),
  };
}

export function validateBulkRows(
  organizationId: number,
  rows: Array<{ agreement_id: string; executive_identifier?: string }>,
  defaultExecutiveId: number | null,
  allowReassign: boolean,
  allowCapacityOverride: boolean
) {
  const seenAgreements = new Set<string>();
  const validAssignments: EngineAssignmentItem[] = [];
  const errors: AllocationBatchItemError[] = [];

  const orgUsers = store.users.filter((u) => u.organization_id === organizationId && u.role === 'EMPLOYEE');
  const execTracker = new Map<number, { curCases: number; curPos: bigint; newCases: number; newPos: bigint }>();
  for (const u of orgUsers) {
    const act = getExecutiveActiveCounts(u.id);
    execTracker.set(u.id, { curCases: act.casesCount, curPos: act.posPaise, newCases: 0, newPos: 0n });
  }

  rows.forEach((row, idx) => {
    const rowNum = idx + 1;
    const aid = String(row.agreement_id ?? '').trim();
    const execIdent = String(row.executive_identifier ?? '').trim();

    if (!aid) {
      errors.push({ row_number: rowNum, agreement_id: '', executive_identifier: execIdent, error_code: 'INVALID_DATA', error_message: 'Agreement ID is empty.' });
      return;
    }
    if (seenAgreements.has(aid)) {
      errors.push({ row_number: rowNum, agreement_id: aid, executive_identifier: execIdent, error_code: 'DUPLICATE_AGREEMENT_ID', error_message: `Duplicate Agreement ID ${aid} in input.` });
      return;
    }
    seenAgreements.add(aid);

    const caseRec = store.cases.find((c) => c.organization_id === organizationId && c.agreement_id === aid);
    if (!caseRec) {
      errors.push({ row_number: rowNum, agreement_id: aid, executive_identifier: execIdent, error_code: 'AGREEMENT_NOT_FOUND', error_message: `Agreement ID ${aid} does not exist.` });
      return;
    }

    let execUser: UserRecord | undefined;
    if (execIdent) {
      const lower = execIdent.toLowerCase();
      execUser = store.users.find(
        (u) =>
          u.organization_id === organizationId &&
          (u.full_name.toLowerCase() === lower || u.employee_code.toLowerCase() === lower || u.email.toLowerCase() === lower)
      );
    } else if (defaultExecutiveId) {
      execUser = store.users.find((u) => u.organization_id === organizationId && u.id === defaultExecutiveId);
    }

    if (!execUser || execUser.role !== 'EMPLOYEE') {
      errors.push({ row_number: rowNum, agreement_id: aid, executive_identifier: execIdent, error_code: 'EXECUTIVE_NOT_FOUND', error_message: `Executive "${execIdent || 'unspecified'}" not found.` });
      return;
    }
    if (execUser.status !== 'ACTIVE') {
      errors.push({ row_number: rowNum, agreement_id: aid, executive_identifier: execIdent, error_code: 'EXECUTIVE_INACTIVE', error_message: `${execUser.full_name} is inactive.` });
      return;
    }
    if (!execUser.authorized_client_ids.includes(caseRec.client_id)) {
      errors.push({ row_number: rowNum, agreement_id: aid, executive_identifier: execIdent, error_code: 'EXECUTIVE_UNAUTHORIZED_CLIENT', error_message: `${execUser.full_name} is not authorized for this client.` });
      return;
    }
    if (caseRec.is_locked || caseRec.case_status === 'RESTRICTED') {
      errors.push({ row_number: rowNum, agreement_id: aid, executive_identifier: execIdent, error_code: 'CASE_LOCKED', error_message: 'Case is locked or restricted.' });
      return;
    }
    if (caseRec.case_status === 'ALREADY_PAID' || caseRec.settlement_status === 'CONFIRMED_SETTLED') {
      errors.push({ row_number: rowNum, agreement_id: aid, executive_identifier: execIdent, error_code: 'CASE_SETTLED', error_message: 'Case is already settled/paid.' });
      return;
    }
    if (caseRec.case_status === 'RELEASE_REQUESTED') {
      errors.push({ row_number: rowNum, agreement_id: aid, executive_identifier: execIdent, error_code: 'PENDING_RELEASE_REQUEST', error_message: 'Case has a pending release request.' });
      return;
    }
    if (!allowReassign && caseRec.current_owner_id !== null) {
      errors.push({ row_number: rowNum, agreement_id: aid, executive_identifier: execIdent, error_code: 'CASE_ALREADY_ASSIGNED', error_message: 'Case already has an active owner.' });
      return;
    }

    const tr = execTracker.get(execUser.id)!;
    const casePos = toPaise(caseRec.principal_outstanding);
    if (!allowCapacityOverride && (tr.curCases + tr.newCases + 1 > execUser.max_active_cases || tr.curPos + tr.newPos + casePos > toPaise(execUser.max_active_pos))) {
      errors.push({ row_number: rowNum, agreement_id: aid, executive_identifier: execIdent, error_code: 'CAPACITY_EXCEEDED', error_message: `${execUser.full_name} would exceed active capacity limit.` });
      return;
    }

    tr.newCases++;
    tr.newPos += casePos;
    validAssignments.push({ case: caseRec, executive_id: execUser.id, group_label: null });
  });

  // Build executive snapshots for impacted executives
  const touchedIds = Array.from(new Set(validAssignments.map((a) => a.executive_id))).sort((a, b) => a - b);
  const executives: AllocationExecutiveSnapshot[] = touchedIds.map((uid) => {
    const u = store.users.find((x) => x.id === uid)!;
    const tr = execTracker.get(uid)!;
    const projCases = tr.curCases + tr.newCases;
    const projPos = tr.curPos + tr.newPos;
    const maxPos = toPaise(u.max_active_pos);
    return {
      user_id: u.id,
      full_name: u.full_name,
      employee_code: u.employee_code,
      city: u.city,
      current_cases: tr.curCases,
      new_cases: tr.newCases,
      projected_cases: projCases,
      max_cases: u.max_active_cases,
      current_pos: paiseToDecimal(tr.curPos),
      new_pos: paiseToDecimal(tr.newPos),
      projected_pos: paiseToDecimal(projPos),
      max_pos: u.max_active_pos,
      capacity_violated: projCases > u.max_active_cases || projPos > maxPos,
    };
  });

  return { validAssignments, errors, executives };
}
