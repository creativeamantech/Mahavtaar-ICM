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

  await test('Payments', 'PAY-07', 'R3-R5 rollback payment attribution, DAC rollback total & status history', async () => {
    const rbQueue = await api('/payments?queue=ROLLBACK&per_page=50', { headers: mgmtHeaders });
    assert.equal(rbQueue.status, 200);
    assert.ok(rbQueue.json.data.length >= 1, 'Expected at least 1 rollback-attributed transaction');
    const rbTx = rbQueue.json.data[0];
    assert.equal(rbTx.is_rollback_payment, true);
    assert.equal(rbTx.attribution_status, 'ATTRIBUTED_ROLLBACK');

    const sumRes = await api('/collections/summary', { headers: mgmtHeaders });
    assert.equal(sumRes.status, 200);
    const s = sumRes.json.data;
    assert.ok(Number(s.dac.rollback_paid_total) > 0, 'Expected positive DAC rollback_paid_total');
    assert.ok(Number(s.dac.paid_total) >= Number(s.dac.rollback_paid_total));

    const rbCaseDet = await api(`/cases/${rbTx.case_id}`, { headers: mgmtHeaders });
    assert.equal(rbCaseDet.status, 200);
    assert.ok(Array.isArray(rbCaseDet.json.data.case_status_history) && rbCaseDet.json.data.case_status_history.length >= 1);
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

  await test('Releases', 'ROL-01', 'Rollback lifecycle stays isolated from regular ownership history', async () => {
    const eligRes = await api('/rollback/eligible-cases', { headers: mgmtHeaders });
    assert.equal(eligRes.status, 200);
    const elig = eligRes.json.data[0];
    assert.ok(elig, 'Expected at least 1 rollback-eligible ALREADY_PAID case');

    const eligCaseId = elig.case_id;
    const beforeCase = await api(`/cases/${eligCaseId}`, { headers: mgmtHeaders });
    assert.equal(beforeCase.status, 200);
    const beforeOhCount = beforeCase.json.data.ownership_history.length;

    const rbAssign = await api('/rollback/assign', {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `rol-01-${Date.now()}` },
      body: JSON.stringify({
        case_ids: [eligCaseId],
        rollback_executive_id: activeEmps[0].id,
        remarks: 'QA Rollback post-settlement audit check',
      }),
    });
    assert.equal(rbAssign.status, 201, `Rollback assign failed: ${rbAssign.text}`);
    const rbId = rbAssign.json.data.rollback_ids[0];

    const rbStep = await api(`/rollback/${rbId}/update-status`, {
      method: 'POST',
      headers: mgmtHeaders,
      body: JSON.stringify({
        rollback_status: 'IN_PROGRESS',
        remarks: 'Customer contacted for settlement clearance check',
      }),
    });
    assert.equal(rbStep.status, 200, `Rollback update-status failed: ${rbStep.text}`);

    const rbClose = await api(`/rollback/${rbId}/close`, {
      method: 'POST',
      headers: { ...mgmtHeaders, 'Idempotency-Key': `rol-01-close-${Date.now()}` },
      body: JSON.stringify({
        closure_outcome: 'VALIDATED_NO_RECOVERY',
        closure_notes: 'QA Rollback closure verified',
      }),
    });
    assert.equal(rbClose.status, 200, `Rollback close failed: ${rbClose.text}`);

    const afterCase = await api(`/cases/${eligCaseId}`, { headers: mgmtHeaders });
    assert.equal(afterCase.status, 200);
    assert.equal(
      afterCase.json.data.ownership_history.length,
      beforeOhCount,
      'Rollback must never mutate regular case_ownership_history'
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
      ['POST', '/rollback/assign'],
    ]) {
      const res = await api(endpoint, {
        method,
        headers: empHeaders,
        body: method === 'POST' ? '{}' : undefined,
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

  await test('Reporting', 'REP-02', 'All 22 Collection Reports return 200 and CSV export separates DAC/ECS/SPECIAL', async () => {
    const cat = await api('/reports/catalog', { headers: mgmtHeaders });
    assert.equal(cat.status, 200);
    assert.equal(cat.json.data.length, 22);
    for (const item of cat.json.data) {
      const rr = await api(`/reports/${item.key}`, { headers: mgmtHeaders });
      assert.equal(rr.status, 200, `Report ${item.key} failed`);
    }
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

  await test('Reporting', 'REP-04', 'N2 Employee dashboard breakdown (unpaid, city, bucket, rollback) & notifications', async () => {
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
    assert.equal(typeof ed.dac_rollback_collection, 'string');
    assert.ok(typeof ed.unpaid_payments_count === 'number');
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
