/**
 * Mahavtaar Intelligent Case Manager — Section 27 Automated Test Suite
 *
 * Covers all 6 mandatory categories:
 *   1. Ownership Tests
 *   2. Payment & Attribution Tests
 *   3. Allocation Engine Tests (All 12 methods + preview/commit token integrity)
 *   4. Release & Transfer Tests
 *   5. Security & Two-Role RBAC Tests
 *   6. Reporting & Financial Reconciliation Tests
 *
 * Usage: TEST_API_BASE=http://127.0.0.1:3000/api/v1 node tests/run-all.mjs
 */

import assert from 'node:assert/strict';

const BASE = process.env.TEST_API_BASE || 'http://127.0.0.1:3000/api/v1';

const results = [];

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, opts);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON (e.g. CSV export)
  }
  return { status: res.status, headers: res.headers, text, json };
}

async function test(category, id, name, fn) {
  const start = Date.now();
  try {
    await fn();
    results.push({ category, id, name, status: 'PASS', ms: Date.now() - start });
    console.log(`  [PASS] ${id} ${name}`);
  } catch (err) {
    results.push({
      category,
      id,
      name,
      status: 'FAIL',
      ms: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    });
    console.error(`  [FAIL] ${id} ${name}: ${err instanceof Error ? err.message : err}`);
  }
}

async function main() {
  console.log(`Running Mahavtaar Section 27 Automated Suite against ${BASE}\n`);

  // Bootstrap Management & Employee demo sessions
  const mgmtLogin = await api('/auth/demo-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'MANAGEMENT' }),
  });
  assert.equal(mgmtLogin.status, 200, 'Management demo login failed');
  const mgmtHeaders = {
    Authorization: `Bearer ${mgmtLogin.json.data.access_token}`,
    'X-CSRF-Token': mgmtLogin.json.data.csrf_token,
    'Content-Type': 'application/json',
  };

  const empLogin = await api('/auth/demo-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'EMPLOYEE' }),
  });
  assert.equal(empLogin.status, 200, 'Employee demo login failed');
  const empUser = empLogin.json.data.user;
  const empHeaders = {
    Authorization: `Bearer ${empLogin.json.data.access_token}`,
    'X-CSRF-Token': empLogin.json.data.csrf_token,
    'Content-Type': 'application/json',
  };

  // Pre-fetch fixtures
  const casesRes = await api('/cases?per_page=200', { headers: mgmtHeaders });
  assert.equal(casesRes.status, 200);
  const allCases = casesRes.json.data;

  const usersRes = await api('/users?per_page=200&role=EMPLOYEE&status=ACTIVE', { headers: mgmtHeaders });
  assert.equal(usersRes.status, 200);
  const activeEmps = usersRes.json.data;
  assert.ok(activeEmps.length >= 3, 'Need at least 3 active employees in demo seed');

  // -------------------------------------------------------------------------
  // 1. OWNERSHIP TESTS
  // -------------------------------------------------------------------------
  console.log('1. Ownership Tests');
  await test('Ownership', 'OWN-01', 'Single open ownership interval & historical preservation on dual-owner case', async () => {
    const paymentsRes = await api('/payments?queue=PAID&per_page=100', { headers: mgmtHeaders });
    assert.equal(paymentsRes.status, 200);
    // Pick a case that has ownership history
    const sampleTx = paymentsRes.json.data[0];
    assert.ok(sampleTx, 'Expected at least 1 paid transaction');
    const caseDetail = await api(`/cases/${sampleTx.case_id}`, { headers: mgmtHeaders });
    assert.equal(caseDetail.status, 200);
    const intervals = caseDetail.json.data.ownership_history;
    assert.ok(Array.isArray(intervals) && intervals.length >= 1);
    const openIntervals = intervals.filter((o) => o.released_at === null);
    assert.ok(openIntervals.length <= 1, 'Case cannot have more than 1 open ownership interval');
    for (const iv of intervals) {
      if (iv.released_at) {
        assert.ok(Date.parse(iv.released_at) >= Date.parse(iv.assigned_at), 'released_at must be >= assigned_at');
      }
    }
  });

  await test('Ownership', 'OWN-02', 'Management direct reassignment atomically closes old interval & opens new one', async () => {
    const activeCase = allCases.find((c) => c.case_status === 'ACTIVE' && !c.is_locked && c.current_owner_id);
    assert.ok(activeCase, 'Need an unlocked ACTIVE case');
    const otherEmp = activeEmps.find((e) => e.id !== activeCase.current_owner_id && e.authorized_clients?.some((cl) => cl.id === activeCase.client_id));
    if (!otherEmp) return; // skip gracefully if single client-scoped exec

    const beforeDetail = await api(`/cases/${activeCase.id}`, { headers: mgmtHeaders });
    const prevCount = beforeDetail.json.data.ownership_history.length;

    const r = await api('/transfers/direct-reassign', {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `own-02-${Date.now()}` },
      body: JSON.stringify({
        case_ids: [activeCase.id],
        target_user_id: otherEmp.id,
        reason: 'Automated QA ownership interval continuity test',
      }),
    });
    assert.equal(r.status, 200, `Direct reassign failed: ${r.text}`);

    const afterDetail = await api(`/cases/${activeCase.id}`, { headers: mgmtHeaders });
    const afterIntervals = afterDetail.json.data.ownership_history;
    assert.equal(afterIntervals.length, prevCount + 1);
    const openNow = afterIntervals.filter((o) => o.released_at === null);
    assert.equal(openNow.length, 1);
    assert.equal(openNow[0].owner_id, otherEmp.id);
    assert.equal(afterDetail.json.data.case.current_owner_id, otherEmp.id);
  });

  await test('Ownership', 'OWN-03', 'Restricted/locked cases cannot be directly reassigned', async () => {
    const lockedOrSettled = allCases.find((c) => c.is_locked || c.settlement_status === 'CONFIRMED_SETTLED' || c.case_status === 'RELEASE_REQUESTED');
    if (!lockedOrSettled) return;
    const r = await api('/transfers/direct-reassign', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        case_ids: [lockedOrSettled.id],
        target_user_id: activeEmps[0].id,
        reason: 'Should be rejected',
      }),
    });
    assert.ok(r.status === 409 || r.status === 422);
  });

  // -------------------------------------------------------------------------
  // 2. PAYMENT & ATTRIBUTION TESTS
  // -------------------------------------------------------------------------
  console.log('2. Payment & Attribution Tests');
  await test('Payments', 'PAY-01', 'DAC, ECS, and SPECIAL summaries stay strictly isolated', async () => {
    const sumRes = await api('/collections/summary', { headers: mgmtHeaders });
    assert.equal(sumRes.status, 200);
    const s = sumRes.json.data;
    assert.ok(typeof s.dac.paid_total === 'string');
    assert.ok(typeof s.ecs.paid_total === 'string');
    assert.ok(typeof s.special.paid_total === 'string');
    assert.ok(Number(s.dac.paid_total) > 0);
    assert.ok(Number(s.ecs.paid_total) > 0);
    assert.ok(Number(s.special.paid_total) > 0);
  });

  await test('Payments', 'PAY-02', 'Exceptions (missing timestamp / missing owner) remain explicit and never guessed', async () => {
    const exRes = await api('/payments?queue=EXCEPTIONS&per_page=50', { headers: mgmtHeaders });
    assert.equal(exRes.status, 200);
    assert.ok(exRes.json.data.length > 0, 'Demo seed should include attribution exception cases');
    for (const tx of exRes.json.data) {
      assert.ok(
        ['EXCEPTION_NO_OWNER', 'EXCEPTION_AMBIGUOUS', 'EXCEPTION_NO_TIMESTAMP'].includes(tx.attribution_status)
      );
      assert.equal(tx.attributed_owner_id, null);
    }
  });

  await test('Payments', 'PAY-03', 'Pending payment decision -> PAID/UNPAID -> revise requires reason', async () => {
    const pendingRes = await api('/payments?queue=PENDING_REVIEW&per_page=20', { headers: mgmtHeaders });
    assert.equal(pendingRes.status, 200);
    const tx = pendingRes.json.data[0];
    assert.ok(tx, 'Expected a PENDING_REVIEW transaction');

    const d1 = await api(`/payments/${tx.id}/decide`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `pay-03-a-${Date.now()}` },
      body: JSON.stringify({ decision: 'UNPAID' }),
    });
    assert.equal(d1.status, 200);

    // Revising an already decided tx without reason must return 422
    const dNoReason = await api(`/payments/${tx.id}/decide`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ decision: 'PAID' }),
    });
    assert.equal(dNoReason.status, 422);

    const dWithReason = await api(`/payments/${tx.id}/decide`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `pay-03-b-${Date.now()}` },
      body: JSON.stringify({ decision: 'PAID', reason: 'Verified UTR bank receipt during QA' }),
    });
    assert.equal(dWithReason.status, 200);
  });

  await test('Payments', 'PAY-04', 'Partial payment does not auto-settle case; reversal requires separate event', async () => {
    const paidRes = await api('/payments?queue=PAID&per_page=50', { headers: mgmtHeaders });
    const partialTx = paidRes.json.data.find((t) => t.case_status === 'ACTIVE' && t.settlement_status === 'PARTIAL_PAID');
    assert.ok(partialTx, 'Expected a partial-paid ACTIVE case not auto-settled');
    const dashRes = await api('/dashboard/management', { headers: mgmtHeaders });
    assert.equal(dashRes.status, 200);
    assert.ok(dashRes.json.data.kpis.partial_payment_cases >= 1, 'Expected partial_payment_cases >= 1');
  });

  await test('Payments', 'PAY-05', 'C2 optional Decision column sets PAID/UNPAID/PENDING_REVIEW & rejects INVALID_DECISION', async () => {
    const activeCase = allCases.find((c) => c.case_status === 'ACTIVE' && !c.is_locked && c.current_owner_id);
    assert.ok(activeCase, 'Need an active assigned case for PAY-05');
    const det = await api(`/cases/${activeCase.id}`, { headers: mgmtHeaders });
    const openIv = det.json.data.ownership_history.find((o) => o.released_at === null);
    assert.ok(openIv, 'Expected open ownership interval');
    const istMs = Date.parse(openIv.assigned_at) + 3600_000 + 19800_000;
    const istD = new Date(istMs);
    const pDate = istD.toISOString().slice(0, 10);
    const pTime = istD.toISOString().slice(11, 16);
    const uniq = Date.now();

    const up = await api('/payments/import/upload', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        client_id: activeCase.client_id,
        file_name: `qa-c2-${uniq}.csv`,
        rows: [
          {
            agreement_id: activeCase.agreement_id,
            source_reference: `QA-C2-PAID-${uniq}`,
            amount: '1500.00',
            payment_type: 'DAC',
            payment_date: pDate,
            payment_time: pTime,
            decision: 'PAID',
          },
          {
            agreement_id: activeCase.agreement_id,
            source_reference: `QA-C2-UNPAID-${uniq}`,
            amount: '1600.00',
            payment_type: 'DAC',
            payment_date: pDate,
            payment_time: pTime,
            decision: 'UNPAID',
          },
          {
            agreement_id: activeCase.agreement_id,
            source_reference: `QA-C2-BLANK-${uniq}`,
            amount: '1700.00',
            payment_type: 'DAC',
            payment_date: pDate,
            payment_time: pTime,
            decision: '',
          },
        ],
      }),
    });
    assert.equal(up.status, 201, `Upload failed: ${up.text}`);
    const batchId = up.json.data.batch_id;

    const val = await api(`/payments/import/${batchId}/validate`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ mapping: {} }),
    });
    assert.equal(val.status, 200, `Validate failed: ${val.text}`);
    assert.equal(val.json.data.batch.valid_rows, 3);
    assert.equal(val.json.data.batch.error_rows, 0);

    const com = await api(`/payments/import/${batchId}/commit`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `pay-05-${uniq}` },
      body: JSON.stringify({ skip_invalid_rows: false }),
    });
    assert.equal(com.status, 200, `Commit failed: ${com.text}`);
    assert.equal(com.json.data.inserted_transactions, 3);

    const afterDet = await api(`/cases/${activeCase.id}`, { headers: mgmtHeaders });
    const txs = afterDet.json.data.payments;
    assert.equal(txs.find((t) => t.source_reference === `QA-C2-PAID-${uniq}`)?.decision_status, 'PAID');
    assert.equal(txs.find((t) => t.source_reference === `QA-C2-UNPAID-${uniq}`)?.decision_status, 'UNPAID');
    assert.equal(txs.find((t) => t.source_reference === `QA-C2-BLANK-${uniq}`)?.decision_status, 'PENDING_REVIEW');

    // Invalid decision column must fail validation with INVALID_DECISION
    const badUp = await api('/payments/import/upload', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        client_id: activeCase.client_id,
        file_name: `qa-c2-bad-${uniq}.csv`,
        rows: [
          {
            agreement_id: activeCase.agreement_id,
            source_reference: `QA-C2-BAD-${uniq}`,
            amount: '500.00',
            payment_type: 'DAC',
            payment_date: pDate,
            payment_time: pTime,
            decision: 'MAYBE',
          },
        ],
      }),
    });
    assert.equal(badUp.status, 201);
    const badVal = await api(`/payments/import/${badUp.json.data.batch_id}/validate`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ mapping: {} }),
    });
    assert.equal(badVal.status, 200);
    assert.equal(badVal.json.data.batch.error_rows, 1);
    assert.ok(badVal.json.data.errors.some((e) => e.error_code === 'INVALID_DECISION'));
    const errRes = await api(`/payments/import/${badUp.json.data.batch_id}/errors`, { headers: mgmtHeaders });
    assert.equal(errRes.status, 200);
    assert.ok(errRes.text.includes('INVALID_DECISION'));
  });

  await test('Payments', 'PAY-06', 'R2 no-owner PAID payment marks ALREADY_PAID_NO_OWNER and auto-settles case with 0 credit', async () => {
    const r2Queue = await api('/payments?queue=ALREADY_PAID_NO_OWNER&per_page=50', { headers: mgmtHeaders });
    assert.equal(r2Queue.status, 200);
    const seededR2 = r2Queue.json.data.find((t) => t.source_reference === 'NEFT-NOOWNER-802');
    assert.ok(seededR2, 'Expected seeded R2 transaction NEFT-NOOWNER-802');
    assert.equal(seededR2.attribution_status, 'ALREADY_PAID_NO_OWNER');
    assert.equal(seededR2.attributed_owner_id, null);

    // Find an UNASSIGNED case outside first 6 allocation pool cases with 0 ownership intervals
    const firstSixPoolIds = new Set(
      allCases.filter((c) => c.case_status === 'UNASSIGNED' || c.case_status === 'READY_TO_ASSIGN').slice(0, 6).map((c) => c.id)
    );
    const candidates = allCases.filter((c) => c.case_status === 'UNASSIGNED' && !c.current_owner_id && !firstSixPoolIds.has(c.id));
    let noOwnerCase = null;
    for (const cand of candidates.reverse()) {
      const det = await api(`/cases/${cand.id}`, { headers: mgmtHeaders });
      if (det.json.data.ownership_history.length === 0) {
        noOwnerCase = cand;
        break;
      }
    }
    assert.ok(noOwnerCase, 'Expected an unassigned case with 0 ownership intervals');

    const uniq = Date.now();
    const up = await api('/payments/import/upload', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        client_id: noOwnerCase.client_id,
        file_name: `qa-r2-${uniq}.csv`,
        rows: [
          {
            agreement_id: noOwnerCase.agreement_id,
            source_reference: `QA-R2-${uniq}`,
            amount: '9500.00',
            payment_type: 'DAC',
            payment_date: '2026-12-18',
            payment_time: '12:00',
            decision: 'PAID',
          },
        ],
      }),
    });
    assert.equal(up.status, 201);
    const batchId = up.json.data.batch_id;
    const val = await api(`/payments/import/${batchId}/validate`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ mapping: {} }),
    });
    assert.equal(val.status, 200);
    assert.equal(val.json.data.batch.valid_rows, 1);

    const com = await api(`/payments/import/${batchId}/commit`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `pay-06-${uniq}` },
      body: JSON.stringify({ skip_invalid_rows: false }),
    });
    assert.equal(com.status, 200);

    const afterCase = await api(`/cases/${noOwnerCase.id}`, { headers: mgmtHeaders });
    assert.equal(afterCase.json.data.case.case_status, 'ALREADY_PAID');
    assert.equal(afterCase.json.data.case.settlement_status, 'CONFIRMED_SETTLED');
    assert.equal(afterCase.json.data.case.is_locked, true);
    const createdTx = afterCase.json.data.payments.find((p) => p.source_reference === `QA-R2-${uniq}`);
    assert.equal(createdTx?.attribution_status, 'ALREADY_PAID_NO_OWNER');
    assert.equal(createdTx?.attributed_owner_id, null);
  });

  await test('Payments', 'PAY-07', 'Post-reassignment DAC payment attributes via new interval while preserving historical credit', async () => {
    const histRes = await api('/reassign-paid-cases/history?per_page=50', { headers: mgmtHeaders });
    assert.equal(histRes.status, 200);
    const demoReas = histRes.json.data.find((r) => r.reassignment_code === 'REAS-DEMO-0001');
    assert.ok(demoReas, 'Expected seeded REAS-DEMO-0001 reassignment record');
    assert.ok(demoReas.previous_executive_id && demoReas.new_executive_id, 'Expected previous and new executives');
    assert.notEqual(demoReas.previous_executive_id, demoReas.new_executive_id);

    const paidQueue = await api('/payments?queue=PAID&per_page=100', { headers: mgmtHeaders });
    assert.equal(paidQueue.status, 200);
    const postReasTx = paidQueue.json.data.find((t) => t.source_reference === 'UTR-REAS-NEW-9941');
    assert.ok(postReasTx, 'Expected seeded post-reassignment DAC payment UTR-REAS-NEW-9941');
    assert.equal(postReasTx.attributed_owner_id, demoReas.new_executive_id, 'New DAC must attribute to reassigned owner');
    assert.equal(postReasTx.attribution_status, 'ATTRIBUTED');

    const reasCaseDet = await api(`/cases/${demoReas.case_id}`, { headers: mgmtHeaders });
    assert.equal(reasCaseDet.status, 200);
    assert.equal(reasCaseDet.json.data.case.settlement_status, 'CONFIRMED_SETTLED');
    assert.ok(Array.isArray(reasCaseDet.json.data.case_status_history) && reasCaseDet.json.data.case_status_history.length >= 1);
    const priorPaidTxs = reasCaseDet.json.data.payments.filter(
      (p) => p.decision_status === 'PAID' && p.source_reference !== 'UTR-REAS-NEW-9941'
    );
    assert.ok(priorPaidTxs.length >= 1, 'Expected original PAID payment before reassignment');
    assert.ok(
      priorPaidTxs.every((p) => p.attributed_owner_id === demoReas.previous_executive_id),
      'Historical DAC attribution must stay with previous executive'
    );
  });

  // -------------------------------------------------------------------------
  // 3. ALLOCATION ENGINE TESTS
  // -------------------------------------------------------------------------
  console.log('3. Allocation Engine Tests');
  const freshCasesForAll = await api('/cases?per_page=200', { headers: mgmtHeaders });
  const poolCases = freshCasesForAll.json.data.filter(
    (c) => c.case_status === 'UNASSIGNED' || c.case_status === 'READY_TO_ASSIGN'
  );
  const testCaseIds = poolCases.slice(0, 6).map((c) => c.id);
  const testExecIds = activeEmps.slice(0, 3).map((e) => e.id);

  const methodsToTest = [
    ['EQUAL', { allow_capacity_override: true }],
    ['ROUND_ROBIN', { allow_capacity_override: true }],
    ['ABC_RATIO', { allow_capacity_override: true, ratios: { [testExecIds[0]]: 50, [testExecIds[1]]: 30, [testExecIds[2]]: 20 } }],
    ['LOWER_MIDDLE_UPPER', { allow_capacity_override: true, lmu_mode: 'QUANTILE', lmu_metric: 'principal_outstanding' }],
    ['POS_BALANCED', { allow_capacity_override: true, include_existing_workload: true }],
    ['WEIGHTED', { allow_capacity_override: true }],
    ['RANDOM_SHUFFLE', { allow_capacity_override: true }],
    ['BUCKET_WISE', { allow_capacity_override: true }],
    ['CITY_WISE', { allow_capacity_override: true }],
    ['CAPACITY_BASED', { allow_capacity_override: true }],
    ['CUSTOM', { allow_capacity_override: true, custom_mode: 'PERCENTAGE', ratios: { [testExecIds[0]]: 40, [testExecIds[1]]: 40, [testExecIds[2]]: 20 } }],
    ['HYBRID', { allow_capacity_override: true }],
  ];

  await test('Allocation', 'ALL-01', 'All 12 algorithmic methods preview cleanly with valid preview_token', async () => {
    assert.ok(testCaseIds.length >= 3, 'Need at least 3 unassigned/pool cases');
    for (const [method, config] of methodsToTest) {
      const r = await api('/allocations/preview', {
        method: 'POST',
        headers: mgmtHeaders,
        body: JSON.stringify({
          method_code: method,
          case_ids: testCaseIds,
          executive_ids: testExecIds,
          config,
        }),
      });
      assert.equal(r.status, 201, `Preview failed for ${method}: ${r.text}`);
      assert.ok(r.json.data.batch_id, `Missing batch_id for ${method}`);
      assert.ok(r.json.data.preview_token, `Missing preview_token for ${method}`);
      const d = r.json.data;
      assert.equal(
        d.allocated_cases_count + d.unallocated.length + d.excluded.length,
        testCaseIds.length,
        `Case accounting mismatch for ${method}`
      );
    }
  });

  await test('Allocation', 'ALL-02', 'Preview equals commit exactly and invalid preview_token is rejected', async () => {
    const pRes = await api('/allocations/preview', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        method_code: 'POS_BALANCED',
        case_ids: testCaseIds.slice(0, 2),
        executive_ids: testExecIds.slice(0, 2),
        config: { allow_capacity_override: true },
      }),
    });
    assert.equal(pRes.status, 201, `Preview failed: ${pRes.text}`);
    const { batch_id, preview_token, sample_assignments } = pRes.json.data;
    assert.ok(sample_assignments.length >= 1, 'Expected at least 1 simulated row to commit');

    // Tampered token must fail with 409
    const badCommit = await api(`/allocations/${batch_id}/commit`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ preview_token: 'tampered_token' }),
    });
    assert.equal(badCommit.status, 409);

    const okCommit = await api(`/allocations/${batch_id}/commit`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `all-02-${Date.now()}` },
      body: JSON.stringify({ preview_token, override_capacity_violations: true }),
    });
    assert.equal(okCommit.status, 200, `Commit failed: ${okCommit.text}`);

    for (const row of sample_assignments) {
      const cDet = await api(`/cases/${row.case_id}`, { headers: mgmtHeaders });
      assert.equal(cDet.json.data.case.current_owner_id, row.executive_id);
    }
  });

  await test('Allocation', 'ALL-03', 'RANDOM_SHUFFLE with same seed_hex produces identical deterministic plan', async () => {
    const remainingCases = testCaseIds.slice(2, 6);
    if (remainingCases.length < 2) return;
    const fixedSeed = 'a1b2c3d4e5f60718a1b2c3d4e5f60718';
    const [r1, r2] = await Promise.all([
      api('/allocations/preview', {
        method: 'POST',
        headers: mgmtHeaders,
        body: JSON.stringify({
          method_code: 'RANDOM_SHUFFLE',
          case_ids: remainingCases,
          executive_ids: testExecIds,
          config: { allow_capacity_override: true, seed_hex: fixedSeed },
        }),
      }),
      api('/allocations/preview', {
        method: 'POST',
        headers: mgmtHeaders,
        body: JSON.stringify({
          method_code: 'RANDOM_SHUFFLE',
          case_ids: remainingCases,
          executive_ids: testExecIds,
          config: { allow_capacity_override: true, seed_hex: fixedSeed },
        }),
      }),
    ]);
    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    assert.equal(r1.json.data.seed_hex, fixedSeed);
    assert.deepEqual(
      r1.json.data.sample_assignments.map((x) => `${x.case_id}:${x.executive_id}`),
      r2.json.data.sample_assignments.map((x) => `${x.case_id}:${x.executive_id}`)
    );
  });

  // -------------------------------------------------------------------------
  // 4. RELEASE & TRANSFER TESTS
  // -------------------------------------------------------------------------
  console.log('4. Release & Transfer Tests');
  await test('Releases', 'REL-01', 'Employee release request -> Management approval -> Ready-to-Assign transition', async () => {
    const myCasesRes = await api('/cases?per_page=50', { headers: empHeaders });
    assert.equal(myCasesRes.status, 200);
    const myActive = myCasesRes.json.data.find((c) => c.case_status === 'ACTIVE' && !c.is_locked);
    assert.ok(myActive, 'Employee needs at least 1 unlocked ACTIVE case');

    const reasonsRes = await api('/release-reasons', { headers: empHeaders });
    const reasonId = reasonsRes.json.data[0].id;

    const createRel = await api('/releases', {
      method: 'POST',
      headers: { ...empHeaders, 'Idempotency-Key': `rel-01-${Date.now()}` },
      body: JSON.stringify({
        case_ids: [myActive.id],
        release_reason_id: reasonId,
        remarks: 'QA workflow verification release',
        last_action_feedback: 'Customer shifted outside collection zone',
      }),
    });
    assert.equal(createRel.status, 201, `Release submit failed: ${createRel.text}`);
    const relId = createRel.json.data.created_ids?.[0];
    assert.ok(relId, 'Expected created release request ID');

    // Employee self-approval MUST be blocked with 403
    const selfApprove = await api(`/releases/${relId}/approve`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({ notes: 'Self approve attempt' }),
    });
    assert.equal(selfApprove.status, 403);

    // Management approval moves case to READY_TO_ASSIGN and closes ownership interval
    const mgmtApprove = await api(`/releases/${relId}/approve`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `rel-01-app-${Date.now()}` },
      body: JSON.stringify({ notes: 'Approved in QA suite' }),
    });
    assert.equal(mgmtApprove.status, 200);

    const afterCase = await api(`/cases/${myActive.id}`, { headers: mgmtHeaders });
    assert.equal(afterCase.json.data.case.case_status, 'READY_TO_ASSIGN');
    assert.equal(afterCase.json.data.case.current_owner_id, null);
  });

  await test('Reassign Paid Cases', 'REAS-01', 'Preview & commit Paid case reassignment closes open interval, keeps historical credit & stores 10-field history', async () => {
    const eligRes = await api('/reassign-paid-cases/eligible?per_page=50', { headers: mgmtHeaders });
    assert.equal(eligRes.status, 200);
    const elig = eligRes.json.data.find((e) => e.reassignment_count === 0) ?? eligRes.json.data[0];
    assert.ok(elig, 'Expected at least 1 eligible Paid case for reassignment');

    const targetExec =
      activeEmps.find(
        (e) =>
          e.id !== elig.current_owner_id &&
          e.authorized_clients?.some((cl) => cl.id === elig.client_id)
      ) ??
      activeEmps.find((e) => e.authorized_clients?.some((cl) => cl.id === elig.client_id)) ??
      activeEmps[0];
    assert.ok(targetExec, 'Need an active authorized target employee');

    const beforeCase = await api(`/cases/${elig.case_id}`, { headers: mgmtHeaders });
    assert.equal(beforeCase.status, 200);
    const beforeOhCount = beforeCase.json.data.ownership_history.length;
    const beforeSettlement = beforeCase.json.data.case.settlement_status;
    const beforeTxSnapshot = beforeCase.json.data.payments.map((p) => ({
      id: p.id,
      attributed_owner_id: p.attributed_owner_id,
      amount: p.amount,
      decision_status: p.decision_status,
    }));

    const previewPayload = {
      case_ids: [elig.case_id],
      target_executive_id: targetExec.id,
      reason: 'QA additional residual charges collection verification',
    };

    const prevRes = await api('/reassign-paid-cases/preview', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify(previewPayload),
    });
    assert.equal(prevRes.status, 200, `Preview failed: ${prevRes.text}`);
    assert.equal(prevRes.json.data.summary.case_count, 1);
    assert.equal(prevRes.json.data.items[0].case_id, elig.case_id);
    assert.ok(Array.isArray(prevRes.json.data.guarantees) && prevRes.json.data.guarantees.length >= 4);

    const commitRes = await api('/reassign-paid-cases/commit', {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `reas-01-${Date.now()}` },
      body: JSON.stringify(previewPayload),
    });
    assert.equal(commitRes.status, 201, `Commit failed: ${commitRes.text}`);
    assert.equal(commitRes.json.data.reassigned_count, 1);

    const rec = commitRes.json.data.reassignments[0];
    assert.ok(rec.reassignment_code, 'Missing Reassignment ID');
    assert.equal(rec.agreement_id, elig.agreement_id);
    assert.equal(rec.new_executive_id, targetExec.id);
    assert.ok(rec.reassigned_by, 'Missing Reassigned By');
    assert.ok(rec.reassigned_date_ist && rec.reassigned_time_ist, 'Missing IST date/time');
    assert.equal(rec.reason, previewPayload.reason);
    assert.ok(rec.new_ownership_history_id, 'Missing New Ownership Reference');

    const afterCase = await api(`/cases/${elig.case_id}`, { headers: mgmtHeaders });
    assert.equal(afterCase.status, 200);
    assert.equal(afterCase.json.data.case.current_owner_id, targetExec.id);
    assert.equal(
      afterCase.json.data.case.settlement_status,
      beforeSettlement,
      'Reassignment must never auto-change settlement status'
    );
    assert.equal(afterCase.json.data.ownership_history.length, beforeOhCount + 1);
    const openNow = afterCase.json.data.ownership_history.filter((o) => o.released_at === null);
    assert.equal(openNow.length, 1);
    assert.equal(openNow[0].owner_id, targetExec.id);
    assert.equal(openNow[0].assignment_type, 'REASSIGN_PAID_CASE');

    for (const prevTx of beforeTxSnapshot) {
      const currTx = afterCase.json.data.payments.find((p) => p.id === prevTx.id);
      assert.equal(currTx?.attributed_owner_id, prevTx.attributed_owner_id, 'Historical attribution must never change');
      assert.equal(currTx?.amount, prevTx.amount);
      assert.equal(currTx?.decision_status, prevTx.decision_status);
    }

    const histCsv = await api('/reassign-paid-cases/history/export', { headers: mgmtHeaders });
    assert.equal(histCsv.status, 200);
    assert.ok(
      histCsv.text.includes('Reassignment ID') &&
        histCsv.text.includes('Previous Ownership Reference') &&
        histCsv.text.includes('New Ownership Reference') &&
        histCsv.text.includes(rec.reassignment_code)
    );
  });

  await test('Reassign Paid Cases', 'REAS-02', 'Explicit Management settled-case reopening requires reason & records audit', async () => {
    const eligRes = await api('/reassign-paid-cases/eligible?per_page=50', { headers: mgmtHeaders });
    assert.equal(eligRes.status, 200);
    const settledCase = eligRes.json.data.find((e) => e.settlement_status === 'CONFIRMED_SETTLED');
    assert.ok(settledCase, 'Expected a CONFIRMED_SETTLED case for reopen test');

    const badReopen = await api(`/cases/${settledCase.case_id}/reopen-settled`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ reason: 'no' }),
    });
    assert.equal(badReopen.status, 422);

    const okReopen = await api(`/cases/${settledCase.case_id}/reopen-settled`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `reas-02-${Date.now()}` },
      body: JSON.stringify({ reason: 'Additional bounce recovery cycle approved by Management' }),
    });
    assert.equal(okReopen.status, 200, `Reopen failed: ${okReopen.text}`);
    assert.ok(
      ['UNSETTLED', 'PARTIAL_PAID', 'PENDING_CONFIRMATION'].includes(okReopen.json.data.settlement_status),
      `Unexpected settlement_status after reopen: ${okReopen.json.data.settlement_status}`
    );
    assert.equal(okReopen.json.data.is_locked, false);

    const afterDet = await api(`/cases/${settledCase.case_id}`, { headers: mgmtHeaders });
    assert.equal(afterDet.status, 200);
    assert.ok(
      afterDet.json.data.case_status_history.some((h) => h.source_event === 'SETTLED_CASE_REOPENED'),
      'Expected SETTLED_CASE_REOPENED entry in case_status_history'
    );
  });

  // -------------------------------------------------------------------------
  // 5. SECURITY & TWO-ROLE RBAC TESTS
  // -------------------------------------------------------------------------
  console.log('5. Security & Two-Role RBAC Tests');
  await test('Security', 'SEC-01', 'Employee cannot access another employee cases or restricted admin endpoints', async () => {
    const otherCase = allCases.find((c) => c.current_owner_id && c.current_owner_id !== empUser.id);
    if (otherCase) {
      const r = await api(`/cases/${otherCase.id}`, { headers: empHeaders });
      assert.equal(r.status, 403);
    }
    for (const [method, endpoint] of [
      ['GET', '/users'],
      ['GET', '/audit'],
      ['GET', '/dashboard/management'],
      ['POST', '/dashboard/reconcile'],
      ['GET', '/intelligence'],
      ['GET', '/reports/catalog'],
      ['POST', '/allocations/preview'],
      ['GET', '/reassign-paid-cases/eligible'],
      ['GET', '/reassign-paid-cases/history'],
      ['POST', '/reassign-paid-cases/preview'],
      ['POST', '/reassign-paid-cases/commit'],
      ['POST', '/cases/1/reopen-settled'],
      ['GET', '/targets'],
      ['POST', '/targets'],
      ['GET', '/clients/1/bucket-rules'],
      ['PUT', '/clients/1/bucket-rules'],
      ['GET', '/ownership/ledger'],
      ['GET', '/ownership/ledger/export'],
      ['GET', '/exports/pivot-master.csv'],
    ]) {
      const res = await api(endpoint, {
        method,
        headers: empHeaders,
        body: method === 'POST' || method === 'PUT' ? '{}' : undefined,
      });
      assert.equal(res.status, 403, `Expected 403 for Employee on ${method} ${endpoint}`);
      assert.equal(res.json.error.code, 'FORBIDDEN_ROLE');
    }
  });

  await test('Security', 'SEC-02', 'Unauthenticated requests fail closed with 401', async () => {
    const r = await api('/cases');
    assert.equal(r.status, 401);
  });

  // -------------------------------------------------------------------------
  // 6. REPORTING & FINANCIAL RECONCILIATION TESTS
  // -------------------------------------------------------------------------
  console.log('6. Reporting & Reconciliation Tests');
  await test('Reporting', 'REP-01', 'Dashboard POS equals unique cases register POS & Reconciliation Check passes', async () => {
    const [dashRes, regRes] = await Promise.all([
      api('/dashboard/management', { headers: mgmtHeaders }),
      api('/cases?per_page=200', { headers: mgmtHeaders }),
    ]);
    assert.equal(dashRes.status, 200);
    assert.equal(regRes.status, 200);

    const dash = dashRes.json.data;
    assert.equal(dash.reconciliation.is_reconciled, true);
    assert.equal(dash.reconciliation.pos_unique_verified, true);
    assert.equal(dash.reconciliation.dac_ecs_special_isolated, true);
    assert.equal(dash.kpis.total_cases, regRes.json.meta.total);
    assert.equal(dash.kpis.total_pos, regRes.json.meta.total_pos);
    assert.equal(dash.facets.executive_selector_visible, false);

    const recPost = await api('/dashboard/reconcile', {
      method: 'POST',
      headers: mgmtHeaders,
      body: '{}',
    });
    assert.equal(recPost.status, 200);
    assert.equal(recPost.json.data.is_reconciled, true);
  });

  await test('Reporting', 'REP-02', 'All 29 Collection Reports return 200, legacy rollback report removed, CSV separates DAC/ECS/SPECIAL', async () => {
    const cat = await api('/reports/catalog', { headers: mgmtHeaders });
    assert.equal(cat.status, 200);
    assert.equal(cat.json.data.length, 29);
    for (const key of [
      'reassigned_paid_cases',
      'reassignment_history',
      'new_dac_after_reassignment',
      'executive_historical_attribution',
      'city_emi_performance',
      'emi_shortfall_analysis',
      'target_drr_tracker',
      'pivot_master_portfolio',
    ]) {
      assert.ok(cat.json.data.some((r) => r.key === key), `Missing required report ${key}`);
    }
    for (const item of cat.json.data) {
      const rr = await api(`/reports/${item.key}`, { headers: mgmtHeaders });
      assert.equal(rr.status, 200, `Report ${item.key} failed`);
    }
    const oldRb = await api('/reports/rollback_city_bucket', { headers: mgmtHeaders });
    assert.equal(oldRb.status, 404, 'Removed rollback_city_bucket report must return 404');

    const csv = await api('/reports/city_bucket_collection/export', { headers: mgmtHeaders });
    assert.equal(csv.status, 200);
    assert.ok(csv.text.includes('DAC Paid') && csv.text.includes('ECS Paid') && csv.text.includes('SPECIAL Paid'));
  });

  await test('Reporting', 'REP-03', 'C3+M2 Paid+Unpaid+Unclassified === Total & M1 category sort modes', async () => {
    const [dDefault, dPayState, dBucketAsc, dUnpaidPosDesc] = await Promise.all([
      api('/dashboard/management', { headers: mgmtHeaders }),
      api('/dashboard/management?drill_level=PAYMENT_STATE', { headers: mgmtHeaders }),
      api('/dashboard/management?drill_level=BUCKET&sort_by=bucket_asc', { headers: mgmtHeaders }),
      api('/dashboard/management?drill_level=CITY&sort_by=unpaid_pos_desc', { headers: mgmtHeaders }),
    ]);
    assert.equal(dDefault.status, 200);
    assert.equal(dPayState.status, 200);
    assert.equal(dBucketAsc.status, 200);
    assert.equal(dUnpaidPosDesc.status, 200);

    const k = dDefault.json.data.kpis;
    assert.equal(k.paid_cases + k.unpaid_cases + k.unclassified_cases, k.total_cases, 'C3+M2 exact case sum failed');
    assert.ok(
      dPayState.json.data.hierarchy.rows.some((r) => r.dim_key === 'UNCLASSIFIED'),
      'Expected UNCLASSIFIED row in PAYMENT_STATE drill'
    );

    const cityRows = dUnpaidPosDesc.json.data.hierarchy.rows;
    for (let i = 1; i < cityRows.length; i++) {
      assert.ok(Number(cityRows[i - 1].unpaid_pos) >= Number(cityRows[i].unpaid_pos), 'unpaid_pos_desc not sorted');
    }
  });

  await test('Reporting', 'REP-04', 'N2 Employee dashboard breakdown (unpaid, city, bucket, reassigned paid) & notifications', async () => {
    const [empDash, empNotif, mgmtNotif] = await Promise.all([
      api('/dashboard/employee', { headers: empHeaders }),
      api('/notifications', { headers: empHeaders }),
      api('/notifications', { headers: mgmtHeaders }),
    ]);
    assert.equal(empDash.status, 200);
    assert.equal(empNotif.status, 200);
    assert.equal(mgmtNotif.status, 200);
    const ed = empDash.json.data;
    assert.ok(Array.isArray(ed.unpaid_records), 'Expected unpaid_records array');
    assert.ok(Array.isArray(ed.city_breakdown), 'Expected city_breakdown array');
    assert.ok(Array.isArray(ed.bucket_breakdown), 'Expected bucket_breakdown array');
    assert.equal(ed.dac_rollback_collection, undefined, 'Legacy dac_rollback_collection must be removed');
    assert.equal(typeof ed.reassigned_paid_cases, 'number');
    assert.equal(typeof ed.reassigned_paid_pos, 'string');
    assert.ok(typeof ed.unpaid_payments_count === 'number');
    assert.equal(typeof ed.team_paid_pos, 'string');
    assert.equal(typeof ed.team_rollback_pos, 'string');
    assert.equal(typeof ed.full_emis_total, 'number');
  });

  // -------------------------------------------------------------------------
  // 7. BANKING EMI RESOLUTION, BUCKET RULES & MULTI-TARGET DRR TESTS
  // -------------------------------------------------------------------------
  console.log('7. Banking EMI Resolution, Bucket Rules & Multi-Target DRR Tests');

  await test('EMI & DRR', 'EMI-01', 'Approx Foreclosure = POS + BCC + Penal & Master Import auto-calculates when blank', async () => {
    const templateRes = await api('/imports/template', { headers: mgmtHeaders });
    assert.equal(templateRes.status, 200);
    assert.ok(templateRes.text.includes('bcc_pending') && templateRes.text.includes('penal_pending'));

    const clientsRes = await api('/clients?per_page=10', { headers: mgmtHeaders });
    const clientId = clientsRes.json.data[0].id;
    const agrId = `TEST-FC-${Date.now()}`;

    const upload = await api('/imports/master/upload', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        client_id: clientId,
        file_name: `emi_test_${Date.now()}.csv`,
        rows: [
          {
            agreement_id: agrId,
            customer_name: 'Ramesh Verma',
            mobile_number: '9820099111',
            city: 'Pune',
            bucket: '0',
            emi_amount: '2500.00',
            principal_outstanding: '10000.00',
            bcc_pending: '1250.50',
            penal_pending: '749.50',
            approximate_foreclosure_amount: '',
          },
        ],
      }),
    });
    assert.equal(upload.status, 201);
    const batchId = upload.json.data.batch_id;

    const val = await api(`/imports/${batchId}/validate`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        mapping: {
          agreement_id: 'agreement_id',
          customer_name: 'customer_name',
          mobile_number: 'mobile_number',
          city: 'city',
          bucket: 'bucket',
          emi_amount: 'emi_amount',
          principal_outstanding: 'principal_outstanding',
          bcc_pending: 'bcc_pending',
          penal_pending: 'penal_pending',
          approximate_foreclosure_amount: 'approximate_foreclosure_amount',
        },
      }),
    });
    assert.equal(val.status, 200);
    assert.equal(val.json.data.batch.new_cases_count, 1);

    const commit = await api(`/imports/${batchId}/commit`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `emi01-${Date.now()}` },
      body: JSON.stringify({ skip_invalid_rows: false }),
    });
    assert.equal(commit.status, 200);

    const caseSearch = await api(`/cases?q=${encodeURIComponent(agrId)}`, { headers: mgmtHeaders });
    assert.equal(caseSearch.status, 200);
    const created = caseSearch.json.data.find((c) => c.agreement_id === agrId);
    assert.ok(created, 'Imported case must exist');
    assert.equal(created.bucket, 'B0');
    assert.equal(created.bcc_pending, '1250.50');
    assert.equal(created.penal_pending, '749.50');
    assert.equal(created.approximate_foreclosure_amount, '12000.00');
  });

  await test('EMI & DRR', 'EMI-02', 'POS-capped Full EMIs, Main vs Team POS-clear, 1 EMI shortfall & Rollback excluding Settlement', async () => {
    const [casesList, paidRes] = await Promise.all([
      api('/cases?per_page=200', { headers: mgmtHeaders }),
      api('/payments?queue=PAID&per_page=200', { headers: mgmtHeaders }),
    ]);
    assert.equal(casesList.status, 200);
    assert.equal(paidRes.status, 200);
    const all = casesList.json.data;
    const paidTxs = paidRes.json.data;
    const capTx = paidTxs.find((p) => p.source_reference === 'UTR-POSCAP-1EMI-4000');
    const posClrTx = paidTxs.find((p) => p.source_reference === 'UTR-POSCLR-MAIN-ONLY');
    const shortTx = paidTxs.find((p) => p.source_reference === 'UTR-SHORT-1EMI-800');

    assert.ok(capTx && posClrTx && shortTx, 'Demo EMI edge-case payments must be seeded');

    const [capDetail, posClrDetail, shortDetail] = await Promise.all([
      api(`/cases/${capTx.case_id}`, { headers: mgmtHeaders }),
      api(`/cases/${posClrTx.case_id}`, { headers: mgmtHeaders }),
      api(`/cases/${shortTx.case_id}`, { headers: mgmtHeaders }),
    ]);

    assert.equal(capDetail.json.data.emi_analytics.full_emis_paid, 1, 'DAC 4000 capped at POS 3000 / EMI 2000 must be 1 EMI');
    assert.equal(capDetail.json.data.emi_analytics.qualifies_main_rollback, true, 'POS cleared case qualifies for Main Rollback');

    assert.equal(posClrDetail.json.data.emi_analytics.is_pos_cleared, true);
    assert.equal(posClrDetail.json.data.emi_analytics.qualifies_main_paid, true, 'POS clear < 1 EMI counts for Main Paid');
    assert.equal(posClrDetail.json.data.emi_analytics.qualifies_team_paid, false, 'POS clear < 1 EMI excluded from Team Paid');
    assert.equal(posClrDetail.json.data.emi_analytics.qualifies_team_rollback, false);

    assert.equal(shortDetail.json.data.emi_analytics.emi_1_short, '200.00', 'DAC 800 on 1000 EMI must have 200.00 1-EMI shortfall');
    assert.equal(shortDetail.json.data.emi_analytics.next_emi_step, 1);

    // Ensure settled cases without 2+ EMIs/foreclosure are excluded from Rollback
    const settled = all.find((c) => c.settlement_status === 'CONFIRMED_SETTLED');
    if (settled) {
      const settledDet = await api(`/cases/${settled.id}`, { headers: mgmtHeaders });
      const ea = settledDet.json.data.emi_analytics;
      assert.equal(ea.qualifies_main_paid, true, 'Settled case must count toward Main Paid');
      assert.equal(ea.qualifies_team_paid, true, 'Settled case must count toward Team Paid');
      assert.equal(ea.qualifies_main_rollback, false, 'Settled case must be excluded from Main Rollback');
      assert.equal(ea.qualifies_team_rollback, false, 'Settled case must be excluded from Team Rollback');
    }
  });

  await test('EMI & DRR', 'EMI-03', 'City Priority Matrix sorted DESC by loan count + Client Bucket Rules GET/PUT', async () => {
    const dash = await api('/dashboard/management', { headers: mgmtHeaders });
    assert.equal(dash.status, 200);
    const cities = dash.json.data.city_performance;
    assert.ok(Array.isArray(cities) && cities.length >= 2);
    for (let i = 1; i < cities.length; i++) {
      assert.ok(cities[i - 1].case_count >= cities[i].case_count, 'Cities must be sorted DESC by unique loan count');
      assert.equal(cities[i - 1].priority_rank, i);
    }

    const clientsRes = await api('/clients?per_page=10', { headers: mgmtHeaders });
    const cid = clientsRes.json.data[0].id;
    const rulesGet = await api(`/clients/${cid}/bucket-rules`, { headers: mgmtHeaders });
    assert.equal(rulesGet.status, 200);
    assert.ok(rulesGet.json.data.rules.some((r) => r.bucket_code === 'B0' && r.required_emis === 1));
    assert.ok(rulesGet.json.data.rules.some((r) => r.bucket_code === 'B5' && r.required_emis === 6));

    const rulesUpdate = rulesGet.json.data.rules.map((r) =>
      r.bucket_code === 'RECOVERY' ? { ...r, display_label: 'Recovery Standard (1 EMI)' } : r
    );
    const rulesPut = await api(`/clients/${cid}/bucket-rules`, {
      method: 'PUT',
      headers: mgmtHeaders,
      body: JSON.stringify({ rules: rulesUpdate }),
    });
    assert.equal(rulesPut.status, 200);
  });

  await test('EMI & DRR', 'EMI-04', 'Multi-Target CRUD & City-level Needed POS / DRR calculations', async () => {
    const now = new Date();
    const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const lastDay = new Date(now.getUTCFullYear(), now.getUTCMonth() + 1, 0).getUTCDate();
    const createRes = await api('/targets', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        target_name: 'QA Stretch Target 95%',
        target_month: ym,
        target_percentage: 95,
        start_date: `${ym}-01`,
        end_date: `${ym}-${String(lastDay).padStart(2, '0')}`,
        target_scope: 'BOTH',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdId = createRes.json.data.id;

    const dash = await api(`/dashboard/management?target_month=${ym}`, { headers: mgmtHeaders });
    assert.equal(dash.status, 200);
    const evalItem = dash.json.data.banking_summary.target_evaluations.find((t) => t.target_id === createdId);
    assert.ok(evalItem, 'Newly created target must appear in banking_summary.target_evaluations');
    assert.ok(Number(evalItem.target_pos) > 0);
    assert.ok(evalItem.remaining_days >= 1);
    assert.ok(dash.json.data.city_performance[0].target_evaluations.some((t) => t.target_id === createdId));

    const patchRes = await api(`/targets/${createdId}`, {
      method: 'PATCH',
      headers: mgmtHeaders,
      body: JSON.stringify({ target_percentage: 90, is_active: true }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.data.target_percentage, '90.00');

    const delRes = await api(`/targets/${createdId}`, {
      method: 'DELETE',
      headers: mgmtHeaders,
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.data.deleted, true);
  });

  await test('EMI & DRR', 'EMI-05', 'Total Paid = DAC + ECS + SPECIAL, Remaining POS/FC subtraction & Total EMI = Total / EMI across case and reports', async () => {
    const clientsRes = await api('/clients?per_page=10', { headers: mgmtHeaders });
    const clientId = clientsRes.json.data[0].id;
    const uniq = Date.now();
    const agrId = `TEST-TOT-${uniq}`;

    const upCase = await api('/imports/master/upload', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        client_id: clientId,
        file_name: `emi05_case_${uniq}.csv`,
        rows: [
          {
            agreement_id: agrId,
            customer_name: 'Vikram Deshmukh',
            mobile_number: '9820055444',
            city: 'Pune',
            bucket: 'B1',
            emi_amount: '2000.00',
            principal_outstanding: '5000.00',
            bcc_pending: '600.00',
            penal_pending: '400.00',
            approximate_foreclosure_amount: '',
          },
        ],
      }),
    });
    assert.equal(upCase.status, 201);
    const caseBatchId = upCase.json.data.batch_id;

    const valCase = await api(`/imports/${caseBatchId}/validate`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ mapping: {} }),
    });
    assert.equal(valCase.status, 200);
    assert.equal(valCase.json.data.batch.new_cases_count, 1);

    const comCase = await api(`/imports/${caseBatchId}/commit`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `emi05-case-${uniq}` },
      body: JSON.stringify({ skip_invalid_rows: false }),
    });
    assert.equal(comCase.status, 200);

    const caseSearch = await api(`/cases?q=${encodeURIComponent(agrId)}`, { headers: mgmtHeaders });
    const created = caseSearch.json.data.find((c) => c.agreement_id === agrId);
    assert.ok(created, 'EMI-05 case must exist');
    assert.equal(created.approximate_foreclosure_amount, '6000.00');

    const targetExec =
      activeEmps.find((e) => e.authorized_clients?.some((cl) => cl.id === clientId)) || activeEmps[0];
    const allocPrev = await api('/allocations/preview', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        method_code: 'EQUAL',
        case_ids: [created.id],
        executive_ids: [targetExec.id],
        config: { allow_capacity_override: true },
      }),
    });
    assert.equal(allocPrev.status, 201, `Allocation preview failed: ${allocPrev.text}`);

    const allocCommit = await api(`/allocations/${allocPrev.json.data.batch_id}/commit`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `emi05-alloc-${uniq}` },
      body: JSON.stringify({
        preview_token: allocPrev.json.data.preview_token,
        override_capacity_violations: true,
      }),
    });
    assert.equal(allocCommit.status, 200, `Allocation commit failed: ${allocCommit.text}`);

    const detBefore = await api(`/cases/${created.id}`, { headers: mgmtHeaders });
    const openIv = detBefore.json.data.ownership_history.find((o) => o.released_at === null);
    assert.ok(openIv, 'Expected open ownership interval after allocation');

    const istMs = Date.parse(openIv.assigned_at) + 3600_000 + 19800_000;
    const istD = new Date(istMs);
    const pDate = istD.toISOString().slice(0, 10);
    const pTime = istD.toISOString().slice(11, 16);

    const payUp = await api('/payments/import/upload', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        client_id: clientId,
        file_name: `emi05_pay_${uniq}.csv`,
        rows: [
          {
            agreement_id: agrId,
            source_reference: `QA-EMI05-DAC-${uniq}`,
            amount: '1500.00',
            payment_type: 'DAC',
            payment_date: pDate,
            payment_time: pTime,
            decision: 'PAID',
          },
          {
            agreement_id: agrId,
            source_reference: `QA-EMI05-ECS-${uniq}`,
            amount: '1500.00',
            payment_type: 'ECS',
            payment_date: pDate,
            payment_time: pTime,
            decision: 'PAID',
          },
          {
            agreement_id: agrId,
            source_reference: `QA-EMI05-SPC-${uniq}`,
            amount: '2000.00',
            payment_type: 'SPECIAL',
            payment_date: pDate,
            payment_time: pTime,
            decision: 'PAID',
          },
        ],
      }),
    });
    assert.equal(payUp.status, 201);
    const payBatchId = payUp.json.data.batch_id;

    const payVal = await api(`/payments/import/${payBatchId}/validate`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ mapping: {} }),
    });
    assert.equal(payVal.status, 200);
    assert.equal(payVal.json.data.batch.valid_rows, 3);

    const payCom = await api(`/payments/import/${payBatchId}/commit`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `emi05-pay-${uniq}` },
      body: JSON.stringify({ skip_invalid_rows: false }),
    });
    assert.equal(payCom.status, 200);
    assert.equal(payCom.json.data.inserted_transactions, 3);

    const detAfter = await api(`/cases/${created.id}`, { headers: mgmtHeaders });
    const ea = detAfter.json.data.emi_analytics;
    assert.equal(ea.dac_paid, '1500.00', 'DAC paid must stay strictly isolated');
    assert.equal(ea.ecs_paid, '1500.00', 'ECS paid must stay strictly isolated');
    assert.equal(ea.special_paid, '2000.00', 'SPECIAL paid must stay strictly isolated');
    assert.equal(ea.total_paid_amount, '5000.00', 'Total Paid must equal DAC + ECS + SPECIAL');
    assert.equal(ea.total_emis, '2.50', 'Total EMI must equal Total Paid / EMI (5000 / 2000 = 2.50)');
    assert.equal(ea.full_emis_paid, 2, 'POS-capped full EMIs must be floor(min(5000,5000)/2000) = 2');
    assert.equal(ea.remaining_pos, '0.00', 'Remaining POS = 5000 - 5000 = 0.00');
    assert.equal(ea.is_pos_cleared, true);
    assert.equal(ea.remaining_foreclosure, '1000.00', 'Remaining Foreclosure = 6000 - 5000 = 1000.00');
    assert.equal(ea.is_foreclosed, false);
    assert.equal(ea.qualifies_main_rollback, true);
    assert.equal(ea.qualifies_team_rollback, true);

    const [repCityEmi, repShort, repCityBkt] = await Promise.all([
      api('/reports/city_emi_performance', { headers: mgmtHeaders }),
      api('/reports/emi_shortfall_analysis', { headers: mgmtHeaders }),
      api('/reports/city_bucket_collection', { headers: mgmtHeaders }),
    ]);
    assert.equal(repCityEmi.status, 200);
    assert.equal(repShort.status, 200);
    assert.equal(repCityBkt.status, 200);

    const cityKeys = new Set(repCityEmi.json.data.columns.map((c) => c.key));
    for (const reqKey of ['dac_collection', 'ecs_collection', 'special_collection', 'total_paid_collection', 'total_remaining_pos', 'total_remaining_foreclosure', 'total_emis_sum']) {
      assert.ok(cityKeys.has(reqKey), `city_emi_performance missing column ${reqKey}`);
    }
    const shortKeys = new Set(repShort.json.data.columns.map((c) => c.key));
    for (const reqKey of ['dac_paid', 'ecs_paid', 'special_paid', 'total_paid_amount', 'remaining_pos', 'remaining_foreclosure', 'total_emis']) {
      assert.ok(shortKeys.has(reqKey), `emi_shortfall_analysis missing column ${reqKey}`);
    }
    const bktKeys = new Set(repCityBkt.json.data.columns.map((c) => c.key));
    for (const reqKey of ['dac_paid', 'ecs_paid', 'special_paid', 'total_paid']) {
      assert.ok(bktKeys.has(reqKey), `city_bucket_collection missing column ${reqKey}`);
    }
  });

  await test('Ownership', 'OWN-04', 'Ownership Ledger tracks Never-Assigned, Single-Owner, Multi-Owner handovers, IST intervals & CSV export', async () => {
    const [casesLedger, intervalsLedger, multiLedger, neverLedger, csvRes] = await Promise.all([
      api('/ownership/ledger?view=cases&per_page=200', { headers: mgmtHeaders }),
      api('/ownership/ledger?view=intervals&per_page=200', { headers: mgmtHeaders }),
      api('/ownership/ledger?view=cases&ownership_filter=MULTI_OWNER&per_page=200', { headers: mgmtHeaders }),
      api('/ownership/ledger?view=cases&ownership_filter=NEVER_ASSIGNED&per_page=200', { headers: mgmtHeaders }),
      api('/ownership/ledger/export?view=intervals', { headers: mgmtHeaders }),
    ]);
    assert.equal(casesLedger.status, 200);
    assert.equal(intervalsLedger.status, 200);
    assert.equal(multiLedger.status, 200);
    assert.equal(neverLedger.status, 200);
    assert.equal(csvRes.status, 200);

    const s = casesLedger.json.data.summary;
    assert.equal(
      s.never_assigned_cases + s.single_owner_cases + s.multi_owner_cases,
      s.total_cases,
      'Ownership depth buckets must sum exactly to total_cases'
    );
    assert.equal(s.open_intervals + s.closed_intervals, s.total_intervals);
    assert.ok(s.multi_owner_cases >= 1, 'Expected at least 1 multi-owner handover case');

    for (const row of multiLedger.json.data.rows) {
      assert.ok(row.owner_count >= 2, `MULTI_OWNER filter returned owner_count=${row.owner_count}`);
      assert.ok(Array.isArray(row.intervals) && row.intervals.length === row.owner_count);
    }
    for (const row of neverLedger.json.data.rows) {
      assert.equal(row.owner_count, 0);
      assert.equal(row.never_assigned, true);
    }
    for (const iv of intervalsLedger.json.data.rows.slice(0, 10)) {
      assert.ok(iv.assigned_ist.endsWith('IST'), `Expected IST formatted assigned_ist, got ${iv.assigned_ist}`);
      assert.ok(iv.released_ist === 'Active Now' || iv.released_ist.endsWith('IST'));
      assert.ok(typeof iv.duration_days === 'number' && iv.duration_days >= 0);
    }
    assert.ok(
      csvRes.text.includes('Interval Ref') &&
        csvRes.text.includes('Held From (IST)') &&
        csvRes.text.includes('Held To (IST)')
    );
  });

  await test('EMI & DRR', 'EMI-06', 'City expandable POS/EMI size ranges, 0-case active staff coverage, Cases ownership filter & Pivot CSV', async () => {
    const clientsRes = await api('/clients?per_page=10', { headers: mgmtHeaders });
    const cid = clientsRes.json.data[0].id;
    const uniq = Date.now();
    const idleCode = `EMP-IDLE-${String(uniq).slice(-4)}`;
    const createEmp = await api('/users', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        employee_code: idleCode,
        full_name: 'QA Unassigned Executive',
        email: `idle.${uniq}@mahavtaar.local`,
        mobile_number: `981${String(uniq).slice(-7)}`,
        password: 'Mahavtaar#2026',
        city: 'Pune',
        role: 'EMPLOYEE',
        client_ids: [cid],
        max_active_cases: 50,
        max_active_pos: '2500000.00',
      }),
    });
    assert.equal(createEmp.status, 201, `Create idle employee failed: ${createEmp.text}`);
    const idleEmpId = createEmp.json.data.id;

    const dash = await api('/dashboard/management', { headers: mgmtHeaders });
    assert.equal(dash.status, 200);

    // Check every City row reconciles assignment, payment splits, POS ranges & EMI ranges
    for (const cityRow of dash.json.data.city_performance) {
      assert.equal(
        cityRow.assigned_cases + cityRow.unassigned_cases,
        cityRow.case_count,
        `City ${cityRow.city} assigned + unassigned must equal case_count`
      );
      assert.equal(
        cityRow.paid_cases + cityRow.unpaid_cases + cityRow.unclassified_cases,
        cityRow.case_count,
        `City ${cityRow.city} paid + unpaid + unclassified must equal case_count`
      );
      assert.equal(cityRow.pos_ranges.length, 5, 'Expected 5 POS size range bands');
      assert.equal(cityRow.emi_ranges.length, 5, 'Expected 5 EMI size range bands');
      const posBandSum = cityRow.pos_ranges.reduce((acc, b) => acc + b.case_count, 0);
      const emiBandSum = cityRow.emi_ranges.reduce((acc, b) => acc + b.case_count, 0);
      assert.equal(posBandSum, cityRow.case_count, `City ${cityRow.city} POS band sum mismatch`);
      assert.equal(emiBandSum, cityRow.case_count, `City ${cityRow.city} EMI band sum mismatch`);
    }

    // Check 0-case active executive appears in team_performance
    const idleRow = dash.json.data.team_performance.find((t) => t.executive_id === idleEmpId);
    assert.ok(idleRow, 'All active executives (even 0 cases) must appear in team_performance');
    assert.equal(idleRow.is_assigned, false);
    assert.equal(idleRow.case_count, 0);
    assert.equal(idleRow.total_pos, '0.00');

    // Clean up newly created test employee back to inactive
    await api(`/users/${idleEmpId}/deactivate`, { method: 'POST', headers: mgmtHeaders, body: '{}' });

    // Check Cases ownership_depth filter & hydration
    const multiCases = await api('/cases?ownership_depth=MULTI_OWNER&per_page=50', { headers: mgmtHeaders });
    assert.equal(multiCases.status, 200);
    for (const c of multiCases.json.data) {
      assert.ok((c.owner_count ?? 0) >= 2, 'MULTI_OWNER cases filter must return owner_count >= 2');
    }

    // Check Pivot Master CSV is flat, plain-numeric, and matches total unique cases
    const pivotCsv = await api('/exports/pivot-master.csv', { headers: mgmtHeaders });
    assert.equal(pivotCsv.status, 200);
    const cleanCsv = pivotCsv.text.replace(/^\uFEFF/, '').trim();
    const lines = cleanCsv.split(/\r?\n/);
    assert.ok(lines[0].includes('pos_range_band') && lines[0].includes('owner_count') && lines[0].includes('dac_paid'));
    assert.equal(lines.length - 1, dash.json.data.kpis.total_cases, 'Pivot CSV rows must equal total unique cases');
    assert.ok(!lines[1].includes('₹'), 'Pivot CSV data cells must stay plain numbers without currency symbols');
  });

  // -------------------------------------------------------------------------
  // 8. 3-CONTACT TELECALLING FEEDBACK & FILTERED CATEGORIZATION TESTS
  // -------------------------------------------------------------------------
  console.log('8. 3-Contact Telecalling Feedback & Categorization Tests');

  let fbCaseId = 0;
  let fbClientId = 0;

  await test('Feedback', 'FB-01', 'Master Import optional REF 1/REF 2 columns & PATCH /cases/:id/contacts validation + audit', async () => {
    const clientsRes = await api('/clients?per_page=10', { headers: mgmtHeaders });
    fbClientId = clientsRes.json.data[0].id;
    const uniq = Date.now();
    const agrId = `TEST-REF-${uniq}`;

    const tpl = await api('/imports/template', { headers: mgmtHeaders });
    assert.equal(tpl.status, 200);
    assert.ok(tpl.text.includes('ref1_name') && tpl.text.includes('ref2_mobile'));

    const up = await api('/imports/master/upload', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        client_id: fbClientId,
        file_name: `fb_ref_${uniq}.csv`,
        rows: [
          {
            agreement_id: agrId,
            customer_name: 'Kiran Deshpande',
            mobile_number: '9820011223',
            city: 'Indore',
            bucket: 'B1',
            emi_amount: '3500.00',
            principal_outstanding: '21000.00',
            bcc_pending: '0.00',
            penal_pending: '0.00',
            approximate_foreclosure_amount: '21000.00',
            ref1_name: 'Suresh Deshpande',
            ref1_mobile: '9820011224',
            ref2_name: '',
            ref2_mobile: '',
          },
        ],
      }),
    });
    assert.equal(up.status, 201);
    const val = await api(`/imports/${up.json.data.batch_id}/validate`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ mapping: {} }),
    });
    assert.equal(val.status, 200);
    assert.equal(val.json.data.batch.new_cases_count, 1);

    const com = await api(`/imports/${up.json.data.batch_id}/commit`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `fb01-${uniq}` },
      body: JSON.stringify({ skip_invalid_rows: false }),
    });
    assert.equal(com.status, 200);

    const search = await api(`/cases?q=${encodeURIComponent(agrId)}`, { headers: mgmtHeaders });
    const created = search.json.data.find((c) => c.agreement_id === agrId);
    assert.ok(created, 'Imported REF case must exist');
    assert.equal(created.ref1_name, 'Suresh Deshpande');
    assert.equal(created.ref1_mobile, 'XXXXXX1224');
    assert.equal(created.ref2_mobile, null);
    fbCaseId = created.id;

    // Explicit reveal-phone on REF1 exposes the full 10-digit mobile for calling
    const ref1Rev = await api(`/cases/${fbCaseId}/reveal-phone`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ slot: 'REF1' }),
    });
    assert.equal(ref1Rev.status, 201);
    assert.equal(ref1Rev.json.data.phone_number, '9820011224');

    // Invalid 10-digit REF 2 mobile must reject with 422
    const badPatch = await api(`/cases/${fbCaseId}/contacts`, {
      method: 'PATCH',
      headers: mgmtHeaders,
      body: JSON.stringify({ ref2_name: 'Brother', ref2_mobile: '12345' }),
    });
    assert.equal(badPatch.status, 422);

    // Valid inline contact update records attribute history
    const okPatch = await api(`/cases/${fbCaseId}/contacts`, {
      method: 'PATCH',
      headers: mgmtHeaders,
      body: JSON.stringify({
        ref1_name: 'Suresh Deshpande',
        ref1_mobile: '9820011224',
        ref2_name: 'Manish Kulkarni',
        ref2_mobile: '',
      }),
    });
    assert.equal(okPatch.status, 200);
    assert.equal(okPatch.json.data.ref2_name, 'Manish Kulkarni');
    assert.equal(okPatch.json.data.ref2_mobile, null);
  });

  await test('Feedback', 'FB-02', 'Enforces Non Contactable sub-reason & mandatory REF 1 + REF 2 on RNR / Non Contactable even if REF mobile missing', async () => {
    assert.ok(fbCaseId > 0, 'FB-01 case required');

    // Missing NC reason -> 422
    const missingNc = await api(`/cases/${fbCaseId}/feedback`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        availability: 'No',
        standard_feedback: 'Non Contactable',
        detailed_feedback: 'Main unreachable',
        feedback_type: 'Hold',
      }),
    });
    assert.equal(missingNc.status, 422);

    // RNR without REF 1 and REF 2 -> 422
    const missingRefs = await api(`/cases/${fbCaseId}/feedback`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        availability: 'No',
        standard_feedback: 'RNR',
        detailed_feedback: 'Main ringing no response',
        feedback_type: 'Hold',
        ref1_availability: 'Yes',
        ref1_standard_feedback: 'CB',
        ref1_detailed_feedback: 'Spoke to REF 1',
      }),
    });
    assert.equal(missingRefs.status, 422);

    // Complete 3-contact Non Contactable submission succeeds even with blank REF 2 mobile
    const validNc = await api(`/cases/${fbCaseId}/feedback`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        availability: 'No',
        standard_feedback: 'Non Contactable',
        non_contactable_reason: 'Switch off',
        detailed_feedback: 'Main mobile switched off during morning shift',
        feedback_type: 'Hold',
        ref1_availability: 'Third Party',
        ref1_standard_feedback: 'CB',
        ref1_detailed_feedback: 'Brother confirmed callback at 6 PM',
        ref2_availability: 'No',
        ref2_standard_feedback: 'Non Contactable',
        ref2_non_contactable_reason: 'Out of Reach',
        ref2_detailed_feedback: 'REF 2 number missing / unreachable',
      }),
    });
    assert.equal(validNc.status, 201, `Valid 3-contact feedback failed: ${validNc.text}`);
    assert.equal(validNc.json.data.standard_feedback, 'Non Contactable');
    assert.equal(validNc.json.data.non_contactable_reason, 'Switch off');
    assert.equal(validNc.json.data.ref1_standard_feedback, 'CB');
    assert.equal(validNc.json.data.ref2_non_contactable_reason, 'Out of Reach');
    assert.equal(validNc.json.data.feedback_type, 'Hold');

    const det = await api(`/cases/${fbCaseId}`, { headers: mgmtHeaders });
    assert.equal(det.json.data.case.last_standard_feedback, 'Non Contactable');
    assert.equal(det.json.data.case.last_non_contactable_reason, 'Switch off');
    assert.equal(det.json.data.case.last_feedback_type, 'Hold');
    assert.equal(det.json.data.case.last_ref1_standard_feedback, 'CB');
    assert.equal(det.json.data.case.last_ref2_standard_feedback, 'Non Contactable');
    // Tagging Hold or Paid must never mutate POS or settlement status
    assert.equal(det.json.data.case.settlement_status, 'UNSETTLED');
    assert.equal(det.json.data.case.principal_outstanding, '21000.00');
  });

  await test('Feedback', 'FB-03', 'Type = Release auto-opens PENDING Release Request on eligible ACTIVE assigned case', async () => {
    const myCasesRes = await api('/cases?per_page=50', { headers: empHeaders });
    assert.equal(myCasesRes.status, 200);
    const activeOwned = myCasesRes.json.data.find(
      (c) => c.case_status === 'ACTIVE' && !c.is_locked && c.settlement_status !== 'CONFIRMED_SETTLED'
    );
    assert.ok(activeOwned, 'Expected an unlocked ACTIVE case owned by demo employee');

    const relFb = await api(`/cases/${activeOwned.id}/feedback`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({
        availability: 'No',
        standard_feedback: 'Non Contactable',
        non_contactable_reason: 'Not in Service',
        detailed_feedback: 'All three numbers disconnected / not in service',
        feedback_type: 'Release',
        ref1_availability: 'No',
        ref1_standard_feedback: 'RNR',
        ref1_detailed_feedback: 'No answer after 3 rings',
        ref2_availability: 'No',
        ref2_standard_feedback: 'Non Contactable',
        ref2_non_contactable_reason: 'Wrong No.',
        ref2_detailed_feedback: 'Wrong contact person',
      }),
    });
    assert.equal(relFb.status, 201, `Auto-release feedback failed: ${relFb.text}`);
    assert.equal(relFb.json.data.auto_release_status, 'OPENED');
    assert.ok(relFb.json.data.auto_release_request_id, 'Expected auto_release_request_id');

    const det = await api(`/cases/${activeOwned.id}`, { headers: mgmtHeaders });
    assert.equal(det.json.data.case.case_status, 'RELEASE_REQUESTED');
    assert.ok(
      det.json.data.release_requests.some(
        (rr) => rr.id === relFb.json.data.auto_release_request_id && rr.status === 'PENDING'
      )
    );
  });

  await test('Feedback', 'FB-04', 'Telecalling queue, filtered feedback_analytics reconciliation, Cases filters & Pivot CSV columns', async () => {
    const [queueRes, dashRes, ncCasesRes, pivotRes] = await Promise.all([
      api('/telecalling/queue?feedback_filter=NON_CONTACTABLE&per_page=50', { headers: mgmtHeaders }),
      api('/dashboard/management', { headers: mgmtHeaders }),
      api('/cases?standard_feedback=Non%20Contactable&per_page=50', { headers: mgmtHeaders }),
      api('/exports/pivot-master.csv', { headers: mgmtHeaders }),
    ]);
    assert.equal(queueRes.status, 200);
    assert.equal(dashRes.status, 200);
    assert.equal(ncCasesRes.status, 200);
    assert.equal(pivotRes.status, 200);

    assert.ok(queueRes.json.data.summary.total_scoped >= 1);
    assert.ok(
      queueRes.json.data.rows.every((r) => r.last_standard_feedback === 'Non Contactable'),
      'Telecalling NON_CONTACTABLE filter must return only Non Contactable cases'
    );
    assert.ok(
      ncCasesRes.json.data.every((r) => r.last_standard_feedback === 'Non Contactable'),
      'Case Register standard_feedback filter must match accurately'
    );

    const fa = dashRes.json.data.feedback_analytics;
    assert.ok(fa, 'Expected feedback_analytics on management dashboard');
    assert.equal(fa.total_filtered_cases, dashRes.json.data.kpis.total_cases);
    const mainSum = fa.by_main_standard.reduce((acc, r) => acc + r.case_count, 0);
    assert.equal(mainSum, fa.total_filtered_cases, 'Main feedback categories (incl. Never Called) must sum to total filtered cases');

    const cleanCsv = pivotRes.text.replace(/^\uFEFF/, '').trim();
    const lines = cleanCsv.split(/\r?\n/);
    assert.ok(
      lines[0].includes('standard_feedback') &&
        lines[0].includes('ref1_standard_feedback') &&
        lines[0].includes('ref2_standard_feedback') &&
        lines[0].includes('feedback_type'),
      'Pivot Master CSV must include structured 3-contact feedback columns'
    );
    assert.ok(!lines[1].includes('₹'), 'Pivot CSV data cells must remain plain numbers without currency symbols');
  });

  // -------------------------------------------------------------------------
  // 9. OPERATIONAL IMPROVEMENTS (Bulk Actions, Scorecard/Targets, XLSX MIS)
  // -------------------------------------------------------------------------
  console.log('\n9. Bulk Actions, Scorecard, Executive Targets & XLSX Tests');

  let bulkTestCaseId = 0;

  await test('Improvements', 'IMP-01', 'Bulk release dry-run preview, mandatory reason guard, commit & immutable interval close', async () => {
    const freshCasesRes = await api('/cases?per_page=200', { headers: mgmtHeaders });
    assert.equal(freshCasesRes.status, 200);
    const activeUnlocked = freshCasesRes.json.data.find(
      (c) =>
        c.case_status === 'ACTIVE' &&
        !c.is_locked &&
        c.current_owner_id &&
        c.settlement_status !== 'CONFIRMED_SETTLED'
    );
    const lockedCase =
      freshCasesRes.json.data.find((c) => c.is_locked && c.current_owner_id) ??
      freshCasesRes.json.data.find((c) => c.is_locked);
    const unassignedCase = freshCasesRes.json.data.find((c) => !c.current_owner_id && c.case_status === 'UNASSIGNED');
    assert.ok(activeUnlocked, 'Need at least one unlocked ACTIVE assigned case');
    bulkTestCaseId = activeUnlocked.id;

    const candidateIds = [activeUnlocked.id];
    if (lockedCase) candidateIds.push(lockedCase.id);
    if (unassignedCase) candidateIds.push(unassignedCase.id);

    // Dry-run preview must skip ineligible cases without mutating
    const preview = await api('/cases/bulk-release', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ case_ids: candidateIds, dry_run: true }),
    });
    assert.equal(preview.status, 200, `bulk-release dry_run failed: ${preview.text}`);
    assert.equal(preview.json.data.dry_run, true);
    assert.ok(preview.json.data.eligible_count >= 1);
    assert.ok(preview.json.data.eligible_case_ids.includes(activeUnlocked.id));
    if (lockedCase) {
      assert.ok(
        !preview.json.data.eligible_case_ids.includes(lockedCase.id),
        'Locked case must never be eligible for bulk release'
      );
      if (lockedCase.current_owner_id) {
        assert.ok((preview.json.data.skipped_reasons.LOCKED ?? 0) >= 1, 'Assigned locked case must be skipped as LOCKED');
      }
    }

    // Missing audit reason must be rejected on commit
    const noReason = await api('/cases/bulk-release', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ case_ids: [activeUnlocked.id], dry_run: false, reason: '   ' }),
    });
    assert.equal(noReason.status, 422);

    // Commit bulk release
    const commit = await api('/cases/bulk-release', {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `imp01-rel-${Date.now()}` },
      body: JSON.stringify({
        case_ids: candidateIds,
        dry_run: false,
        reason: 'Automated test bulk release to Ready Pool',
      }),
    });
    assert.equal(commit.status, 200, `bulk-release commit failed: ${commit.text}`);
    assert.equal(commit.json.data.dry_run, false);
    assert.ok(commit.json.data.released_count >= 1);

    const det = await api(`/cases/${activeUnlocked.id}`, { headers: mgmtHeaders });
    assert.equal(det.json.data.case.case_status, 'READY_TO_ASSIGN');
    assert.equal(det.json.data.case.current_owner_id, null);
    const openIvs = det.json.data.ownership_history.filter((o) => o.released_at === null);
    assert.equal(openIvs.length, 0, 'Open ownership interval must be closed on bulk release');

    // Employee must be blocked from bulk release
    const empAttempt = await api('/cases/bulk-release', {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({ case_ids: [activeUnlocked.id], dry_run: true }),
    });
    assert.equal(empAttempt.status, 403);
  });

  await test('Improvements', 'IMP-02', 'Bulk quick-assign preview, capacity override guard, commit & new ownership interval', async () => {
    assert.ok(bulkTestCaseId > 0, 'IMP-01 must release a case first');
    const detBefore = await api(`/cases/${bulkTestCaseId}`, { headers: mgmtHeaders });
    const clientId = detBefore.json.data.case.client_id;
    const targetEmp = activeEmps.find((e) => e.authorized_clients?.some((cl) => cl.id === clientId));
    assert.ok(targetEmp, 'Need an active executive authorized for the released case client');

    const preview = await api('/cases/bulk-quick-assign', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        target_executive_id: targetEmp.id,
        case_ids: [bulkTestCaseId],
        dry_run: true,
      }),
    });
    assert.equal(preview.status, 200, `bulk-quick-assign dry_run failed: ${preview.text}`);
    assert.equal(preview.json.data.eligible_count, 1);
    assert.equal(preview.json.data.target_executive.id, targetEmp.id);

    const commit = await api('/cases/bulk-quick-assign', {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `imp02-qa-${Date.now()}` },
      body: JSON.stringify({
        target_executive_id: targetEmp.id,
        case_ids: [bulkTestCaseId],
        override_capacity: true,
        reason: 'Automated test quick-assign back from Ready Pool',
        dry_run: false,
      }),
    });
    assert.equal(commit.status, 200, `bulk-quick-assign commit failed: ${commit.text}`);
    assert.equal(commit.json.data.assigned_count, 1);
    assert.ok(commit.json.data.batch_id > 0);

    const detAfter = await api(`/cases/${bulkTestCaseId}`, { headers: mgmtHeaders });
    assert.equal(detAfter.json.data.case.case_status, 'ACTIVE');
    assert.equal(detAfter.json.data.case.current_owner_id, targetEmp.id);
    const openIvs = detAfter.json.data.ownership_history.filter((o) => o.released_at === null);
    assert.equal(openIvs.length, 1, 'Quick-assign must open exactly one active ownership interval');
  });

  await test('Improvements', 'IMP-03', 'Per-executive monthly targets, calling scorecard & strict employee privacy', async () => {
    const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const ym = todayIst.slice(0, 7);
    const createRes = await api('/targets', {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `imp03-tgt-${Date.now()}` },
      body: JSON.stringify({
        target_name: `IMP-03 Personal Target ${Date.now()}`,
        target_month: ym,
        target_percentage: 68.5,
        start_date: `${ym}-01`,
        end_date: `${ym}-28`,
        target_scope: 'TEAM',
        executive_id: empUser.id,
      }),
    });
    assert.equal(createRes.status, 201, `Personal target create failed: ${createRes.text}`);
    const createdTargetId = createRes.json.data.id;
    assert.equal(createRes.json.data.executive_id, empUser.id);

    try {
      const [mgmtDash, empDash] = await Promise.all([
        api(`/dashboard/management?target_month=${ym}`, { headers: mgmtHeaders }),
        api('/dashboard/employee', { headers: empHeaders }),
      ]);
      assert.equal(mgmtDash.status, 200);
      assert.equal(empDash.status, 200);

      const mgmtExecRow = mgmtDash.json.data.team_performance.find((r) => r.executive_id === empUser.id);
      assert.ok(mgmtExecRow, 'Management dashboard must include executive row');
      assert.equal(typeof mgmtExecRow.calls_logged, 'number');
      assert.ok(
        (mgmtExecRow.personal_target_evaluations ?? []).some((t) => t.target_id === createdTargetId),
        'Management team_performance must include executive personal target evaluation'
      );

      // Employee sees ONLY own scorecard, personal targets, and PTP follow-ups (no peer arrays)
      assert.ok(empDash.json.data.calling_scorecard, 'Employee dashboard must include calling_scorecard');
      assert.ok(
        Array.isArray(empDash.json.data.personal_targets) &&
          empDash.json.data.personal_targets.some((t) => t.target_id === createdTargetId),
        'Employee dashboard must include own personal target'
      );
      assert.ok(empDash.json.data.ptp_followups, 'Employee dashboard must include ptp_followups');
      assert.equal(empDash.json.data.team_performance, undefined, 'Employee must never receive team_performance');
    } finally {
      await api(`/targets/${createdTargetId}`, { method: 'DELETE', headers: mgmtHeaders });
    }
  });

  await test('Improvements', 'IMP-04', 'Multi-sheet Excel (.xlsx) MIS workbook contains all 5 worksheets & denies employees', async () => {
    const empDenied = await fetch(`${BASE}/exports/mis-workbook.xlsx`, { headers: empHeaders });
    assert.equal(empDenied.status, 403, 'Employee must be denied MIS workbook export');

    const okRes = await fetch(`${BASE}/exports/mis-workbook.xlsx`, { headers: mgmtHeaders });
    assert.equal(okRes.status, 200, 'Management MIS workbook export failed');
    const ctype = okRes.headers.get('content-type') || '';
    assert.ok(ctype.includes('spreadsheetml.sheet'), `Expected xlsx content-type, got ${ctype}`);

    const buf = Buffer.from(await okRes.arrayBuffer());
    assert.equal(buf[0], 0x50, 'XLSX must begin with ZIP magic P');
    assert.equal(buf[1], 0x4b, 'XLSX must begin with ZIP magic K');

    const XLSX = await import('xlsx');
    const wb = XLSX.read(buf, { type: 'buffer' });
    const expectedSheets = [
      'Summary & KPIs',
      'City Performance',
      'Executive Scorecard',
      'Feedback Categories',
      'Master Case Data',
    ];
    for (const s of expectedSheets) {
      assert.ok(wb.SheetNames.includes(s), `Missing worksheet: ${s} (found: ${wb.SheetNames.join(', ')})`);
    }
  });

  // -------------------------------------------------------------------------
  // 10. WORKFLOW HIERARCHY, PAID GUARD, 4-TAB HUB, NOTIFICATIONS & DATE LEDGER
  // -------------------------------------------------------------------------
  console.log('\n10. Workflow Hierarchy, Paid-Skip Guard, 4-Tab Release Hub, 3-Contact Reachability & Date Ledger Tests');

  await test('WorkflowHierarchy', 'WF-01', 'Bucket-City matrix reconciles to KPIs, state filter works & Allocation Paid-Skip Guard blocks paid unassigned cases', async () => {
    const dashRes = await api('/dashboard/management', { headers: mgmtHeaders });
    assert.equal(dashRes.status, 200);
    const bm = dashRes.json.data.bucket_matrix;
    assert.ok(Array.isArray(bm) && bm.length > 0, 'Expected non-empty bucket_matrix');

    const matrixCases = bm.reduce((s, r) => s + r.total_cases, 0);
    assert.equal(matrixCases, dashRes.json.data.kpis.total_cases, 'bucket_matrix total_cases must equal kpis.total_cases');

    const firstExpandable = bm.find((b) => Array.isArray(b.cities) && b.cities.length > 0);
    assert.ok(firstExpandable, 'Expected bucket row with nested cities breakdown');
    const nestedCases = firstExpandable.cities.reduce((s, c) => s + c.total_cases, 0);
    assert.equal(nestedCases, firstExpandable.total_cases, 'Nested city counts must reconcile to parent bucket total');

    // Verify state enrichment & filter on Cases
    const statesList = dashRes.json.data.facets?.states ?? [];
    if (statesList.length > 0) {
      const targetState = statesList[0];
      const stCases = await api(`/cases?state=${encodeURIComponent(targetState)}&per_page=20`, { headers: mgmtHeaders });
      assert.equal(stCases.status, 200);
      assert.ok(stCases.json.data.length > 0, `Expected cases for state ${targetState}`);
    }

    // Paid-Skip Guard in Allocation Engine Preview & Bulk Quick-Assign Dry Run
    const casesRes = await api('/cases?per_page=250', { headers: mgmtHeaders });
    assert.equal(casesRes.status, 200);
    const paidUnassigned = casesRes.json.data.find(
      (c) =>
        !c.current_owner_id &&
        (c.case_status === 'ALREADY_PAID' || c.settlement_status === 'CONFIRMED_SETTLED' || c.payment_state === 'PAID')
    );
    const unpaidUnassigned = casesRes.json.data.find(
      (c) =>
        !c.current_owner_id &&
        (c.case_status === 'UNASSIGNED' || c.case_status === 'READY_TO_ASSIGN') &&
        c.settlement_status !== 'CONFIRMED_SETTLED'
    );
    assert.ok(paidUnassigned && unpaidUnassigned, 'Need both a paid unassigned and an unpaid unassigned case to test Paid-Skip Guard');

    const targetExec = activeEmps.find((e) =>
      e.authorized_clients?.some((cl) => cl.id === unpaidUnassigned.client_id)
    );
    assert.ok(targetExec, 'Need active executive for unpaid unassigned case client');

    const enginePrev = await api('/allocations/preview', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        method_code: 'EQUAL',
        case_ids: [paidUnassigned.id, unpaidUnassigned.id],
        executive_ids: [targetExec.id],
        config: { allow_capacity_override: true },
      }),
    });
    assert.equal(enginePrev.status, 201, `Paid guard preview failed: ${enginePrev.text}`);
    assert.ok((enginePrev.json.data.skipped_paid_count ?? 0) >= 1, 'Allocation preview must report skipped_paid_count >= 1');
    assert.ok(
      enginePrev.json.data.sample_assignments.every((a) => a.case_id !== paidUnassigned.id),
      'Paid unassigned case must be skipped automatically by Allocation Paid-Skip Guard'
    );

    const qaDry = await api('/cases/bulk-quick-assign', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        target_executive_id: targetExec.id,
        case_ids: [paidUnassigned.id, unpaidUnassigned.id],
        dry_run: true,
      }),
    });
    assert.equal(qaDry.status, 200);
    assert.ok((qaDry.json.data.skipped_paid_count ?? 0) >= 1, 'Quick-assign dry-run must skip paid unassigned case');
    assert.ok(!qaDry.json.data.eligible_case_ids.includes(paidUnassigned.id));
  });

  await test('WorkflowHierarchy', 'WF-02', '4-Tab Release Hub multi-select filters & Management/Employee Notification Center work end-to-end', async () => {
    const [paidTab, holdTab, relTab, readyTab] = await Promise.all([
      api('/releases/hub?tab=PAID', { headers: mgmtHeaders }),
      api('/releases/hub?tab=HOLD', { headers: mgmtHeaders }),
      api('/releases/hub?tab=RELEASE', { headers: mgmtHeaders }),
      api('/releases/hub?tab=READY', { headers: mgmtHeaders }),
    ]);
    assert.equal(paidTab.status, 200);
    assert.equal(holdTab.status, 200);
    assert.equal(relTab.status, 200);
    assert.equal(readyTab.status, 200);
    assert.ok(paidTab.json.data.summary, 'Release Hub must include summary counts across all 4 tabs');
    assert.equal(typeof paidTab.json.data.summary.paid_count, 'number');
    assert.equal(typeof paidTab.json.data.summary.hold_count, 'number');
    assert.equal(typeof paidTab.json.data.summary.release_count, 'number');
    assert.equal(typeof paidTab.json.data.summary.ready_count, 'number');

    // Employee denied Management hub
    const empHubAttempt = await api('/releases/hub?tab=RELEASE', { headers: empHeaders });
    assert.equal(empHubAttempt.status, 403);

    // Trigger release & verify notification created for Management
    const [empCasesRes, reasonsRes] = await Promise.all([
      api('/cases?per_page=100', { headers: empHeaders }),
      api('/release-reasons', { headers: empHeaders }),
    ]);
    assert.equal(empCasesRes.status, 200);
    assert.equal(reasonsRes.status, 200);
    const activeOwned = empCasesRes.json.data.find((c) => c.case_status === 'ACTIVE' && !c.is_locked);
    const firstReasonId = reasonsRes.json.data?.[0]?.id;
    if (activeOwned && firstReasonId) {
      const notifBefore = await api('/notifications', { headers: mgmtHeaders });
      assert.equal(notifBefore.status, 200);
      const relSubmit = await api('/releases', {
        method: 'POST',
        headers: { ...empHeaders, 'Idempotency-Key': `wf02-rel-${Date.now()}` },
        body: JSON.stringify({
          case_ids: [activeOwned.id],
          release_reason_id: firstReasonId,
          remarks: 'WF-02 notification verification release request',
          last_action_feedback: 'All 3 numbers unreachable after repeated calls',
        }),
      });
      assert.equal(relSubmit.status, 201, `WF-02 release create failed: ${relSubmit.text}`);
      const relId = relSubmit.json.data.created_ids?.[0];
      const notifAfter = await api('/notifications', { headers: mgmtHeaders });
      assert.equal(notifAfter.status, 200);
      assert.ok(notifAfter.json.data.length >= notifBefore.json.data.length);
      if (notifAfter.json.data.length > 0) {
        const firstId = notifAfter.json.data[0].id;
        const markOne = await api(`/notifications/${firstId}/read`, { method: 'POST', headers: mgmtHeaders });
        assert.equal(markOne.status, 200);
        assert.equal(markOne.json.data.is_read, true);
      }
      if (relId) {
        await api(`/releases/${relId}/withdraw`, {
          method: 'POST',
          headers: { ...empHeaders, 'Idempotency-Key': `wf02-wd-${Date.now()}` },
          body: JSON.stringify({}),
        });
      }
    }
  });

  await test('WorkflowHierarchy', 'WF-03', '3-Contact Reachability classification, Cases/Telecalling filters & Pivot CSV parity', async () => {
    const dashRes = await api('/dashboard/management', { headers: mgmtHeaders });
    assert.equal(dashRes.status, 200);
    const fa = dashRes.json.data.feedback_analytics;
    assert.ok(Array.isArray(fa.by_reachability_combo), 'Missing by_reachability_combo');
    const comboTotal = fa.by_reachability_combo.reduce((s, r) => s + r.case_count, 0);
    assert.equal(comboTotal, fa.total_filtered_cases, 'Reachability combo breakdown must sum to total filtered cases');
    assert.ok((fa.all_3_unreachable_cases ?? 0) > 0, 'Expected seeded ALL_3_UNREACHABLE cases > 0');

    const [casesAll3, tqAll3, tqRefOk, pivotCsv] = await Promise.all([
      api('/cases?reachability_combo=ALL_3_UNREACHABLE&per_page=50', { headers: mgmtHeaders }),
      api('/telecalling/queue?feedback_filter=ALL_3_UNREACHABLE', { headers: mgmtHeaders }),
      api('/telecalling/queue?feedback_filter=MAIN_NC_REF_REACHABLE', { headers: mgmtHeaders }),
      api('/exports/pivot-master.csv', { headers: mgmtHeaders }),
    ]);

    assert.equal(casesAll3.status, 200);
    assert.ok(casesAll3.json.data.length > 0);
    assert.ok(casesAll3.json.data.every((c) => c.reachability_combo === 'ALL_3_UNREACHABLE'));

    assert.equal(tqAll3.status, 200);
    assert.equal(typeof tqAll3.json.data.summary.all_3_unreachable, 'number');
    assert.equal(typeof tqAll3.json.data.summary.main_nc_ref_reachable, 'number');
    assert.ok(tqAll3.json.data.rows.every((r) => r.reachability_combo === 'ALL_3_UNREACHABLE'));

    assert.equal(tqRefOk.status, 200);
    assert.ok(tqRefOk.json.data.rows.every((r) => r.reachability_combo === 'MAIN_NC_REF_REACHABLE'));

    assert.equal(pivotCsv.status, 200);
    const header = pivotCsv.text.replace(/^\uFEFF/, '').split(/\r?\n/)[0];
    assert.ok(header.includes('reachability_combo'), 'Pivot CSV must include reachability_combo column');
  });

  await test('WorkflowHierarchy', 'WF-04', 'IST Date-Wise Allocation Ledger groups batches by IST date & tracks manual quick-assigns', async () => {
    const ledgerAll = await api('/allocations/date-ledger?date_preset=ALL', { headers: mgmtHeaders });
    assert.equal(ledgerAll.status, 200);
    assert.ok(Array.isArray(ledgerAll.json.data.days) && ledgerAll.json.data.days.length >= 2, 'Expected >= 2 IST ledger days');
    assert.equal(typeof ledgerAll.json.data.summary.total_allocated_cases, 'number');
    assert.equal(typeof ledgerAll.json.data.summary.still_unassigned_cases, 'number');
    assert.equal(typeof ledgerAll.json.data.summary.ready_to_assign_cases, 'number');
    assert.equal(typeof ledgerAll.json.data.summary.unpaid_unassigned_cases, 'number');

    const todayManual = await api('/allocations/date-ledger?date_preset=TODAY&source_mode=MANUAL', {
      headers: mgmtHeaders,
    });
    assert.equal(todayManual.status, 200);
    assert.ok(
      todayManual.json.data.days.some((d) => d.batches.some((b) => b.method_code === 'BULK_DIRECT')),
      'Today IST Date Ledger must reflect committed MANUAL BULK_DIRECT quick-assign batches'
    );

    const customOct = await api('/allocations/date-ledger?date_preset=CUSTOM&date_from=2026-10-15&date_to=2026-10-15', {
      headers: mgmtHeaders,
    });
    assert.equal(customOct.status, 200);
    assert.equal(customOct.json.data.days.length, 1);
    assert.equal(customOct.json.data.days[0].date_ist, '2026-10-15');
    assert.ok(customOct.json.data.days[0].executives.length >= 1);

    // Employee must be denied Date-Wise Allocation Ledger
    const empLedgerDenied = await api('/allocations/date-ledger?date_preset=ALL', { headers: empHeaders });
    assert.equal(empLedgerDenied.status, 403);
  });

  await test('WorkflowHierarchy', 'WF-05', 'Small Case rule config, Master Pivot matrix & Size/POS range sorting (with Employee RBAC)', async () => {
    const clientsRes = await api('/clients?per_page=20', { headers: mgmtHeaders });
    assert.equal(clientsRes.status, 200);
    const client = clientsRes.json.data[0];
    assert.ok(client);

    const patchRes = await api(`/clients/${client.id}`, {
      method: 'PATCH',
      headers: mgmtHeaders,
      body: JSON.stringify({
        small_case_pos_limit: '30000',
        small_case_emi_limit: '5000',
        small_case_rule_mode: 'OR',
      }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.data.small_case_pos_limit, '30000.00');
    assert.equal(patchRes.json.data.small_case_rule_mode, 'OR');

    const pivotRes = await api(`/dashboard/master-pivot?client_id=${client.id}`, { headers: mgmtHeaders });
    assert.equal(pivotRes.status, 200);
    assert.equal(typeof pivotRes.json.data.funnel.total_uploaded, 'number');
    assert.equal(typeof pivotRes.json.data.funnel.small_cases_count, 'number');
    assert.ok(Array.isArray(pivotRes.json.data.bucket_pivot));
    assert.ok(Array.isArray(pivotRes.json.data.size_ranges) && pivotRes.json.data.size_ranges.length === 6);

    const smallCasesRes = await api(`/cases?client_id=${client.id}&size_class=SMALL`, { headers: mgmtHeaders });
    assert.equal(smallCasesRes.status, 200);
    assert.ok(smallCasesRes.json.data.every((c) => c.is_small_case === true));

    const rangeCasesRes = await api(`/cases?pos_range=1L_5L`, { headers: mgmtHeaders });
    assert.equal(rangeCasesRes.status, 200);
    assert.ok(rangeCasesRes.json.data.every((c) => Number(c.principal_outstanding) > 100000 && Number(c.principal_outstanding) <= 500000));

    const empPivotDenied = await api('/dashboard/master-pivot', { headers: empHeaders });
    assert.equal(empPivotDenied.status, 403);
  });

  await test('WorkflowHierarchy', 'WF-06', 'Repeat master upload detects missing baseline columns and preserves existing case fields', async () => {
    const casesRes = await api('/cases?per_page=10', { headers: mgmtHeaders });
    const targetCase = casesRes.json.data[0];
    assert.ok(targetCase);

    const schemaRes = await api(`/imports/client-schema/${targetCase.client_id}`, { headers: mgmtHeaders });
    assert.equal(schemaRes.status, 200);
    assert.ok(Array.isArray(schemaRes.json.data.expected_headers));

    // Upload a repeat partial file containing only agreement_id + updated overdue_amount (omitting city/bucket/pos!)
    const upRes = await api('/imports/master/upload', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        client_id: targetCase.client_id,
        file_name: `repeat_partial_${Date.now()}.csv`,
        rows: [
          {
            agreement_id: targetCase.agreement_id,
            customer_name: targetCase.customer_name,
            CustomTagNote: 'RepeatPartialTag',
          },
        ],
      }),
    });
    assert.equal(upRes.status, 201);
    const batchId = upRes.json.data.batch_id;

    const valRes = await api(`/imports/${batchId}/validate`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        mapping: {
          agreement_id: 'agreement_id',
          customer_name: 'customer_name',
        },
      }),
    });
    assert.equal(valRes.status, 200);
    assert.equal(valRes.json.data.batch.error_rows, 0, 'Repeat partial file updating existing case must not fail on omitted columns');
    assert.equal(valRes.json.data.batch.updated_cases_count, 1);

    const commitRes = await api(`/imports/${batchId}/commit`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ skip_invalid_rows: false }),
    });
    assert.equal(commitRes.status, 200);

    const detailAfter = await api(`/cases/${targetCase.id}`, { headers: mgmtHeaders });
    assert.equal(detailAfter.json.data.case.city, targetCase.city, 'Missing city in repeat file must not erase existing city');
    assert.equal(detailAfter.json.data.case.principal_outstanding, targetCase.principal_outstanding, 'Missing POS must stay intact');
    assert.equal(detailAfter.json.data.case.extra_attributes_json?.CustomTagNote, 'RepeatPartialTag');
  });

  await test('WorkflowHierarchy', 'WF-07', 'VLOOKUP supplementary enrichment attaches extra columns across matching DB accounts', async () => {
    const casesRes = await api('/cases?per_page=10', { headers: mgmtHeaders });
    const targetCase = casesRes.json.data[0];
    assert.ok(targetCase);

    const vPrev = await api('/imports/vlookup-enrich', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        mode: 'PREVIEW',
        client_id: targetCase.client_id,
        file_name: 'vlookup_extra_test.xlsx',
        key_column: 'LAN_NO',
        rows: [
          { LAN_NO: targetCase.agreement_id, vehicle_rc: 'MP09AB1234', FieldVisitNote: 'Gate locked verify' },
          { LAN_NO: 'NONEXISTENT_LAN_999', vehicle_rc: 'XX00ZZ9999', FieldVisitNote: 'None' },
        ],
        column_mapping: {
          vehicle_rc: 'registration_number',
          FieldVisitNote: 'FieldVisitNote',
        },
      }),
    });
    assert.equal(vPrev.status, 200);
    assert.equal(vPrev.json.data.matched_cases, 1);
    assert.equal(vPrev.json.data.unmatched_rows, 1);

    const vCommit = await api('/imports/vlookup-enrich', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        mode: 'COMMIT',
        client_id: targetCase.client_id,
        file_name: 'vlookup_extra_test.xlsx',
        key_column: 'LAN_NO',
        rows: [
          { LAN_NO: targetCase.agreement_id, vehicle_rc: 'MP09AB1234', FieldVisitNote: 'Gate locked verify' },
        ],
        column_mapping: {
          vehicle_rc: 'registration_number',
          FieldVisitNote: 'FieldVisitNote',
        },
      }),
    });
    assert.equal(vCommit.status, 200);
    assert.equal(vCommit.json.data.matched_cases, 1);

    const detailAfter = await api(`/cases/${targetCase.id}`, { headers: mgmtHeaders });
    assert.equal(detailAfter.json.data.case.registration_number, 'MP09AB1234');
    assert.equal(detailAfter.json.data.case.extra_attributes_json?.FieldVisitNote, 'Gate locked verify');
  });

  await test('WorkflowHierarchy', 'WF-08', 'Employee phone masking + Reveal-to-Dial starts call timer -> Feedback closes session', async () => {
    const myQueue = await api('/telecalling/queue?per_page=10', { headers: empHeaders });
    assert.equal(myQueue.status, 200);
    const empCase = myQueue.json.data.rows[0];
    assert.ok(empCase, 'Employee should have at least one assigned case');
    assert.ok(empCase.mobile_number.includes('X'), `Expected masked mobile for employee, got ${empCase.mobile_number}`);

    const revealRes = await api(`/cases/${empCase.id}/reveal-phone`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({ slot: 'MAIN' }),
    });
    assert.equal(revealRes.status, 201);
    assert.ok(/^\d{10}$/.test(revealRes.json.data.phone_number), 'Reveal endpoint must return 10-digit unmasked mobile');

    const fbRes = await api(`/cases/${empCase.id}/feedback`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({
        availability: 'Yes',
        standard_feedback: 'CB',
        detailed_feedback: 'Customer answered after Reveal-to-Dial call test.',
        feedback_type: 'Hold',
      }),
    });
    assert.equal(fbRes.status, 201);
    assert.equal(typeof fbRes.json.data.call_duration_seconds, 'number', 'Feedback must record call_duration_seconds from Reveal-to-Dial session');

    const detailAfter = await api(`/cases/${empCase.id}`, { headers: empHeaders });
    assert.ok((detailAfter.json.data.call_sessions ?? []).some((s) => s.status === 'COMPLETED'));
  });

  await test('WorkflowHierarchy', 'WF-09', 'Working / Break / Idle mode state transitions and Live Executive Activity Monitor', async () => {
    const brk = await api('/work-mode', {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({ state: 'ON_BREAK', reason: 'Tea Break Test' }),
    });
    assert.equal(brk.status, 200);
    assert.equal(brk.json.data.state, 'ON_BREAK');

    const monBreak = await api('/work-mode/monitor', { headers: mgmtHeaders });
    assert.equal(monBreak.status, 200);
    const empRow = monBreak.json.data.executives.find((e) => e.user_id === empUser.id);
    assert.ok(empRow);
    assert.equal(empRow.current_state, 'ON_BREAK');
    assert.equal(empRow.current_reason, 'Tea Break Test');

    const resWork = await api('/work-mode', {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({ state: 'WORKING', reason: 'Resumed' }),
    });
    assert.equal(resWork.status, 200);
    assert.equal(resWork.json.data.state, 'WORKING');

    const empMonDenied = await api('/work-mode/monitor', { headers: empHeaders });
    assert.equal(empMonDenied.status, 403);
  });

  await test('WorkflowHierarchy', 'WF-10', 'Direct reassignment logs in Transfer Ledger & emits Bell notification', async () => {
    const casesRes = await api('/cases?assignment_state=ASSIGNED&per_page=20', { headers: mgmtHeaders });
    const usersRes = await api('/users?role=EMPLOYEE&status=ACTIVE&per_page=50', { headers: mgmtHeaders });
    const activeCases = casesRes.json.data.filter((c) => c.case_status === 'ACTIVE' && !c.is_locked);
    assert.ok(activeCases.length >= 1);
    const targetCase = activeCases[0];
    const otherExec = usersRes.json.data.find((u) => u.id !== targetCase.current_owner_id && (u.authorized_client_ids ?? []).includes(targetCase.client_id));
    if (otherExec) {
      const dr = await api('/transfers/direct-reassign', {
        method: 'POST',
        headers: mgmtHeaders,
        body: JSON.stringify({
          case_id: targetCase.id,
          to_user_id: otherExec.id,
          reason: 'Automated direct reassign audit verification',
        }),
      });
      assert.equal(dr.status, 200);

      const trList = await api('/transfers?per_page=50', { headers: mgmtHeaders });
      assert.equal(trList.status, 200);
      assert.ok(
        trList.json.data.some((t) => t.request_kind === 'MANAGEMENT_DIRECT_REASSIGN' && t.case_ids.includes(targetCase.id)),
        'Direct reassignment must appear in /transfers with MANAGEMENT_DIRECT_REASSIGN request_kind'
      );
    }
  });

  // -------------------------------------------------------------------------
  // 11. PHASE 10 REGRESSION TESTS (Per-Slot Feedback, Pings, Bulk Reassign, Zero-Credit Audit, Batch Targets)
  // -------------------------------------------------------------------------
  console.log('11. Phase 10 Operational Upgrades');
  await test('Phase10', 'WF-11', 'Independent 3-number slot feedback (MAIN vs REF1 vs REF2) never cross-overwrites', async () => {
    const myQueue = await api('/telecalling/queue?per_page=10', { headers: empHeaders });
    assert.equal(myQueue.status, 200);
    const target = myQueue.json.data.rows[0];
    assert.ok(target, 'Need an assigned telecalling case');

    // 1. Submit MAIN feedback
    const mainRes = await api(`/cases/${target.id}/feedback`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({
        dialed_slot: 'MAIN',
        availability: 'Yes',
        standard_feedback: 'PTP',
        detailed_feedback: 'Customer promised EMI tomorrow via UPI.',
        feedback_type: 'Hold',
      }),
    });
    assert.equal(mainRes.status, 201);
    assert.equal(mainRes.json.data.dialed_slot, 'MAIN');

    // 2. Submit REF1 feedback independently
    const ref1Res = await api(`/cases/${target.id}/feedback`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({
        dialed_slot: 'REF1',
        ref1_availability: 'Third Party',
        ref1_standard_feedback: 'CB',
        ref1_detailed_feedback: 'Brother confirmed callback after 6 PM.',
      }),
    });
    assert.equal(ref1Res.status, 201);
    assert.equal(ref1Res.json.data.dialed_slot, 'REF1');

    // Verify MAIN remained PTP while REF1 became CB
    const afterRef1 = await api(`/cases/${target.id}`, { headers: empHeaders });
    assert.equal(afterRef1.status, 200);
    assert.equal(afterRef1.json.data.case.last_standard_feedback, 'PTP', 'REF1 feedback must NOT overwrite MAIN standard feedback');
    assert.equal(afterRef1.json.data.case.last_ref1_standard_feedback, 'CB');
    assert.ok(afterRef1.json.data.case.first_call_owner_id, 'first_call_owner_id must be stamped on call feedback');

    // 3. Submit REF2 feedback independently
    const ref2Res = await api(`/cases/${target.id}/feedback`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({
        dialed_slot: 'REF2',
        ref2_availability: 'No',
        ref2_standard_feedback: 'Non Contactable',
        ref2_non_contactable_reason: 'Switch off',
        ref2_detailed_feedback: 'REF2 phone switched off during morning check.',
      }),
    });
    assert.equal(ref2Res.status, 201);
    assert.equal(ref2Res.json.data.dialed_slot, 'REF2');

    const afterRef2 = await api(`/cases/${target.id}`, { headers: empHeaders });
    assert.equal(afterRef2.json.data.case.last_standard_feedback, 'PTP', 'REF2 must NOT overwrite MAIN');
    assert.equal(afterRef2.json.data.case.last_ref1_standard_feedback, 'CB', 'REF2 must NOT overwrite REF1');
    assert.equal(afterRef2.json.data.case.last_ref2_standard_feedback, 'Non Contactable');
    assert.equal(afterRef2.json.data.case.last_ref2_non_contactable_reason, 'Switch off');
  });

  await test('Phase10', 'WF-12', 'Employee Ping Management + Active Case Monitor + Resolution', async () => {
    const myQueue = await api('/telecalling/queue?per_page=5', { headers: empHeaders });
    const c = myQueue.json.data.rows[0];
    assert.ok(c);

    // Track active case inside work-mode
    const wmRes = await api('/work-mode', {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({ state: 'WORKING', reason: 'Dialing top POS case', active_case_id: c.id }),
    });
    assert.equal(wmRes.status, 200);

    // Send Ping to Management
    const pingRes = await api(`/cases/${c.id}/ping-management`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({
        category: 'PAID_VERIFICATION',
        note: 'Customer claims EMI cleared yesterday, please check UTR.',
      }),
    });
    assert.equal(pingRes.status, 201);
    const pingId = pingRes.json.data.id;

    // Live Monitor exposes active_case, open_pings, and movement_timeline
    const monRes = await api('/work-mode/monitor', { headers: mgmtHeaders });
    assert.equal(monRes.status, 200);
    const empRow = monRes.json.data.executives.find((e) => e.user_id === empUser.id);
    assert.ok(empRow);
    assert.equal(empRow.active_case?.case_id, c.id);
    assert.ok((monRes.json.data.open_pings ?? []).some((p) => p.id === pingId), 'Open ping must show in live monitor');
    assert.ok(Array.isArray(monRes.json.data.movement_timeline) && monRes.json.data.movement_timeline.length > 0);

    // Management resolves ping
    const resPing = await api(`/management-pings/${pingId}/resolve`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ status: 'RESOLVED', resolution_note: 'Verified in bank statement — pending.' }),
    });
    assert.equal(resPing.status, 200);
    assert.equal(resPing.json.data.status, 'RESOLVED');

    // Employee cannot resolve pings
    const empResolveDenied = await api(`/management-pings/${pingId}/resolve`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({ status: 'RESOLVED' }),
    });
    assert.equal(empResolveDenied.status, 403);
  });

  await test('Phase10', 'WF-13', 'Management optional ownership + City x Bucket x Feedback bulk direct reassign + City Pipeline', async () => {
    const facetsRes = await api('/cases/facets', { headers: mgmtHeaders });
    assert.equal(facetsRes.status, 200);
    assert.ok(Array.isArray(facetsRes.json.data.management_owners) && facetsRes.json.data.management_owners.length >= 1);
    const mgmtOwner = facetsRes.json.data.management_owners[0];

    const poolCases = await api('/cases?assignment_state=UNASSIGNED&per_page=10', { headers: mgmtHeaders });
    const sampleUnassigned = poolCases.json.data.find((c) => c.case_status === 'UNASSIGNED' && !c.is_locked);
    if (sampleUnassigned) {
      const qaMgmt = await api('/cases/bulk-quick-assign', {
        method: 'POST',
        headers: mgmtHeaders,
        body: JSON.stringify({
          case_ids: [sampleUnassigned.id],
          target_executive_id: mgmtOwner.id,
          override_capacity: true,
          reason: 'Optional Management test allocation',
        }),
      });
      assert.equal(qaMgmt.status, 200);
      assert.equal(qaMgmt.json.data.assigned_count, 1);

      // Now bulk-direct-reassign that case from Management to an Employee using dry_run + commit
      const targetEmp = activeEmps.find((e) => e.authorized_clients?.some((cl) => cl.id === sampleUnassigned.client_id));
      if (targetEmp) {
        const dryRes = await api('/cases/bulk-direct-reassign', {
          method: 'POST',
          headers: mgmtHeaders,
          body: JSON.stringify({
            dry_run: true,
            case_ids: [sampleUnassigned.id],
            target_executive_id: targetEmp.id,
          }),
        });
        assert.equal(dryRes.status, 200);
        assert.equal(dryRes.json.data.eligible_count, 1);

        const commitRes = await api('/cases/bulk-direct-reassign', {
          method: 'POST',
          headers: mgmtHeaders,
          body: JSON.stringify({
            dry_run: false,
            case_ids: [sampleUnassigned.id],
            target_executive_id: targetEmp.id,
            reason: 'Move from Management test back to field executive',
          }),
        });
        assert.equal(commitRes.status, 200);
        assert.equal(commitRes.json.data.reassigned_count, 1);
      }
    }

    const dashMgmt = await api('/dashboard/management', { headers: mgmtHeaders });
    assert.equal(dashMgmt.status, 200);
    assert.ok(Array.isArray(dashMgmt.json.data.city_pipeline), 'Management dashboard must expose city_pipeline breakdown');
  });

  await test('Phase10', 'WF-14', 'Admin Zero-Credit Paid Audit for NO / Non Contactable enforces 0 executive credit', async () => {
    const hubRes = await api('/releases/hub?tab=NO_WORK_PAID', { headers: mgmtHeaders });
    assert.equal(hubRes.status, 200);
    assert.ok(hubRes.json.data.summary.no_work_count >= 0);

    // Pick an unlocked ACTIVE Non Contactable case (or create one on an unassigned/assigned case without PAID tx)
    const activeRes = await api('/cases?case_status=ACTIVE&per_page=50', { headers: mgmtHeaders });
    const candidate = activeRes.json.data.find(
      (c) => !c.is_locked && c.settlement_status !== 'CONFIRMED_SETTLED' && c.case_status === 'ACTIVE' && c.current_owner_id !== empUser.id
    );
    if (candidate) {
      const dryAudit = await api('/cases/bulk-mark-already-paid-zero-credit', {
        method: 'POST',
        headers: mgmtHeaders,
        body: JSON.stringify({
          dry_run: true,
          case_ids: [candidate.id],
        }),
      });
      assert.equal(dryAudit.status, 200);

      if (dryAudit.json.data.eligible_count === 1) {
        const execAudit = await api('/cases/bulk-mark-already-paid-zero-credit', {
          method: 'POST',
          headers: mgmtHeaders,
          body: JSON.stringify({
            dry_run: false,
            case_ids: [candidate.id],
            reason: 'Admin verification: customer paid before executive contact (0 credit)',
          }),
        });
        assert.equal(execAudit.status, 200);
        assert.equal(execAudit.json.data.closed_count, 1);

        const verifyCase = await api(`/cases/${candidate.id}`, { headers: mgmtHeaders });
        assert.equal(verifyCase.status, 200);
        assert.equal(verifyCase.json.data.case.case_status, 'ALREADY_PAID');
        assert.equal(verifyCase.json.data.case.zero_credit_excluded, true);
        assert.equal(verifyCase.json.data.emi_analytics.qualifies_team_paid, false, 'Zero-credit excluded case must give 0 team paid credit');
      }
    }
  });

  await test('Phase10', 'WF-15', 'Batch target creation with custom end_date and percentage', async () => {
    const today = new Date();
    const ym = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`;
    const start = `${ym}-01`;
    const end = `${ym}-28`;
    const batchRes = await api('/targets/batch', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        targets: [
          {
            target_name: 'Phase 10 Batch Sprint Target',
            target_month: ym,
            target_percentage: 22.5,
            start_date: start,
            end_date: end,
            bucket_code: '60',
            target_scope: 'MAIN',
          },
        ],
      }),
    });
    assert.equal(batchRes.status, 201);
    assert.equal(batchRes.json.data.created_count, 1);
    assert.equal(batchRes.json.data.targets[0].end_date, end);
  });

  await test('Privacy', 'WF-16', 'Strict phone masking across all roles and surfaces until explicit Reveal-to-Dial, then re-mask on feedback', async () => {
    const [mgmtCases, empQueue, empDash, hubRes, eligRes, searchRes, paidList] = await Promise.all([
      api('/cases?per_page=10', { headers: mgmtHeaders }),
      api('/telecalling/queue?per_page=10', { headers: empHeaders }),
      api('/dashboard/employee', { headers: empHeaders }),
      api('/releases/hub?tab=RELEASE&per_page=10', { headers: mgmtHeaders }),
      api('/reassign-paid-cases/eligible?per_page=10', { headers: mgmtHeaders }),
      api('/search?q=Pune', { headers: mgmtHeaders }),
      api('/payments?queue=PAID&per_page=5', { headers: mgmtHeaders }),
    ]);

    assert.equal(mgmtCases.status, 200);
    assert.ok(mgmtCases.json.data.length > 0);
    for (const c of mgmtCases.json.data) {
      assert.ok(String(c.mobile_number).includes('X'), `Management /cases mobile must be masked, got ${c.mobile_number}`);
      if (c.ref1_mobile) assert.ok(String(c.ref1_mobile).includes('X'), `Management /cases ref1_mobile must be masked`);
      if (c.ref2_mobile) assert.ok(String(c.ref2_mobile).includes('X'), `Management /cases ref2_mobile must be masked`);
    }

    assert.equal(empQueue.status, 200);
    const target = empQueue.json.data.rows.find((c) => c.case_status === 'ACTIVE' && !c.is_locked);
    assert.ok(target, 'Need an active unlocked case assigned to employee');
    assert.ok(String(target.mobile_number).includes('X'));

    if (empDash.json.data.ptp_followups?.items?.length > 0) {
      for (const item of empDash.json.data.ptp_followups.items) {
        assert.ok(String(item.mobile_number).includes('X'), 'Employee dashboard PTP items must keep mobile masked');
      }
    }
    if (hubRes.json.data.rows?.length > 0) {
      for (const item of hubRes.json.data.rows) {
        assert.ok(String(item.mobile_number).includes('X'), 'Release hub mobile must be masked');
      }
    }
    if (eligRes.json.data?.length > 0) {
      for (const item of eligRes.json.data) {
        assert.ok(String(item.mobile_number).includes('X'), 'Reassign-paid eligible mobile must be masked');
      }
    }
    if (searchRes.json.data?.length > 0) {
      for (const item of searchRes.json.data) {
        assert.ok(String(item.mobile_number).includes('X'), 'Global search mobile must be masked');
      }
    }
    if (paidList.json.data?.length > 0) {
      const payDet = await api(`/payments/${paidList.json.data[0].id}`, { headers: mgmtHeaders });
      assert.equal(payDet.status, 200);
      if (payDet.json.data.case_info?.mobile_number) {
        assert.ok(String(payDet.json.data.case_info.mobile_number).includes('X'), 'Payment detail case mobile must be masked');
      }
    }

    // Management GET /cases/:id must also mask before reveal
    const mgmtDetBefore = await api(`/cases/${target.id}`, { headers: mgmtHeaders });
    assert.equal(mgmtDetBefore.status, 200);
    assert.ok(String(mgmtDetBefore.json.data.case.mobile_number).includes('X'), 'Management detail mobile must stay masked until reveal');

    // Reveal MAIN slot -> unmasked during active call session
    const rev = await api(`/cases/${target.id}/reveal-phone`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({ slot: 'MAIN' }),
    });
    assert.equal(rev.status, 201);
    assert.ok(/^\d{10}$/.test(rev.json.data.phone_number));

    const detWhileOpen = await api(`/cases/${target.id}`, { headers: empHeaders });
    assert.equal(detWhileOpen.status, 200);
    assert.equal(detWhileOpen.json.data.case.mobile_number, rev.json.data.phone_number);
    assert.ok((detWhileOpen.json.data.case.revealed_slots ?? []).includes('MAIN'));
    if (detWhileOpen.json.data.case.ref1_mobile) {
      assert.ok(String(detWhileOpen.json.data.case.ref1_mobile).includes('X'), 'Unrevealed REF1 slot must stay masked');
    }

    // Submit feedback on MAIN -> session closes -> GET /cases/:id re-masks immediately
    const fb = await api(`/cases/${target.id}/feedback`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({
        dialed_slot: 'MAIN',
        availability: 'Yes',
        standard_feedback: 'CB',
        detailed_feedback: 'WF-16 strict privacy re-mask test call completed.',
        feedback_type: 'Hold',
      }),
    });
    assert.equal(fb.status, 201);

    const detAfterClose = await api(`/cases/${target.id}`, { headers: empHeaders });
    assert.equal(detAfterClose.status, 200);
    assert.ok(String(detAfterClose.json.data.case.mobile_number).includes('X'), 'Mobile must re-mask immediately after feedback closes session');
    assert.equal((detAfterClose.json.data.case.revealed_slots ?? []).length, 0);
  });

  await test('FeedbackTaxonomy', 'WF-17', 'Official Feedback Taxonomy defaults & Management-only Custom Feedback Options CRUD', async () => {
    const optsRes = await api('/feedback-options', { headers: empHeaders });
    assert.equal(optsRes.status, 200);
    const d = optsRes.json.data;
    assert.equal(d.defaults.availability_options.length, 3);
    assert.equal(d.defaults.standard_feedback_options.length, 15);
    assert.equal(d.defaults.non_contactable_reasons.length, 9);
    assert.equal(d.defaults.feedback_type_options.length, 3);
    assert.equal(d.can_manage, false);

    // Employee blocked from creating or updating custom options
    const empCreate = await api('/feedback-options', {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({ category: 'STANDARD_FEEDBACK', label: 'Emp Unauthorized Option' }),
    });
    assert.equal(empCreate.status, 403);

    const customLabel = `QA Field PTP ${String(Date.now()).slice(-4)}`;
    const mgmtCreate = await api('/feedback-options', {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({ category: 'STANDARD_FEEDBACK', label: customLabel }),
    });
    assert.equal(mgmtCreate.status, 201, `Custom option create failed: ${mgmtCreate.text}`);
    const optId = mgmtCreate.json.data.id;

    const afterCreate = await api('/feedback-options', { headers: empHeaders });
    assert.ok(afterCreate.json.data.standard_feedback_options.includes(customLabel));

    // Employee blocked from patching custom option
    const empPatch = await api(`/feedback-options/${optId}`, {
      method: 'PATCH',
      headers: empHeaders,
      body: JSON.stringify({ is_active: false }),
    });
    assert.equal(empPatch.status, 403);

    // Employee logs feedback using the newly added custom option
    const empQueue = await api('/telecalling/queue?per_page=5', { headers: empHeaders });
    const c = empQueue.json.data.rows[0];
    assert.ok(c);
    const customFb = await api(`/cases/${c.id}/feedback`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({
        dialed_slot: 'MAIN',
        availability: 'Yes',
        standard_feedback: customLabel,
        detailed_feedback: 'Logged using Management custom option.',
        feedback_type: 'Hold',
      }),
    });
    assert.equal(customFb.status, 201, `Custom option feedback failed: ${customFb.text}`);
    assert.equal(customFb.json.data.standard_feedback, customLabel);

    // Management disables custom option
    const disableRes = await api(`/feedback-options/${optId}`, {
      method: 'PATCH',
      headers: mgmtHeaders,
      body: JSON.stringify({ is_active: false }),
    });
    assert.equal(disableRes.status, 200);
    assert.equal(disableRes.json.data.is_active, false);

    const afterDisable = await api('/feedback-options', { headers: mgmtHeaders });
    assert.ok(!afterDisable.json.data.standard_feedback_options.includes(customLabel));
  });

  await test('Filters & Summary', 'WF-18', 'Feedback today filter, payment_state filter, feedback/paid sorts & live filter_summary reconciliation', async () => {
    const [empTodayCases, mgmtUnpaidCases, tqSorted] = await Promise.all([
      api('/cases?feedback_today=1&payment_state=UNPAID&sort=last_standard_feedback&order=asc&per_page=50', { headers: empHeaders }),
      api('/cases?feedback_today=1&sort=last_feedback_at&order=desc&per_page=50', { headers: mgmtHeaders }),
      api('/telecalling/queue?feedback_today=1&sort=paid_status&order=desc&per_page=30', { headers: empHeaders }),
    ]);

    assert.equal(empTodayCases.status, 200);
    assert.equal(mgmtUnpaidCases.status, 200);
    assert.equal(tqSorted.status, 200);

    for (const resp of [empTodayCases, mgmtUnpaidCases, tqSorted]) {
      const fs = resp.json.meta.filter_summary;
      assert.ok(fs, 'Expected meta.filter_summary');
      assert.equal(fs.total_cases, resp.json.meta.total);
      assert.equal(fs.total_pos, resp.json.meta.total_pos);
      const bSum = fs.by_bucket.reduce((acc, b) => acc + b.count, 0);
      assert.equal(bSum, fs.total_cases, 'filter_summary.by_bucket must sum to total_cases');
      for (const b of fs.by_bucket) {
        const cSum = b.cities.reduce((acc, c) => acc + c.count, 0);
        assert.equal(cSum, b.count, `Nested cities for ${b.bucket} must sum to bucket count`);
      }
    }

    assert.ok(empTodayCases.json.data.length >= 1, 'Expected >=1 feedback-today unpaid case from WF-16/WF-17');
    assert.equal(empTodayCases.json.meta.filter_summary.paid_cases, 0, 'UNPAID filter must return 0 paid cases');
    assert.equal(empTodayCases.json.meta.filter_summary.feedback_today_cases, empTodayCases.json.meta.total);
    assert.ok(
      empTodayCases.json.data.every((c) => c.case_status !== 'ALREADY_PAID' && c.settlement_status !== 'CONFIRMED_SETTLED')
    );
  });

  await test('Peer Transfer', 'WF-19', 'Employee peer transfer initiation from filtered cases & recipient scoping', async () => {
    const [recRes, empCasesRes] = await Promise.all([
      api('/transfers/recipients', { headers: empHeaders }),
      api('/cases?payment_state=UNPAID&per_page=50', { headers: empHeaders }),
    ]);
    assert.equal(recRes.status, 200);
    assert.equal(empCasesRes.status, 200);
    assert.ok(Array.isArray(recRes.json.data) && recRes.json.data.length >= 1, 'Employee must see active peer recipients');

    const activeCase = empCasesRes.json.data.find((c) => c.case_status === 'ACTIVE' && !c.is_locked);
    assert.ok(activeCase, 'Need an active unlocked unpaid case for peer transfer');
    const peer = recRes.json.data.find(
      (r) => r.id !== empUser.id && (!Array.isArray(r.authorized_client_ids) || r.authorized_client_ids.includes(activeCase.client_id))
    );
    if (!peer) return;

    const createTr = await api('/transfers', {
      method: 'POST',
      headers: { ...empHeaders, 'Idempotency-Key': `wf19-tr-${Date.now()}` },
      body: JSON.stringify({
        receiving_user_id: peer.id,
        case_ids: [activeCase.id],
        reason: 'WF-19 filtered unpaid case handover test',
      }),
    });
    assert.equal(createTr.status, 201, `Peer transfer create failed: ${createTr.text}`);
    assert.equal(createTr.json.data.status, 'PENDING_RECIPIENT');
    const trId = createTr.json.data.id;

    const trList = await api('/transfers?scope=outgoing&per_page=20', { headers: empHeaders });
    assert.equal(trList.status, 200);
    assert.ok(trList.json.data.some((t) => t.id === trId));

    // Cleanly cancel so employee portfolio remains stable
    const cancelRes = await api(`/transfers/${trId}/cancel`, {
      method: 'POST',
      headers: empHeaders,
      body: JSON.stringify({ reason: 'Cleanup after WF-19 verification' }),
    });
    assert.equal(cancelRes.status, 200);
  });

  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(`\nTest Summary: ${passed} passed, ${failed} failed out of ${results.length} assertions.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
