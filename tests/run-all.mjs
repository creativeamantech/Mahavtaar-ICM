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

  await test('Reporting', 'REP-02', 'All 28 Collection Reports return 200, legacy rollback report removed, CSV separates DAC/ECS/SPECIAL', async () => {
    const cat = await api('/reports/catalog', { headers: mgmtHeaders });
    assert.equal(cat.status, 200);
    assert.equal(cat.json.data.length, 28);
    for (const key of [
      'reassigned_paid_cases',
      'reassignment_history',
      'new_dac_after_reassignment',
      'executive_historical_attribution',
      'city_emi_performance',
      'emi_shortfall_analysis',
      'target_drr_tracker',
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
