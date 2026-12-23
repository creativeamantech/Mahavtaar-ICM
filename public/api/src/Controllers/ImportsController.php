<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AllocationEngine;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Services\EmiAnalyticsService;
use Mahavtaar\Support\Http;
use PDO;

final class ImportsController
{
    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);
        [$page, $perPage, $offset] = Http::pagination();

        $countStmt = $pdo->prepare('SELECT COUNT(*) FROM import_batches WHERE organization_id = :org_id');
        $countStmt->execute([':org_id' => $ctx['organization_id']]);
        $total = (int)$countStmt->fetchColumn();

        $stmt = $pdo->prepare(
            'SELECT ib.*, cl.name AS client_name, cl.code AS client_code,
                    u.full_name AS uploaded_by_name
             FROM import_batches ib
             INNER JOIN clients cl ON cl.id = ib.client_id
             INNER JOIN users u ON u.id = ib.uploaded_by
             WHERE ib.organization_id = :org_id
             ORDER BY ib.created_at DESC
             LIMIT :limit OFFSET :offset'
        );
        $stmt->bindValue(':org_id', (int)$ctx['organization_id'], PDO::PARAM_INT);
        $stmt->bindValue(':limit', $perPage, PDO::PARAM_INT);
        $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
        $stmt->execute();

        Http::success($stmt->fetchAll(), [
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
        ]);
    }

    public static function template(): never
    {
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="master_allocation_template.csv"');
        $out = fopen('php://output', 'wb');
        fputcsv($out, [
            'agreement_id', 'customer_name', 'mobile_number',
            'ref1_name', 'ref1_mobile', 'ref2_name', 'ref2_mobile',
            'city', 'state', 'bucket',
            'emi_amount', 'principal_outstanding', 'bcc_pending', 'penal_pending', 'approximate_foreclosure_amount',
        ]);
        fputcsv($out, ['187329802', 'Ravi Kumar', '9826011001', 'Suresh Kumar', '9826011002', 'Priya Kumar', '9826011003', 'Indore', 'Madhya Pradesh', 'B2', '12500.00', '348500.00', '6400.00', '7540.00', '362440.00']);
        fputcsv($out, ['199001122', 'Ananya Verma', '9826099112', 'Rajesh Verma', '9826099113', '', '', 'Bhopal', 'Madhya Pradesh', 'B1', '9200.00', '215000.00', '4500.00', '5000.00', '']);
        fclose($out);
        exit;
    }

    public static function uploadMaster(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $clientId = (int)($body['client_id'] ?? 0);
        $filename = trim((string)($body['file_name'] ?? 'upload.csv'));
        $rows = (array)($body['rows'] ?? []);
        $allowDuplicate = !empty($body['allow_duplicate_file']);
        $overrideReason = trim((string)($body['duplicate_override_reason'] ?? ''));

        if ($clientId <= 0) {
            Http::error(422, 'VALIDATION_ERROR', 'Select a financial client before uploading.');
        }
        AuthMiddleware::assertClientScope($ctx, $clientId);

        if ($rows === []) {
            Http::error(422, 'EMPTY_IMPORT', 'Uploaded file contains no data rows.');
        }

        $fileHash = hash('sha256', json_encode($rows, JSON_UNESCAPED_UNICODE) ?: '');
        $dupStmt = $pdo->prepare(
            'SELECT id, created_at FROM import_batches
             WHERE organization_id = :org_id AND client_id = :cid AND file_hash = :fhash AND status IN ("COMPLETED","COMPLETED_WITH_ERRORS")
             LIMIT 1'
        );
        $dupStmt->execute([':org_id' => $ctx['organization_id'], ':cid' => $clientId, ':fhash' => $fileHash]);
        $existingFile = $dupStmt->fetch();

        if ($existingFile && (!$allowDuplicate || $overrideReason === '')) {
            Http::error(
                409,
                'DUPLICATE_FILE_DETECTED',
                'This exact file has already been imported for this client. Provide an override reason to proceed.'
            );
        }

        $headers = array_keys((array)$rows[0]);
        $stmt = $pdo->prepare(
            'INSERT INTO import_batches
             (organization_id, client_id, import_type, original_filename, file_hash, duplicate_override_reason, status, total_rows, uploaded_by)
             VALUES (:org_id, :cid, "MASTER_ALLOCATION", :fname, :fhash, :dreason, "UPLOADED", :trows, :uid)'
        );
        $stmt->execute([
            ':org_id' => $ctx['organization_id'],
            ':cid' => $clientId,
            ':fname' => substr($filename, 0, 255),
            ':fhash' => $fileHash,
            ':dreason' => $overrideReason !== '' ? $overrideReason : null,
            ':trows' => count($rows),
            ':uid' => $ctx['user_id'],
        ]);
        $batchId = (int)$pdo->lastInsertId();

        $insRow = $pdo->prepare(
            'INSERT INTO import_rows (batch_id, row_number, raw_json, action_type) VALUES (:bid, :rnum, :rjson, "INSERT")'
        );
        foreach ($rows as $idx => $r) {
            $insRow->execute([
                ':bid' => $batchId,
                ':rnum' => $idx + 1,
                ':rjson' => json_encode($r, JSON_UNESCAPED_UNICODE),
            ]);
        }

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            $clientId,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'MASTER_IMPORT_UPLOADED',
            'import_batch',
            $batchId,
            null,
            ['file_name' => $filename, 'total_rows' => count($rows)]
        );

        Http::success([
            'batch_id' => $batchId,
            'detected_headers' => $headers,
            'total_rows' => count($rows),
        ], null, 201);
    }

    public static function validateAndPreview(PDO $pdo, int $batchId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $mapping = (array)($body['mapping'] ?? []);

        $bStmt = $pdo->prepare('SELECT * FROM import_batches WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $bStmt->execute([':id' => $batchId, ':org_id' => $ctx['organization_id']]);
        $batch = $bStmt->fetch();
        if (!$batch) {
            Http::error(404, 'IMPORT_NOT_FOUND', 'Import batch not found.');
        }

        $pdo->prepare('DELETE FROM import_errors WHERE batch_id = :bid')->execute([':bid' => $batchId]);

        $rStmt = $pdo->prepare('SELECT * FROM import_rows WHERE batch_id = :bid ORDER BY row_number ASC');
        $rStmt->execute([':bid' => $batchId]);
        $rows = $rStmt->fetchAll();

        $seenIds = [];
        $newCount = 0;
        $updateCount = 0;
        $skipCount = 0;
        $dupCount = 0;
        $errCount = 0;

        $lookupCase = $pdo->prepare(
            'SELECT * FROM cases WHERE organization_id = :org_id AND client_id = :cid AND agreement_id = :aid LIMIT 1'
        );
        $updRow = $pdo->prepare(
            'UPDATE import_rows SET agreement_id = :aid, row_hash = :rhash, action_type = :act, diff_json = :diff WHERE id = :id'
        );
        $insErr = $pdo->prepare(
            'INSERT INTO import_errors (batch_id, row_number, agreement_id, field_name, error_code, error_message, raw_row_json)
             VALUES (:bid, :rnum, :aid, :fld, :ecode, :emsg, :raw)'
        );

        foreach ($rows as $row) {
            $raw = json_decode((string)$row['raw_json'], true) ?: [];
            $get = static fn(string $field): string => trim((string)($raw[$mapping[$field] ?? $field] ?? ''));

            $aid = $get('agreement_id');
            $name = $get('customer_name');
            $mobile = preg_replace('/\D+/', '', $get('mobile_number')) ?? '';
            $ref1Name = $get('ref1_name');
            $ref1Mobile = preg_replace('/\D+/', '', $get('ref1_mobile')) ?? '';
            $ref2Name = $get('ref2_name');
            $ref2Mobile = preg_replace('/\D+/', '', $get('ref2_mobile')) ?? '';
            $city = $get('city');
            $stateRaw = $get('state');
            $resolvedState = EmiAnalyticsService::inferStateFromCity($city, $stateRaw) ?? '';
            $bucketRaw = $get('bucket');
            $bucket = $bucketRaw !== '' ? EmiAnalyticsService::normalizeBucketCode($bucketRaw) : '';
            $emi = str_replace(',', '', $get('emi_amount'));
            $pos = str_replace(',', '', $get('principal_outstanding'));
            $bcc = str_replace(',', '', $get('bcc_pending'));
            $penal = str_replace(',', '', $get('penal_pending'));
            $fc = str_replace(',', '', $get('approximate_foreclosure_amount'));

            if ($aid === '') {
                $errCount++;
                $insErr->execute([':bid' => $batchId, ':rnum' => $row['row_number'], ':aid' => null, ':fld' => 'agreement_id', ':ecode' => 'MISSING_AGREEMENT_ID', ':emsg' => 'Agreement ID is required.', ':raw' => $row['raw_json']]);
                $updRow->execute([':aid' => null, ':rhash' => null, ':act' => 'ERROR', ':diff' => null, ':id' => $row['id']]);
                continue;
            }

            if (isset($seenIds[$aid])) {
                $dupCount++;
                $insErr->execute([':bid' => $batchId, ':rnum' => $row['row_number'], ':aid' => $aid, ':fld' => 'agreement_id', ':ecode' => 'DUPLICATE_IN_FILE', ':emsg' => "Duplicate Agreement ID {$aid} in uploaded file.", ':raw' => $row['raw_json']]);
                $updRow->execute([':aid' => $aid, ':rhash' => null, ':act' => 'DUPLICATE', ':diff' => null, ':id' => $row['id']]);
                continue;
            }
            $seenIds[$aid] = true;

            $bccValid = ($bcc === '' || preg_match('/^\d+(\.\d{1,2})?$/', $bcc) === 1);
            $penalValid = ($penal === '' || preg_match('/^\d+(\.\d{1,2})?$/', $penal) === 1);
            $fcValid = ($fc === '' || preg_match('/^\d+(\.\d{1,2})?$/', $fc) === 1);
            $ref1MobValid = ($ref1Mobile === '' || strlen($ref1Mobile) === 10);
            $ref2MobValid = ($ref2Mobile === '' || strlen($ref2Mobile) === 10);
            if ($name === '' || strlen($mobile) !== 10 || !$ref1MobValid || !$ref2MobValid || $city === '' || $bucket === '' || !preg_match('/^\d+(\.\d{1,2})?$/', $emi) || !preg_match('/^\d+(\.\d{1,2})?$/', $pos) || !$bccValid || !$penalValid || !$fcValid) {
                $errCount++;
                $insErr->execute([':bid' => $batchId, ':rnum' => $row['row_number'], ':aid' => $aid, ':fld' => 'row', ':ecode' => 'INVALID_ROW_DATA', ':emsg' => 'Required fields missing or invalid mobile/REF mobile/decimal amount.', ':raw' => $row['raw_json']]);
                $updRow->execute([':aid' => $aid, ':rhash' => null, ':act' => 'ERROR', ':diff' => null, ':id' => $row['id']]);
                continue;
            }

            $emiNorm = AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($emi));
            $posNorm = AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($pos));
            $bccNorm = $bcc !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($bcc)) : '0.00';
            $penalNorm = $penal !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($penal)) : '0.00';
            $fcNorm = $fc !== ''
                ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($fc))
                : EmiAnalyticsService::computeApproxForeclosure($posNorm, $bccNorm, $penalNorm);
            $rowHash = hash('sha256', implode('|', [$aid, $name, $mobile, $ref1Name, $ref1Mobile, $ref2Name, $ref2Mobile, $city, $resolvedState, $bucket, $emiNorm, $posNorm, $bccNorm, $penalNorm, $fcNorm]));

            $lookupCase->execute([':org_id' => $ctx['organization_id'], ':cid' => $batch['client_id'], ':aid' => $aid]);
            $existing = $lookupCase->fetch();

            if (!$existing) {
                $newCount++;
                $updRow->execute([':aid' => $aid, ':rhash' => $rowHash, ':act' => 'INSERT', ':diff' => null, ':id' => $row['id']]);
            } else {
                $diffs = [];
                $compare = [
                    'customer_name' => $name,
                    'mobile_number' => $mobile,
                    'ref1_name' => $ref1Name,
                    'ref1_mobile' => $ref1Mobile,
                    'ref2_name' => $ref2Name,
                    'ref2_mobile' => $ref2Mobile,
                    'city' => $city,
                    'state' => $resolvedState,
                    'bucket' => $bucket,
                    'emi_amount' => $emiNorm,
                    'principal_outstanding' => $posNorm,
                    'bcc_pending' => $bccNorm,
                    'penal_pending' => $penalNorm,
                    'approximate_foreclosure_amount' => $fcNorm,
                ];
                foreach ($compare as $field => $newVal) {
                    $isOptionalText = str_starts_with($field, 'ref') || $field === 'state';
                    $oldVal = (string)($existing[$field] ?? ($isOptionalText ? '' : '0.00'));
                    if ($isOptionalText && $newVal === '') {
                        continue; // Preserve existing REF/state if omitted
                    }
                    if ($oldVal !== $newVal) {
                        $diffs[$field] = ['old' => $oldVal, 'new' => $newVal];
                    }
                }
                if ($diffs === []) {
                    $skipCount++;
                    $updRow->execute([':aid' => $aid, ':rhash' => $rowHash, ':act' => 'SKIP_UNCHANGED', ':diff' => null, ':id' => $row['id']]);
                } else {
                    $updateCount++;
                    $updRow->execute([':aid' => $aid, ':rhash' => $rowHash, ':act' => 'UPDATE', ':diff' => json_encode($diffs, JSON_UNESCAPED_UNICODE), ':id' => $row['id']]);
                }
            }
        }

        $validRows = $newCount + $updateCount + $skipCount;
        $pdo->prepare(
            'UPDATE import_batches
             SET status = "PREVIEWED", column_mapping_json = :map, valid_rows = :vr, error_rows = :er,
                 duplicate_rows = :dr, new_cases_count = :nc, updated_cases_count = :uc, skipped_unchanged_count = :sc
             WHERE id = :id'
        )->execute([
            ':map' => json_encode($mapping, JSON_UNESCAPED_UNICODE),
            ':vr' => $validRows,
            ':er' => $errCount,
            ':dr' => $dupCount,
            ':nc' => $newCount,
            ':uc' => $updateCount,
            ':sc' => $skipCount,
            ':id' => $batchId,
        ]);

        self::show($pdo, $batchId);
    }

    public static function show(PDO $pdo, int $batchId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $bStmt = $pdo->prepare(
            'SELECT ib.*, cl.name AS client_name FROM import_batches ib
             INNER JOIN clients cl ON cl.id = ib.client_id
             WHERE ib.id = :id AND ib.organization_id = :org_id LIMIT 1'
        );
        $bStmt->execute([':id' => $batchId, ':org_id' => $ctx['organization_id']]);
        $batch = $bStmt->fetch();
        if (!$batch) {
            Http::error(404, 'IMPORT_NOT_FOUND', 'Import batch not found.');
        }

        $errStmt = $pdo->prepare('SELECT * FROM import_errors WHERE batch_id = :bid ORDER BY row_number ASC LIMIT 100');
        $errStmt->execute([':bid' => $batchId]);

        $diffStmt = $pdo->prepare(
            'SELECT row_number, agreement_id, action_type, diff_json FROM import_rows
             WHERE batch_id = :bid AND action_type IN ("INSERT","UPDATE") ORDER BY row_number ASC LIMIT 50'
        );
        $diffStmt->execute([':bid' => $batchId]);

        Http::success([
            'batch' => $batch,
            'errors' => $errStmt->fetchAll(),
            'sample_changes' => $diffStmt->fetchAll(),
        ]);
    }

    public static function commit(PDO $pdo, int $batchId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $idemKey = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], "POST /api/v1/imports/{$batchId}/commit", $body);
        $skipInvalid = !empty($body['skip_invalid_rows']);

        $pdo->beginTransaction();
        try {
            $bStmt = $pdo->prepare('SELECT * FROM import_batches WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $bStmt->execute([':id' => $batchId, ':org_id' => $ctx['organization_id']]);
            $batch = $bStmt->fetch();
            if (!$batch || $batch['status'] !== 'PREVIEWED') {
                $pdo->rollBack();
                Http::error(409, 'INVALID_BATCH_STATE', 'Import batch must be previewed before committing.');
            }
            if (((int)$batch['error_rows'] > 0 || (int)$batch['duplicate_rows'] > 0) && !$skipInvalid) {
                $pdo->rollBack();
                Http::error(422, 'IMPORT_HAS_ERRORS', 'Batch has invalid or duplicate rows. Fix them or explicitly choose to skip invalid rows.');
            }

            $mapping = json_decode((string)$batch['column_mapping_json'], true) ?: [];
            $rows = $pdo->prepare('SELECT * FROM import_rows WHERE batch_id = :bid AND action_type IN ("INSERT","UPDATE") ORDER BY row_number ASC');
            $rows->execute([':bid' => $batchId]);

            $insCase = $pdo->prepare(
                'INSERT INTO cases (organization_id, client_id, agreement_id, customer_name, mobile_number, ref1_name, ref1_mobile, ref2_name, ref2_mobile, city, state, bucket, emi_amount, principal_outstanding, bcc_pending, penal_pending, approximate_foreclosure_amount, case_status, settlement_status, import_batch_id)
                 VALUES (:org_id, :cid, :aid, :name, :mob, :r1n, :r1m, :r2n, :r2m, :city, :state, :bkt, :emi, :pos, :bcc, :penal, :fc, "UNASSIGNED", "UNSETTLED", :bid)'
            );
            $updCase = $pdo->prepare(
                'UPDATE cases SET customer_name = :name, mobile_number = :mob,
                   ref1_name = COALESCE(:r1n, ref1_name), ref1_mobile = COALESCE(:r1m, ref1_mobile),
                   ref2_name = COALESCE(:r2n, ref2_name), ref2_mobile = COALESCE(:r2m, ref2_mobile),
                   city = :city, state = COALESCE(:state, state), bucket = :bkt, emi_amount = :emi, principal_outstanding = :pos, bcc_pending = :bcc, penal_pending = :penal, approximate_foreclosure_amount = :fc, import_batch_id = :bid, row_version = row_version + 1
                 WHERE organization_id = :org_id AND client_id = :cid AND agreement_id = :aid'
            );
            $insAttr = $pdo->prepare(
                'INSERT INTO case_attributes_history (organization_id, client_id, case_id, import_batch_id, field_name, old_value, new_value, changed_by)
                 VALUES (:org_id, :cid, :case_id, :bid, :fld, :oldv, :newv, :uid)'
            );

            $inserted = 0;
            $updated = 0;

            foreach ($rows->fetchAll() as $r) {
                $raw = json_decode((string)$r['raw_json'], true) ?: [];
                $get = static fn(string $f): string => trim((string)($raw[$mapping[$f] ?? $f] ?? ''));
                $aid = (string)$r['agreement_id'];
                $name = $get('customer_name');
                $mob = preg_replace('/\D+/', '', $get('mobile_number')) ?? '';
                $r1n = $get('ref1_name') ?: null;
                $r1mRaw = preg_replace('/\D+/', '', $get('ref1_mobile')) ?? '';
                $r1m = $r1mRaw !== '' ? $r1mRaw : null;
                $r2n = $get('ref2_name') ?: null;
                $r2mRaw = preg_replace('/\D+/', '', $get('ref2_mobile')) ?? '';
                $r2m = $r2mRaw !== '' ? $r2mRaw : null;
                $city = $get('city');
                $state = EmiAnalyticsService::inferStateFromCity($city, $get('state'));
                $bkt = EmiAnalyticsService::normalizeBucketCode($get('bucket'));
                $emi = AllocationEngine::paiseToDecimal(AllocationEngine::toPaise(str_replace(',', '', $get('emi_amount'))));
                $pos = AllocationEngine::paiseToDecimal(AllocationEngine::toPaise(str_replace(',', '', $get('principal_outstanding'))));
                $bccRaw = str_replace(',', '', $get('bcc_pending'));
                $penalRaw = str_replace(',', '', $get('penal_pending'));
                $bcc = $bccRaw !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($bccRaw)) : '0.00';
                $penal = $penalRaw !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($penalRaw)) : '0.00';
                $fcRaw = str_replace(',', '', $get('approximate_foreclosure_amount'));
                $fc = $fcRaw !== ''
                    ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($fcRaw))
                    : EmiAnalyticsService::computeApproxForeclosure($pos, $bcc, $penal);

                if ($r['action_type'] === 'INSERT') {
                    $insCase->execute([
                        ':org_id' => $ctx['organization_id'],
                        ':cid' => $batch['client_id'],
                        ':aid' => $aid,
                        ':name' => $name,
                        ':mob' => $mob,
                        ':r1n' => $r1n,
                        ':r1m' => $r1m,
                        ':r2n' => $r2n,
                        ':r2m' => $r2m,
                        ':city' => $city,
                        ':state' => $state,
                        ':bkt' => $bkt,
                        ':emi' => $emi,
                        ':pos' => $pos,
                        ':bcc' => $bcc,
                        ':penal' => $penal,
                        ':fc' => $fc,
                        ':bid' => $batchId,
                    ]);
                    $inserted++;
                } else {
                    $cStmt = $pdo->prepare('SELECT id FROM cases WHERE organization_id = :org_id AND client_id = :cid AND agreement_id = :aid LIMIT 1');
                    $cStmt->execute([':org_id' => $ctx['organization_id'], ':cid' => $batch['client_id'], ':aid' => $aid]);
                    $caseId = (int)$cStmt->fetchColumn();
                    // Note: preserves current_owner_id and case_status!
                    $updCase->execute([
                        ':name' => $name, ':mob' => $mob,
                        ':r1n' => $r1n, ':r1m' => $r1m, ':r2n' => $r2n, ':r2m' => $r2m,
                        ':city' => $city, ':state' => $state, ':bkt' => $bkt,
                        ':emi' => $emi, ':pos' => $pos, ':bcc' => $bcc, ':penal' => $penal, ':fc' => $fc, ':bid' => $batchId,
                        ':org_id' => $ctx['organization_id'], ':cid' => $batch['client_id'], ':aid' => $aid,
                    ]);
                    $diffs = json_decode((string)$r['diff_json'], true) ?: [];
                    foreach ($diffs as $fld => $pair) {
                        $insAttr->execute([
                            ':org_id' => $ctx['organization_id'], ':cid' => $batch['client_id'],
                            ':case_id' => $caseId, ':bid' => $batchId, ':fld' => $fld,
                            ':oldv' => (string)$pair['old'], ':newv' => (string)$pair['new'], ':uid' => $ctx['user_id'],
                        ]);
                    }
                    $updated++;
                }
            }

            $finalStatus = ((int)$batch['error_rows'] > 0 || (int)$batch['duplicate_rows'] > 0) ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
            $pdo->prepare(
                'UPDATE import_batches SET status = :st, confirmed_by = :cby, confirmed_at = UTC_TIMESTAMP(6), completed_at = UTC_TIMESTAMP(6) WHERE id = :id'
            )->execute([':st' => $finalStatus, ':cby' => $ctx['user_id'], ':id' => $batchId]);

            $result = ['batch_id' => $batchId, 'status' => $finalStatus, 'inserted' => $inserted, 'updated' => $updated];
            AuditService::log($pdo, (int)$ctx['organization_id'], (int)$batch['client_id'], (int)$ctx['user_id'], (string)$ctx['role_code'], 'MASTER_IMPORT_COMMITTED', 'import_batch', $batchId, null, $result);
            Http::storeIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], "POST /api/v1/imports/{$batchId}/commit", $idemKey, $body, 200, ['ok' => true, 'data' => $result]);
            $pdo->commit();
            Http::success($result);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function downloadErrors(PDO $pdo, int $batchId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $bStmt = $pdo->prepare('SELECT id, original_filename FROM import_batches WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $bStmt->execute([':id' => $batchId, ':org_id' => $ctx['organization_id']]);
        if (!$bStmt->fetch()) {
            Http::error(404, 'IMPORT_NOT_FOUND', 'Import batch not found.');
        }

        $eStmt = $pdo->prepare('SELECT row_number, agreement_id, field_name, error_code, error_message, raw_row_json FROM import_errors WHERE batch_id = :bid ORDER BY row_number ASC');
        $eStmt->execute([':bid' => $batchId]);
        $errors = $eStmt->fetchAll();

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="import_errors_batch_' . $batchId . '.csv"');
        $out = fopen('php://output', 'wb');
        fputcsv($out, ['Row Number', 'Agreement ID', 'Field', 'Error Code', 'Error Message', 'Raw Data']);
        foreach ($errors as $e) {
            fputcsv($out, [$e['row_number'], $e['agreement_id'], $e['field_name'], $e['error_code'], $e['error_message'], $e['raw_row_json']]);
        }
        fclose($out);
        exit;
    }
}
