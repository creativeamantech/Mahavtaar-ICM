<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use DateTimeImmutable;
use DateTimeZone;
use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AllocationEngine;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Services\EmiAnalyticsService;
use Mahavtaar\Support\Http;
use PDO;

final class AllocationsController
{
    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);
        [$page, $perPage, $offset] = Http::pagination();

        $cStmt = $pdo->prepare('SELECT COUNT(*) FROM allocation_batches WHERE organization_id = :org_id');
        $cStmt->execute([':org_id' => $ctx['organization_id']]);
        $total = (int)$cStmt->fetchColumn();

        $stmt = $pdo->prepare(
            'SELECT ab.*, cl.name AS client_name, u.full_name AS created_by_name
             FROM allocation_batches ab
             LEFT JOIN clients cl ON cl.id = ab.client_id
             INNER JOIN users u ON u.id = ab.created_by
             WHERE ab.organization_id = :org_id
             ORDER BY ab.created_at DESC
             LIMIT :limit OFFSET :offset'
        );
        $stmt->bindValue(':org_id', (int)$ctx['organization_id'], PDO::PARAM_INT);
        $stmt->bindValue(':limit', $perPage, PDO::PARAM_INT);
        $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
        $stmt->execute();

        Http::success($stmt->fetchAll(), ['page' => $page, 'per_page' => $perPage, 'total' => $total]);
    }

    public static function show(PDO $pdo, int $batchId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $bStmt = $pdo->prepare(
            'SELECT ab.*, cl.name AS client_name, u.full_name AS created_by_name
             FROM allocation_batches ab
             LEFT JOIN clients cl ON cl.id = ab.client_id
             INNER JOIN users u ON u.id = ab.created_by
             WHERE ab.id = :id AND ab.organization_id = :org_id
             LIMIT 1'
        );
        $bStmt->execute([':id' => $batchId, ':org_id' => $ctx['organization_id']]);
        $batch = $bStmt->fetch();
        if (!$batch) {
            Http::error(404, 'ALLOCATION_NOT_FOUND', 'Allocation batch not found.');
        }

        $eStmt = $pdo->prepare(
            'SELECT ae.*, u.full_name, u.employee_code, u.city
             FROM allocation_executives ae
             INNER JOIN users u ON u.id = ae.user_id
             WHERE ae.batch_id = :bid'
        );
        $eStmt->execute([':bid' => $batchId]);

        $pStmt = $pdo->prepare(
            'SELECT apr.*, u.full_name AS executive_name, u.employee_code AS executive_code,
                    c.customer_name, cl.name AS client_name
             FROM allocation_preview_results apr
             INNER JOIN users u ON u.id = apr.executive_id
             INNER JOIN cases c ON c.id = apr.case_id
             INNER JOIN clients cl ON cl.id = c.client_id
             WHERE apr.batch_id = :bid
             ORDER BY apr.sequence_order ASC'
        );
        $pStmt->execute([':bid' => $batchId]);

        $iStmt = $pdo->prepare('SELECT * FROM allocation_batch_items WHERE batch_id = :bid AND validation_status = "INVALID" ORDER BY row_number ASC LIMIT 200');
        $iStmt->execute([':bid' => $batchId]);

        $aStmt = $pdo->prepare('SELECT * FROM allocation_audit WHERE batch_id = :bid ORDER BY created_at DESC');
        $aStmt->execute([':bid' => $batchId]);

        Http::success([
            'batch' => $batch,
            'executives' => $eStmt->fetchAll(),
            'preview_results' => $pStmt->fetchAll(),
            'errors' => $iStmt->fetchAll(),
            'audit' => $aStmt->fetchAll(),
        ]);
    }

    public static function previewEngine(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $method = strtoupper(trim((string)($body['method_code'] ?? 'EQUAL')));
        if (!in_array($method, AllocationEngine::VALID_METHODS, true)) {
            Http::error(422, 'INVALID_ALLOCATION_METHOD', 'Unsupported allocation method.');
        }
        $caseIds = array_values(array_filter(array_map('intval', (array)($body['case_ids'] ?? [])), fn($v) => $v > 0));
        $execIds = array_values(array_filter(array_map('intval', (array)($body['executive_ids'] ?? [])), fn($v) => $v > 0));
        $config = is_array($body['config'] ?? null) ? $body['config'] : [];

        if ($caseIds === [] || $execIds === []) {
            Http::error(422, 'VALIDATION_ERROR', 'Select at least one case and one active executive.');
        }

        $cPlaceholders = implode(',', array_fill(0, count($caseIds), '?'));
        $cStmt = $pdo->prepare("SELECT * FROM cases WHERE organization_id = ? AND id IN ($cPlaceholders)");
        $cStmt->execute(array_merge([(int)$ctx['organization_id']], $caseIds));
        $cases = $cStmt->fetchAll();

        $ePlaceholders = implode(',', array_fill(0, count($execIds), '?'));
        $eStmt = $pdo->prepare(
            "SELECT u.id, u.full_name, u.employee_code, u.city,
                    ecs.max_active_cases, ecs.max_active_pos, ecs.allocation_weight,
                    (SELECT COUNT(*) FROM cases c WHERE c.current_owner_id = u.id AND c.case_status IN ('ACTIVE','RELEASE_REQUESTED')) AS active_cases_count,
                    (SELECT COALESCE(SUM(c.principal_outstanding), 0.00) FROM cases c WHERE c.current_owner_id = u.id AND c.case_status IN ('ACTIVE','RELEASE_REQUESTED')) AS active_pos
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             LEFT JOIN executive_capacity_settings ecs ON ecs.user_id = u.id
             WHERE u.organization_id = ? AND u.status = 'ACTIVE' AND r.code = 'EMPLOYEE' AND u.id IN ($ePlaceholders)"
        );
        $eStmt->execute(array_merge([(int)$ctx['organization_id']], $execIds));
        $execs = $eStmt->fetchAll();
        foreach ($execs as &$ex) {
            $acStmt = $pdo->prepare('SELECT client_id FROM user_client_permissions WHERE user_id = :uid AND can_work = 1');
            $acStmt->execute([':uid' => (int)$ex['id']]);
            $ex['authorized_client_ids'] = array_column($acStmt->fetchAll(), 'client_id');
        }
        unset($ex);

        $sim = AllocationEngine::simulate($method, $cases, $execs, $config);

        $pdo->beginTransaction();
        try {
            $totalPosPaise = 0;
            foreach ($cases as $c) {
                $totalPosPaise += AllocationEngine::toPaise((string)$c['principal_outstanding']);
            }
            $allocPosPaise = 0;
            foreach ($sim['assignments'] as $a) {
                $allocPosPaise += AllocationEngine::toPaise((string)$a['case']['principal_outstanding']);
            }
            $versionsMap = [];
            foreach ($sim['assignments'] as $a) {
                $versionsMap[(string)$a['case']['id']] = (int)$a['case']['row_version'];
            }

            $sourceMode = ($body['source_mode'] ?? '') === 'MANUAL' ? 'MANUAL' : 'ENGINE';
            $ins = $pdo->prepare(
                'INSERT INTO allocation_batches
                 (organization_id, client_id, strategy_id, source_mode, method_code, status, config_json, filters_json, seed_hex,
                  case_versions_json, total_selected_cases, total_selected_pos, allocated_cases_count,
                  allocated_pos, unallocated_cases_count, override_capacity_violations, allow_reassign_existing,
                  imbalance_spread_pos, imbalance_cv_pct, created_by, previewed_at)
                 VALUES (:org_id, :cid, :sid, :sm, :method, "PREVIEWED", :cfg, :flt, :seed, :vers,
                         :tc, :tpos, :ac, :apos, :uc, :ocap, :reassign, :spread, :cv, :uid, UTC_TIMESTAMP(6))'
            );
            $ins->execute([
                ':org_id' => $ctx['organization_id'],
                ':cid' => !empty($body['client_id']) ? (int)$body['client_id'] : null,
                ':sid' => !empty($body['strategy_id']) ? (int)$body['strategy_id'] : null,
                ':sm' => $sourceMode,
                ':method' => $method,
                ':cfg' => json_encode($config, JSON_UNESCAPED_UNICODE),
                ':flt' => !empty($body['filters']) ? json_encode($body['filters'], JSON_UNESCAPED_UNICODE) : null,
                ':seed' => $sim['seed_hex'],
                ':vers' => json_encode($versionsMap),
                ':tc' => count($cases),
                ':tpos' => AllocationEngine::paiseToDecimal($totalPosPaise),
                ':ac' => count($sim['assignments']),
                ':apos' => AllocationEngine::paiseToDecimal($allocPosPaise),
                ':uc' => count($sim['unallocated']) + count($sim['excluded']),
                ':ocap' => !empty($config['allow_capacity_override']) ? 1 : 0,
                ':reassign' => !empty($config['allow_reassign_existing']) ? 1 : 0,
                ':spread' => $sim['imbalance_spread_pos'],
                ':cv' => $sim['imbalance_cv_pct'],
                ':uid' => $ctx['user_id'],
            ]);
            $batchId = (int)$pdo->lastInsertId();

            $assignedCasesOnly = array_map(static fn(array $a): array => $a['case'], $sim['assignments']);
            $token = AllocationEngine::computePreviewToken($batchId, $assignedCasesOnly, $config);
            $pdo->prepare('UPDATE allocation_batches SET preview_token = :tok WHERE id = :id')
                ->execute([':tok' => $token, ':id' => $batchId]);

            $aprIns = $pdo->prepare(
                'INSERT INTO allocation_preview_results
                 (batch_id, sequence_order, case_id, agreement_id, executive_id, previous_owner_id, group_label, bucket, city, principal_outstanding, case_row_version)
                 VALUES (:bid, :seq, :cid, :aid, :eid, :prev, :grp, :bkt, :city, :pos, :ver)'
            );
            foreach ($sim['assignments'] as $seq => $a) {
                $aprIns->execute([
                    ':bid' => $batchId,
                    ':seq' => $seq + 1,
                    ':cid' => $a['case']['id'],
                    ':aid' => $a['case']['agreement_id'],
                    ':eid' => $a['executive_id'],
                    ':prev' => $a['case']['current_owner_id'],
                    ':grp' => $a['group_label'],
                    ':bkt' => $a['case']['bucket'],
                    ':city' => $a['case']['city'],
                    ':pos' => $a['case']['principal_outstanding'],
                    ':ver' => $a['case']['row_version'],
                ]);
            }

            $aeIns = $pdo->prepare(
                'INSERT INTO allocation_executives
                 (batch_id, user_id, current_cases_count, current_pos, proposed_cases_delta, proposed_pos_delta, capacity_max_cases, capacity_max_pos, capacity_violated)
                 VALUES (:bid, :uid, :cc, :cpos, :dc, :dpos, :mc, :mpos, :viol)'
            );
            foreach ($sim['executives'] as $ex) {
                $aeIns->execute([
                    ':bid' => $batchId,
                    ':uid' => $ex['user_id'],
                    ':cc' => $ex['current_cases'],
                    ':cpos' => $ex['current_pos'],
                    ':dc' => $ex['new_cases'],
                    ':dpos' => $ex['new_pos'],
                    ':mc' => $ex['max_cases'],
                    ':mpos' => $ex['max_pos'],
                    ':viol' => $ex['capacity_violated'] ? 1 : 0,
                ]);
            }

            $pdo->commit();
            Http::success([
                'batch_id' => $batchId,
                'preview_token' => $token,
                'seed_hex' => $sim['seed_hex'],
                'total_selected_cases' => count($cases),
                'total_selected_pos' => AllocationEngine::paiseToDecimal($totalPosPaise),
                'allocated_cases_count' => count($sim['assignments']),
                'allocated_pos' => AllocationEngine::paiseToDecimal($allocPosPaise),
                'skipped_paid_count' => (int)($sim['skipped_paid_count'] ?? 0),
                'skipped_paid_pos' => (string)($sim['skipped_paid_pos'] ?? '0.00'),
                'executives' => $sim['executives'],
                'excluded' => $sim['excluded'],
                'unallocated' => $sim['unallocated'],
                'has_capacity_violation' => $sim['has_capacity_violation'],
                'imbalance_spread_pos' => $sim['imbalance_spread_pos'],
                'imbalance_cv_pct' => $sim['imbalance_cv_pct'],
                'bucket_matrix' => $sim['bucket_matrix'] ?? [],
                'city_matrix' => $sim['city_matrix'] ?? [],
                'lmu_breakdown' => $sim['lmu_breakdown'] ?? [],
                'sample_assignments' => array_slice($sim['sample_assignments'] ?? [], 0, 60),
            ], null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function previewBulk(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $sourceMode = ($body['source_mode'] ?? '') === 'BULK_PASTE' ? 'BULK_PASTE' : 'BULK_UPLOAD';
        $fileName = !empty($body['file_name']) ? mb_substr(trim((string)$body['file_name']), 0, 255) : null;
        $rows = is_array($body['rows'] ?? null) ? $body['rows'] : [];
        $defaultExecId = !empty($body['default_executive_id']) ? (int)$body['default_executive_id'] : null;
        $allowReassign = !empty($body['allow_reassign_existing']);
        $allowCapOverride = !empty($body['allow_capacity_override']);
        $excludeInvalid = !empty($body['exclude_invalid_rows']);

        if ($rows === []) {
            Http::error(422, 'EMPTY_BULK_INPUT', 'Provide at least one Agreement ID row.');
        }

        // Load org employees & their capacities / client permissions
        $uStmt = $pdo->prepare(
            "SELECT u.id, u.full_name, u.employee_code, u.email, u.city, u.status,
                    ecs.max_active_cases, ecs.max_active_pos,
                    (SELECT COUNT(*) FROM cases c WHERE c.current_owner_id = u.id AND c.case_status IN ('ACTIVE','RELEASE_REQUESTED')) AS active_cases_count,
                    (SELECT COALESCE(SUM(c.principal_outstanding), 0.00) FROM cases c WHERE c.current_owner_id = u.id AND c.case_status IN ('ACTIVE','RELEASE_REQUESTED')) AS active_pos
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             LEFT JOIN executive_capacity_settings ecs ON ecs.user_id = u.id
             WHERE u.organization_id = :org_id AND r.code = 'EMPLOYEE'"
        );
        $uStmt->execute([':org_id' => $ctx['organization_id']]);
        $empRows = $uStmt->fetchAll();

        $empById = [];
        $tracker = [];
        foreach ($empRows as $er) {
            $uid = (int)$er['id'];
            $acStmt = $pdo->prepare('SELECT client_id FROM user_client_permissions WHERE user_id = :uid AND can_work = 1');
            $acStmt->execute([':uid' => $uid]);
            $er['authorized_client_ids'] = array_map('intval', array_column($acStmt->fetchAll(), 'client_id'));
            $empById[$uid] = $er;
            $tracker[$uid] = [
                'cur_cases' => (int)$er['active_cases_count'],
                'cur_pos' => AllocationEngine::toPaise((string)$er['active_pos']),
                'new_cases' => 0,
                'new_pos' => 0,
            ];
        }

        $seen = [];
        $valid = [];
        $errors = [];

        $cStmt = $pdo->prepare('SELECT * FROM cases WHERE organization_id = :org_id AND agreement_id = :aid LIMIT 1');
        foreach ($rows as $idx => $row) {
            $rowNum = $idx + 1;
            $aid = trim((string)($row['agreement_id'] ?? ''));
            $execIdent = trim((string)($row['executive_identifier'] ?? ''));

            if ($aid === '') {
                $errors[] = ['row_number' => $rowNum, 'agreement_id' => '', 'executive_identifier' => $execIdent, 'error_code' => 'INVALID_DATA', 'error_message' => 'Agreement ID is empty.'];
                continue;
            }
            if (isset($seen[$aid])) {
                $errors[] = ['row_number' => $rowNum, 'agreement_id' => $aid, 'executive_identifier' => $execIdent, 'error_code' => 'DUPLICATE_AGREEMENT_ID', 'error_message' => "Duplicate Agreement ID {$aid} in input."];
                continue;
            }
            $seen[$aid] = true;

            $cStmt->execute([':org_id' => $ctx['organization_id'], ':aid' => $aid]);
            $caseRec = $cStmt->fetch();
            if (!$caseRec) {
                $errors[] = ['row_number' => $rowNum, 'agreement_id' => $aid, 'executive_identifier' => $execIdent, 'error_code' => 'AGREEMENT_NOT_FOUND', 'error_message' => "Agreement ID {$aid} does not exist."];
                continue;
            }

            $exec = null;
            if ($execIdent !== '') {
                $lower = mb_strtolower($execIdent);
                foreach ($empById as $cand) {
                    if (
                        mb_strtolower((string)$cand['full_name']) === $lower ||
                        mb_strtolower((string)$cand['employee_code']) === $lower ||
                        mb_strtolower((string)$cand['email']) === $lower
                    ) {
                        $exec = $cand;
                        break;
                    }
                }
            } elseif ($defaultExecId && isset($empById[$defaultExecId])) {
                $exec = $empById[$defaultExecId];
            }

            if (!$exec) {
                $errors[] = ['row_number' => $rowNum, 'agreement_id' => $aid, 'executive_identifier' => $execIdent, 'error_code' => 'EXECUTIVE_NOT_FOUND', 'error_message' => 'Executive "' . ($execIdent ?: 'unspecified') . '" not found.'];
                continue;
            }
            if ($exec['status'] !== 'ACTIVE') {
                $errors[] = ['row_number' => $rowNum, 'agreement_id' => $aid, 'executive_identifier' => $execIdent, 'error_code' => 'EXECUTIVE_INACTIVE', 'error_message' => $exec['full_name'] . ' is inactive.'];
                continue;
            }
            if (!in_array((int)$caseRec['client_id'], $exec['authorized_client_ids'], true)) {
                $errors[] = ['row_number' => $rowNum, 'agreement_id' => $aid, 'executive_identifier' => $execIdent, 'error_code' => 'EXECUTIVE_UNAUTHORIZED_CLIENT', 'error_message' => $exec['full_name'] . ' is not authorized for this client.'];
                continue;
            }
            if ((int)$caseRec['is_locked'] === 1 || $caseRec['case_status'] === 'RESTRICTED') {
                $errors[] = ['row_number' => $rowNum, 'agreement_id' => $aid, 'executive_identifier' => $execIdent, 'error_code' => 'CASE_LOCKED', 'error_message' => 'Case is locked or restricted.'];
                continue;
            }
            if ($caseRec['case_status'] === 'ALREADY_PAID' || $caseRec['settlement_status'] === 'CONFIRMED_SETTLED') {
                $errors[] = ['row_number' => $rowNum, 'agreement_id' => $aid, 'executive_identifier' => $execIdent, 'error_code' => 'CASE_SETTLED', 'error_message' => 'Case is already settled/paid.'];
                continue;
            }
            if ($caseRec['case_status'] === 'RELEASE_REQUESTED') {
                $errors[] = ['row_number' => $rowNum, 'agreement_id' => $aid, 'executive_identifier' => $execIdent, 'error_code' => 'PENDING_RELEASE_REQUEST', 'error_message' => 'Case has a pending release request.'];
                continue;
            }
            if (!$allowReassign && $caseRec['current_owner_id'] !== null) {
                $errors[] = ['row_number' => $rowNum, 'agreement_id' => $aid, 'executive_identifier' => $execIdent, 'error_code' => 'CASE_ALREADY_ASSIGNED', 'error_message' => 'Case already has an active owner.'];
                continue;
            }

            $eid = (int)$exec['id'];
            $casePos = AllocationEngine::toPaise((string)$caseRec['principal_outstanding']);
            $maxCases = (int)($exec['max_active_cases'] ?? 100);
            $maxPos = AllocationEngine::toPaise((string)($exec['max_active_pos'] ?? '50000000.00'));
            if (
                !$allowCapOverride &&
                ($tracker[$eid]['cur_cases'] + $tracker[$eid]['new_cases'] + 1 > $maxCases ||
                 $tracker[$eid]['cur_pos'] + $tracker[$eid]['new_pos'] + $casePos > $maxPos)
            ) {
                $errors[] = ['row_number' => $rowNum, 'agreement_id' => $aid, 'executive_identifier' => $execIdent, 'error_code' => 'CAPACITY_EXCEEDED', 'error_message' => $exec['full_name'] . ' would exceed active capacity limit.'];
                continue;
            }

            $tracker[$eid]['new_cases']++;
            $tracker[$eid]['new_pos'] += $casePos;
            $valid[] = ['case' => $caseRec, 'executive_id' => $eid, 'exec' => $exec, 'row_number' => $rowNum, 'exec_input' => $execIdent];
        }

        $effective = ($errors !== [] && !$excludeInvalid) ? [] : $valid;
        $allocPosPaise = 0;
        $versionsMap = [];
        foreach ($effective as $a) {
            $allocPosPaise += AllocationEngine::toPaise((string)$a['case']['principal_outstanding']);
            $versionsMap[(string)$a['case']['id']] = (int)$a['case']['row_version'];
        }

        $pdo->beginTransaction();
        try {
            $cfg = ['allow_reassign_existing' => $allowReassign, 'allow_capacity_override' => $allowCapOverride, 'exclude_invalid_rows' => $excludeInvalid];
            $ins = $pdo->prepare(
                'INSERT INTO allocation_batches
                 (organization_id, source_mode, method_code, original_filename, status, config_json,
                  case_versions_json, total_selected_cases, total_selected_pos, allocated_cases_count,
                  allocated_pos, unallocated_cases_count, invalid_rows_count, override_capacity_violations,
                  allow_reassign_existing, created_by, previewed_at)
                 VALUES (:org_id, :sm, "BULK_DIRECT", :fn, "PREVIEWED", :cfg, :vers, :tc, :tpos, :ac, :apos, :uc, :inv, :ocap, :reassign, :uid, UTC_TIMESTAMP(6))'
            );
            $ins->execute([
                ':org_id' => $ctx['organization_id'],
                ':sm' => $sourceMode,
                ':fn' => $fileName,
                ':cfg' => json_encode($cfg),
                ':vers' => json_encode($versionsMap),
                ':tc' => count($rows),
                ':tpos' => AllocationEngine::paiseToDecimal($allocPosPaise),
                ':ac' => count($effective),
                ':apos' => AllocationEngine::paiseToDecimal($allocPosPaise),
                ':uc' => count($errors),
                ':inv' => count($errors),
                ':ocap' => $allowCapOverride ? 1 : 0,
                ':reassign' => $allowReassign ? 1 : 0,
                ':uid' => $ctx['user_id'],
            ]);
            $batchId = (int)$pdo->lastInsertId();
            $token = AllocationEngine::computePreviewToken($batchId, array_map(fn($a) => $a['case'], $effective), $cfg);
            $pdo->prepare('UPDATE allocation_batches SET preview_token = :tok WHERE id = :id')->execute([':tok' => $token, ':id' => $batchId]);

            $aprIns = $pdo->prepare(
                'INSERT INTO allocation_preview_results
                 (batch_id, sequence_order, case_id, agreement_id, executive_id, previous_owner_id, group_label, bucket, city, principal_outstanding, case_row_version)
                 VALUES (:bid, :seq, :cid, :aid, :eid, :prev, NULL, :bkt, :city, :pos, :ver)'
            );
            foreach ($effective as $seq => $a) {
                $aprIns->execute([
                    ':bid' => $batchId,
                    ':seq' => $seq + 1,
                    ':cid' => $a['case']['id'],
                    ':aid' => $a['case']['agreement_id'],
                    ':eid' => $a['executive_id'],
                    ':prev' => $a['case']['current_owner_id'],
                    ':bkt' => $a['case']['bucket'],
                    ':city' => $a['case']['city'],
                    ':pos' => $a['case']['principal_outstanding'],
                    ':ver' => $a['case']['row_version'],
                ]);
            }

            $itemIns = $pdo->prepare(
                'INSERT INTO allocation_batch_items (batch_id, row_number, agreement_id_input, executive_identifier, resolved_case_id, resolved_executive_id, validation_status, error_code, error_message)
                 VALUES (:bid, :rn, :aid, :exi, NULL, NULL, "INVALID", :ec, :em)'
            );
            foreach ($errors as $err) {
                $itemIns->execute([
                    ':bid' => $batchId,
                    ':rn' => $err['row_number'],
                    ':aid' => $err['agreement_id'],
                    ':exi' => $err['executive_identifier'],
                    ':ec' => $err['error_code'],
                    ':em' => $err['error_message'],
                ]);
            }

            $execSnapshots = [];
            $touchedIds = array_values(array_unique(array_map(fn($a) => $a['executive_id'], $valid)));
            sort($touchedIds);
            foreach ($touchedIds as $uid) {
                $ex = $empById[$uid];
                $tr = $tracker[$uid];
                $projCases = $tr['cur_cases'] + $tr['new_cases'];
                $projPos = $tr['cur_pos'] + $tr['new_pos'];
                $maxCases = (int)($ex['max_active_cases'] ?? 100);
                $maxPos = AllocationEngine::toPaise((string)($ex['max_active_pos'] ?? '50000000.00'));
                $execSnapshots[] = [
                    'user_id' => $uid,
                    'full_name' => $ex['full_name'],
                    'employee_code' => $ex['employee_code'],
                    'city' => $ex['city'],
                    'current_cases' => $tr['cur_cases'],
                    'new_cases' => $tr['new_cases'],
                    'projected_cases' => $projCases,
                    'max_cases' => $maxCases,
                    'current_pos' => AllocationEngine::paiseToDecimal($tr['cur_pos']),
                    'new_pos' => AllocationEngine::paiseToDecimal($tr['new_pos']),
                    'projected_pos' => AllocationEngine::paiseToDecimal($projPos),
                    'max_pos' => AllocationEngine::paiseToDecimal($maxPos),
                    'capacity_violated' => $projCases > $maxCases || $projPos > $maxPos,
                ];
            }

            $pdo->commit();
            Http::success([
                'batch_id' => $batchId,
                'preview_token' => $token,
                'total_selected_cases' => count($rows),
                'valid_cases_count' => count($valid),
                'allocated_cases_count' => count($effective),
                'allocated_pos' => AllocationEngine::paiseToDecimal($allocPosPaise),
                'invalid_rows_count' => count($errors),
                'can_commit' => $errors === [] || ($excludeInvalid && count($effective) > 0),
                'executives' => $execSnapshots,
                'errors' => $errors,
                'sample_assignments' => array_slice(array_map(fn($a, $i) => [
                    'sequence_order' => $i + 1,
                    'agreement_id' => $a['case']['agreement_id'],
                    'customer_name' => $a['case']['customer_name'],
                    'city' => $a['case']['city'],
                    'bucket' => $a['case']['bucket'],
                    'principal_outstanding' => $a['case']['principal_outstanding'],
                    'executive_id' => $a['executive_id'],
                    'executive_name' => $a['exec']['full_name'],
                    'executive_code' => $a['exec']['employee_code'],
                ], $effective, array_keys($effective)), 0, 60),
            ], null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function commit(PDO $pdo, int $batchId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $previewToken = (string)($body['preview_token'] ?? '');

        $idemKey = trim((string)($_SERVER['HTTP_IDEMPOTENCY_KEY'] ?? ''));
        $reqHash = hash('sha256', json_encode($body) ?: '{}');
        if ($idemKey !== '') {
            $cached = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], "POST /api/v1/allocations/{$batchId}/commit", $idemKey, $reqHash);
            if ($cached !== null) {
                http_response_code($cached['status']);
                echo json_encode($cached['body']);
                exit;
            }
        }

        $pdo->beginTransaction();
        try {
            $bStmt = $pdo->prepare('SELECT * FROM allocation_batches WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $bStmt->execute([':id' => $batchId, ':org_id' => $ctx['organization_id']]);
            $batch = $bStmt->fetch();
            if (!$batch || $batch['status'] !== 'PREVIEWED') {
                $pdo->rollBack();
                Http::error(409, 'INVALID_BATCH_STATE', 'Batch must be in PREVIEWED state before committing.');
            }
            if (!hash_equals((string)$batch['preview_token'], $previewToken)) {
                $pdo->rollBack();
                Http::error(409, 'PREVIEW_TOKEN_MISMATCH', 'Preview token does not match. Regenerate preview.');
            }

            $pStmt = $pdo->prepare('SELECT * FROM allocation_preview_results WHERE batch_id = :bid ORDER BY case_id ASC');
            $pStmt->execute([':bid' => $batchId]);
            $previewRows = $pStmt->fetchAll();
            if ($previewRows === []) {
                $pdo->rollBack();
                Http::error(422, 'EMPTY_ALLOCATION_PREVIEW', 'No valid assignments in this preview.');
            }

            $caseIds = array_map(fn($r) => (int)$r['case_id'], $previewRows);
            $ph = implode(',', array_fill(0, count($caseIds), '?'));
            $lockStmt = $pdo->prepare("SELECT id, agreement_id, row_version, current_owner_id, is_locked, case_status FROM cases WHERE id IN ($ph) ORDER BY id ASC FOR UPDATE");
            $lockStmt->execute($caseIds);
            $lockedMap = [];
            foreach ($lockStmt->fetchAll() as $lc) {
                $lockedMap[(int)$lc['id']] = $lc;
            }

            $staleIds = [];
            foreach ($previewRows as $pr) {
                $cid = (int)$pr['case_id'];
                $live = $lockedMap[$cid] ?? null;
                if (!$live || (int)$live['row_version'] !== (int)$pr['case_row_version']) {
                    $staleIds[] = $pr['agreement_id'];
                }
            }
            if ($staleIds !== []) {
                $pdo->prepare('UPDATE allocation_batches SET status = "INVALIDATED" WHERE id = :id')->execute([':id' => $batchId]);
                $pdo->commit();
                Http::error(409, 'PREVIEW_STALE', 'One or more cases changed since preview. Regenerate preview.', ['changed_agreement_ids' => implode(', ', $staleIds)]);
            }

            $assignType = match ($batch['source_mode']) {
                'BULK_UPLOAD' => 'BULK_EXCEL',
                'BULK_PASTE' => 'BULK_PASTE',
                'MANUAL' => 'MANUAL_ASSIGN',
                default => 'SMART_ALLOCATION',
            };

            $closeOh = $pdo->prepare('UPDATE case_ownership_history SET released_at = UTC_TIMESTAMP(6) WHERE case_id = :cid AND released_at IS NULL');
            $openOh = $pdo->prepare(
                'INSERT INTO case_ownership_history
                 (organization_id, client_id, case_id, owner_id, assigned_at, released_at, assignment_type, assigned_by, assignment_batch_id)
                 SELECT organization_id, client_id, id, :oid, UTC_TIMESTAMP(6), NULL, :atype, :aby, :bid
                 FROM cases WHERE id = :cid'
            );
            $updCase = $pdo->prepare(
                'UPDATE cases SET current_owner_id = :oid, case_status = "ACTIVE", row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :cid'
            );

            foreach ($previewRows as $pr) {
                $cid = (int)$pr['case_id'];
                $eid = (int)$pr['executive_id'];
                $closeOh->execute([':cid' => $cid]);
                $openOh->execute([':oid' => $eid, ':atype' => $assignType, ':aby' => $ctx['user_id'], ':bid' => $batchId, ':cid' => $cid]);
                $updCase->execute([':oid' => $eid, ':cid' => $cid]);
            }

            $pdo->prepare('UPDATE allocation_batches SET status = "COMMITTED", committed_by = :uid, committed_at = UTC_TIMESTAMP(6) WHERE id = :id')
                ->execute([':uid' => $ctx['user_id'], ':id' => $batchId]);

            $summary = [
                'batch_id' => $batchId,
                'status' => 'COMMITTED',
                'method_code' => $batch['method_code'],
                'source_mode' => $batch['source_mode'],
                'allocated_cases_count' => count($previewRows),
                'allocated_pos' => $batch['allocated_pos'],
                'seed_hex' => $batch['seed_hex'],
            ];
            $pdo->prepare(
                'INSERT INTO allocation_audit (batch_id, organization_id, client_id, operator_id, action, method_code, source_mode, summary_json, request_id)
                 VALUES (:bid, :org_id, :cid, :uid, "ALLOCATION_COMMITTED", :mc, :sm, :sum, :rid)'
            )->execute([
                ':bid' => $batchId,
                ':org_id' => $ctx['organization_id'],
                ':cid' => $batch['client_id'],
                ':uid' => $ctx['user_id'],
                ':mc' => $batch['method_code'],
                ':sm' => $batch['source_mode'],
                ':sum' => json_encode($summary),
                ':rid' => Http::requestId(),
            ]);

            AuditService::log($pdo, (int)$ctx['organization_id'], $batch['client_id'] ? (int)$batch['client_id'] : null, (int)$ctx['user_id'], (string)$ctx['role_code'], 'ALLOCATION_BATCH_COMMITTED', 'allocation_batch', $batchId, null, $summary);

            $pdo->commit();
            $payload = ['ok' => true, 'data' => $summary];
            if ($idemKey !== '') {
                Http::saveIdempotency($pdo, (int)$ctx['organization_id'], "POST /api/v1/allocations/{$batchId}/commit", $idemKey, $reqHash, 200, $payload);
            }
            Http::success($summary);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function downloadSheet(PDO $pdo, int $batchId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $stmt = $pdo->prepare(
            'SELECT apr.sequence_order, apr.agreement_id, c.customer_name, cl.name AS client_name,
                    apr.city, apr.bucket, apr.principal_outstanding, apr.group_label,
                    u.full_name AS assigned_executive, u.employee_code
             FROM allocation_preview_results apr
             INNER JOIN allocation_batches ab ON ab.id = apr.batch_id
             INNER JOIN cases c ON c.id = apr.case_id
             INNER JOIN clients cl ON cl.id = c.client_id
             INNER JOIN users u ON u.id = apr.executive_id
             WHERE apr.batch_id = :bid AND ab.organization_id = :org_id
             ORDER BY apr.sequence_order ASC'
        );
        $stmt->execute([':bid' => $batchId, ':org_id' => $ctx['organization_id']]);
        $rows = $stmt->fetchAll();

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="allocation_sheet_batch_' . $batchId . '.csv"');
        $out = fopen('php://output', 'wb');
        fputcsv($out, ['Seq', 'Agreement ID', 'Customer Name', 'Client', 'City', 'Bucket', 'Principal Outstanding', 'Group', 'Assigned Executive', 'Employee Code']);
        foreach ($rows as $r) {
            fputcsv($out, array_values($r));
        }
        fclose($out);
        exit;
    }

    public static function downloadErrors(PDO $pdo, int $batchId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $stmt = $pdo->prepare(
            'SELECT abi.row_number, abi.agreement_id_input, abi.executive_identifier, abi.error_code, abi.error_message
             FROM allocation_batch_items abi
             INNER JOIN allocation_batches ab ON ab.id = abi.batch_id
             WHERE abi.batch_id = :bid AND ab.organization_id = :org_id AND abi.validation_status = "INVALID"
             ORDER BY abi.row_number ASC'
        );
        $stmt->execute([':bid' => $batchId, ':org_id' => $ctx['organization_id']]);
        $rows = $stmt->fetchAll();

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="allocation_errors_batch_' . $batchId . '.csv"');
        $out = fopen('php://output', 'wb');
        fputcsv($out, ['Row Number', 'Agreement ID', 'Executive Input', 'Error Code', 'Error Message']);
        foreach ($rows as $r) {
            fputcsv($out, array_values($r));
        }
        fclose($out);
        exit;
    }

    public static function bulkTemplate(): never
    {
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="bulk_allocation_template.csv"');
        $out = fopen('php://output', 'wb');
        fputcsv($out, ['agreement_id', 'executive_name']);
        fputcsv($out, ['180100731', 'Rahul Verma']);
        fputcsv($out, ['180101462', 'EMP-DEMO-02']);
        fclose($out);
        exit;
    }

    private static function parseLedgerCsv(array $src, string ...$keys): array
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

    public static function dateLedger(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);
        $orgId = (int)$ctx['organization_id'];

        $istTz = new DateTimeZone('Asia/Kolkata');
        $utcTz = new DateTimeZone('UTC');
        $todayIstObj = new DateTimeImmutable('now', $istTz);
        $istToday = $todayIstObj->format('Y-m-d');

        $rawPreset = strtoupper(trim((string)($_GET['date_preset'] ?? 'ALL')));
        $dateFrom = trim((string)($_GET['date_from'] ?? '')) ?: null;
        $dateTo = trim((string)($_GET['date_to'] ?? '')) ?: null;
        $datePreset = $rawPreset;

        if ($dateFrom !== null || $dateTo !== null) {
            $datePreset = 'CUSTOM';
        } elseif ($rawPreset === 'TODAY') {
            $dateFrom = $istToday;
            $dateTo = $istToday;
        } elseif ($rawPreset === 'YESTERDAY') {
            $yest = $todayIstObj->modify('-1 day')->format('Y-m-d');
            $dateFrom = $yest;
            $dateTo = $yest;
        } elseif ($rawPreset === 'LAST_7D') {
            $dateFrom = $todayIstObj->modify('-6 days')->format('Y-m-d');
            $dateTo = $istToday;
        } elseif ($rawPreset === 'LAST_30D') {
            $dateFrom = $todayIstObj->modify('-29 days')->format('Y-m-d');
            $dateTo = $istToday;
        } else {
            $datePreset = 'ALL';
        }

        $clientIds = array_values(array_filter(
            array_map('intval', self::parseLedgerCsv($_GET, 'client_ids', 'client_id')),
            fn(int $id): bool => $id > 0 && in_array($id, $ctx['authorized_client_ids'], true)
        ));
        $clientFilter = array_flip($clientIds);
        $bucketFilter = array_flip(self::parseLedgerCsv($_GET, 'buckets', 'bucket'));
        $cityFilter = array_flip(self::parseLedgerCsv($_GET, 'cities', 'city'));
        $stateFilter = array_flip(array_map('strtolower', self::parseLedgerCsv($_GET, 'states', 'state')));
        $execFilter = array_flip(array_filter(
            array_map('intval', self::parseLedgerCsv($_GET, 'executive_ids', 'executive_id')),
            fn(int $id): bool => $id > 0
        ));
        $sourceModeFilter = strtoupper(trim((string)($_GET['source_mode'] ?? '')));

        $bStmt = $pdo->prepare(
            "SELECT ab.*, cl.name AS client_name, u.full_name AS created_by_name
             FROM allocation_batches ab
             LEFT JOIN clients cl ON cl.id = ab.client_id
             INNER JOIN users u ON u.id = ab.created_by
             WHERE ab.organization_id = :org_id AND ab.status = 'COMMITTED'
             ORDER BY COALESCE(ab.committed_at, ab.created_at) DESC, ab.id DESC"
        );
        $bStmt->execute([':org_id' => $orgId]);
        $batches = $bStmt->fetchAll();

        $rStmt = $pdo->prepare(
            "SELECT apr.batch_id, apr.case_id, apr.executive_id, apr.bucket, apr.city, apr.principal_outstanding,
                    c.client_id, c.state AS case_state,
                    u.full_name AS executive_name, u.employee_code AS executive_code
             FROM allocation_preview_results apr
             INNER JOIN allocation_batches ab ON ab.id = apr.batch_id
             INNER JOIN cases c ON c.id = apr.case_id
             INNER JOIN users u ON u.id = apr.executive_id
             WHERE ab.organization_id = :org_id AND ab.status = 'COMMITTED'
             ORDER BY apr.sequence_order ASC"
        );
        $rStmt->execute([':org_id' => $orgId]);
        $rowsByBatch = [];
        foreach ($rStmt->fetchAll() as $rr) {
            $rowsByBatch[(int)$rr['batch_id']][] = $rr;
        }

        $dayMap = [];
        $totalBatches = 0;
        $totalAllocatedCases = 0;
        $totalAllocatedPosP = 0;
        $distinctExecIds = [];

        foreach ($batches as $batch) {
            $bid = (int)$batch['id'];
            $sm = (string)$batch['source_mode'];
            if ($sourceModeFilter !== '' && $sm !== $sourceModeFilter) {
                continue;
            }
            $committedIso = (string)($batch['committed_at'] ?: $batch['created_at']);
            $dtIst = (new DateTimeImmutable($committedIso, $utcTz))->setTimezone($istTz);
            $dateIst = $dtIst->format('Y-m-d');
            $timeIst = $dtIst->format('H:i') . ' IST';

            if ($dateFrom !== null && $dateIst < $dateFrom) {
                continue;
            }
            if ($dateTo !== null && $dateIst > $dateTo) {
                continue;
            }

            $allRows = $rowsByBatch[$bid] ?? [];
            $filteredRows = [];
            foreach ($allRows as $r) {
                $rcid = (int)$r['client_id'];
                if ($rcid > 0 && !in_array($rcid, $ctx['authorized_client_ids'], true)) {
                    continue;
                }
                if ($clientFilter !== [] && !isset($clientFilter[$rcid])) {
                    continue;
                }
                if ($bucketFilter !== [] && !isset($bucketFilter[(string)$r['bucket']])) {
                    continue;
                }
                if ($cityFilter !== [] && !isset($cityFilter[(string)$r['city']])) {
                    continue;
                }
                $st = EmiAnalyticsService::inferStateFromCity((string)$r['city'], $r['case_state'] ?? null) ?? '';
                if ($stateFilter !== [] && !isset($stateFilter[strtolower($st)])) {
                    continue;
                }
                if ($execFilter !== [] && !isset($execFilter[(int)$r['executive_id']])) {
                    continue;
                }
                $r['_resolved_state'] = $st;
                $filteredRows[] = $r;
            }

            if ($filteredRows === []) {
                continue;
            }

            $batchBuckets = [];
            $batchCities = [];
            $batchStates = [];
            $batchExecMap = [];
            $batchPosP = 0;

            foreach ($filteredRows as $r) {
                $posP = AllocationEngine::toPaise((string)$r['principal_outstanding']);
                $batchPosP += $posP;
                $batchBuckets[(string)$r['bucket']] = true;
                $batchCities[(string)$r['city']] = true;
                if ($r['_resolved_state'] !== '') {
                    $batchStates[$r['_resolved_state']] = true;
                }
                $eid = (int)$r['executive_id'];
                $distinctExecIds[$eid] = true;
                if (!isset($batchExecMap[$eid])) {
                    $batchExecMap[$eid] = [
                        'user_id' => $eid,
                        'full_name' => (string)$r['executive_name'],
                        'employee_code' => (string)$r['executive_code'],
                        'cases_count' => 0,
                        'pos_p' => 0,
                    ];
                }
                $batchExecMap[$eid]['cases_count']++;
                $batchExecMap[$eid]['pos_p'] += $posP;
            }

            if (!isset($dayMap[$dateIst])) {
                $dayMap[$dateIst] = [
                    'date_ist' => $dateIst,
                    'batches_count' => 0,
                    'allocated_cases_count' => 0,
                    'allocated_pos_p' => 0,
                    'buckets' => [],
                    'cities' => [],
                    'states' => [],
                    'source_modes' => [],
                    'exec_map' => [],
                    'batches' => [],
                ];
            }

            $dayMap[$dateIst]['batches_count']++;
            $dayMap[$dateIst]['allocated_cases_count'] += count($filteredRows);
            $dayMap[$dateIst]['allocated_pos_p'] += $batchPosP;
            $dayMap[$dateIst]['source_modes'][$sm] = true;
            foreach ($batchBuckets as $bk => $_) $dayMap[$dateIst]['buckets'][$bk] = true;
            foreach ($batchCities as $ct => $_) $dayMap[$dateIst]['cities'][$ct] = true;
            foreach ($batchStates as $st => $_) $dayMap[$dateIst]['states'][$st] = true;

            foreach ($batchExecMap as $eid => $ex) {
                if (!isset($dayMap[$dateIst]['exec_map'][$eid])) {
                    $dayMap[$dateIst]['exec_map'][$eid] = [
                        'user_id' => $ex['user_id'],
                        'full_name' => $ex['full_name'],
                        'employee_code' => $ex['employee_code'],
                        'cases_count' => 0,
                        'pos_p' => 0,
                    ];
                }
                $dayMap[$dateIst]['exec_map'][$eid]['cases_count'] += $ex['cases_count'];
                $dayMap[$dateIst]['exec_map'][$eid]['pos_p'] += $ex['pos_p'];
            }

            $bExecList = array_values(array_map(static fn(array $ex): array => [
                'user_id' => $ex['user_id'],
                'full_name' => $ex['full_name'],
                'employee_code' => $ex['employee_code'],
                'cases_count' => $ex['cases_count'],
                'pos' => AllocationEngine::paiseToDecimal($ex['pos_p']),
            ], $batchExecMap));
            usort($bExecList, static fn(array $a, array $b): int => $b['cases_count'] <=> $a['cases_count']);

            $bBktList = array_keys($batchBuckets);
            sort($bBktList);
            $bCityList = array_keys($batchCities);
            sort($bCityList);
            $bStateList = array_keys($batchStates);
            sort($bStateList);

            $dayMap[$dateIst]['batches'][] = [
                'id' => $bid,
                'method_code' => (string)$batch['method_code'],
                'source_mode' => $sm,
                'status' => (string)$batch['status'],
                'client_id' => $batch['client_id'] !== null ? (int)$batch['client_id'] : null,
                'client_name' => $batch['client_id'] !== null ? (string)($batch['client_name'] ?? 'Client') : 'Multi-Client',
                'total_selected_cases' => (int)$batch['total_selected_cases'],
                'allocated_cases_count' => count($filteredRows),
                'allocated_pos' => AllocationEngine::paiseToDecimal($batchPosP),
                'imbalance_cv_pct' => (float)$batch['imbalance_cv_pct'],
                'created_by_name' => (string)($batch['created_by_name'] ?? 'Manager'),
                'committed_at' => $committedIso,
                'committed_time_ist' => $timeIst,
                'buckets' => $bBktList,
                'cities' => $bCityList,
                'states' => $bStateList,
                'executives' => $bExecList,
            ];

            $totalBatches++;
            $totalAllocatedCases += count($filteredRows);
            $totalAllocatedPosP += $batchPosP;
        }

        krsort($dayMap);
        $days = [];
        foreach ($dayMap as $d) {
            $dExecList = array_values(array_map(static fn(array $ex): array => [
                'user_id' => $ex['user_id'],
                'full_name' => $ex['full_name'],
                'employee_code' => $ex['employee_code'],
                'cases_count' => $ex['cases_count'],
                'pos' => AllocationEngine::paiseToDecimal($ex['pos_p']),
            ], $d['exec_map']));
            usort($dExecList, static fn(array $a, array $b): int => AllocationEngine::toPaise($b['pos']) <=> AllocationEngine::toPaise($a['pos']));

            $bkts = array_keys($d['buckets']);
            sort($bkts);
            $cts = array_keys($d['cities']);
            sort($cts);
            $sts = array_keys($d['states']);
            sort($sts);
            $sms = array_keys($d['source_modes']);
            sort($sms);

            $days[] = [
                'date_ist' => $d['date_ist'],
                'batches_count' => $d['batches_count'],
                'allocated_cases_count' => $d['allocated_cases_count'],
                'allocated_pos' => AllocationEngine::paiseToDecimal($d['allocated_pos_p']),
                'buckets' => $bkts,
                'cities' => $cts,
                'states' => $sts,
                'source_modes' => $sms,
                'executives' => $dExecList,
                'batches' => $d['batches'],
            ];
        }

        // Current Unassigned / Ready Pool / Unpaid Backlog under same client/bucket/city/state scope
        $authIdsSql = $ctx['authorized_client_ids']
            ? implode(',', array_map('intval', $ctx['authorized_client_ids']))
            : '0';
        $cStmt = $pdo->prepare(
            "SELECT c.client_id, c.bucket, c.city, c.state, c.current_owner_id, c.case_status, c.settlement_status, c.principal_outstanding
             FROM cases c
             WHERE c.organization_id = :org_id AND c.client_id IN ({$authIdsSql})"
        );
        $cStmt->execute([':org_id' => $orgId]);
        $allCases = $cStmt->fetchAll();

        $allBuckets = [];
        $allCities = [];
        $allStates = [];
        $stillUnassigned = 0;
        $stillUnassignedPosP = 0;
        $readyCases = 0;
        $readyPosP = 0;
        $unpaidUnassigned = 0;
        $unpaidUnassignedPosP = 0;

        foreach ($allCases as $c) {
            $allBuckets[(string)$c['bucket']] = true;
            $allCities[(string)$c['city']] = true;
            $stVal = EmiAnalyticsService::inferStateFromCity((string)$c['city'], $c['state'] ?? null) ?? '';
            if ($stVal !== '') {
                $allStates[$stVal] = true;
            }

            if ($clientFilter !== [] && !isset($clientFilter[(int)$c['client_id']])) continue;
            if ($bucketFilter !== [] && !isset($bucketFilter[(string)$c['bucket']])) continue;
            if ($cityFilter !== [] && !isset($cityFilter[(string)$c['city']])) continue;
            if ($stateFilter !== [] && !isset($stateFilter[strtolower($stVal)])) continue;

            if ($c['current_owner_id'] === null) {
                $posP = AllocationEngine::toPaise((string)$c['principal_outstanding']);
                $stillUnassigned++;
                $stillUnassignedPosP += $posP;
                if ($c['case_status'] === 'READY_TO_ASSIGN') {
                    $readyCases++;
                    $readyPosP += $posP;
                }
                if ($c['case_status'] !== 'ALREADY_PAID' && $c['settlement_status'] !== 'CONFIRMED_SETTLED') {
                    $unpaidUnassigned++;
                    $unpaidUnassignedPosP += $posP;
                }
            }
        }

        $clStmt = $pdo->prepare(
            "SELECT id, name, code FROM clients WHERE organization_id = :org_id AND id IN ({$authIdsSql}) ORDER BY name ASC"
        );
        $clStmt->execute([':org_id' => $orgId]);

        $exStmt = $pdo->prepare(
            "SELECT u.id, u.full_name, u.employee_code
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             WHERE u.organization_id = :org_id AND r.code = 'EMPLOYEE' AND u.status = 'ACTIVE'
             ORDER BY u.full_name ASC"
        );
        $exStmt->execute([':org_id' => $orgId]);

        $bList = array_keys($allBuckets);
        sort($bList);
        $cList = array_keys($allCities);
        sort($cList);
        $sList = array_keys($allStates);
        sort($sList);

        Http::success([
            'date_preset' => $datePreset,
            'date_from' => $dateFrom,
            'date_to' => $dateTo,
            'ist_today' => $istToday,
            'summary' => [
                'total_batches' => $totalBatches,
                'total_allocated_cases' => $totalAllocatedCases,
                'total_allocated_pos' => AllocationEngine::paiseToDecimal($totalAllocatedPosP),
                'distinct_dates_count' => count($days),
                'distinct_executives_count' => count($distinctExecIds),
                'still_unassigned_cases' => $stillUnassigned,
                'still_unassigned_pos' => AllocationEngine::paiseToDecimal($stillUnassignedPosP),
                'ready_to_assign_cases' => $readyCases,
                'ready_to_assign_pos' => AllocationEngine::paiseToDecimal($readyPosP),
                'unpaid_unassigned_cases' => $unpaidUnassigned,
                'unpaid_unassigned_pos' => AllocationEngine::paiseToDecimal($unpaidUnassignedPosP),
            ],
            'days' => $days,
            'facets' => [
                'clients' => $clStmt->fetchAll(),
                'buckets' => $bList,
                'cities' => $cList,
                'states' => $sList,
                'executives' => $exStmt->fetchAll(),
            ],
        ]);
    }
}
