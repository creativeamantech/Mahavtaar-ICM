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

        $firstRowHeaders = [];
        foreach ($rows as $rScan) {
            $decodedScan = json_decode((string)$rScan['raw_json'], true) ?: [];
            foreach (array_keys($decodedScan) as $hk) {
                if (trim((string)$hk) !== '') {
                    $firstRowHeaders[trim((string)$hk)] = true;
                }
            }
        }
        $uploadedHeaders = array_keys($firstRowHeaders);
        $csStmt = $pdo->prepare('SELECT expected_master_headers_json FROM client_settings WHERE client_id = :cid LIMIT 1');
        $csStmt->execute([':cid' => $batch['client_id']]);
        $baselineJson = $csStmt->fetchColumn();
        $baselineHeaders = $baselineJson ? (json_decode((string)$baselineJson, true) ?: []) : [];
        $missingExpectedCols = [];
        if ($baselineHeaders !== []) {
            $lowerUp = array_map(static fn($s) => strtolower(trim((string)$s)), $uploadedHeaders);
            foreach ($baselineHeaders as $bh) {
                $bhl = strtolower(trim((string)$bh));
                if (!in_array($bhl, $lowerUp, true) && empty($mapping[$bh])) {
                    $missingExpectedCols[] = $bh;
                }
            }
        }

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
            $get = static function (string $field) use ($raw, $mapping): string {
                $mk = $mapping[$field] ?? null;
                if ($mk !== null && $mk !== '') {
                    return trim((string)($raw[$mk] ?? ''));
                }
                return trim((string)($raw[$field] ?? ''));
            };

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

            $lookupCase->execute([':org_id' => $ctx['organization_id'], ':cid' => $batch['client_id'], ':aid' => $aid]);
            $existing = $lookupCase->fetch();

            $bccValid = ($bcc === '' || preg_match('/^\d+(\.\d{1,2})?$/', $bcc) === 1);
            $penalValid = ($penal === '' || preg_match('/^\d+(\.\d{1,2})?$/', $penal) === 1);
            $fcValid = ($fc === '' || preg_match('/^\d+(\.\d{1,2})?$/', $fc) === 1);
            $ref1MobValid = ($ref1Mobile === '' || strlen($ref1Mobile) === 10);
            $ref2MobValid = ($ref2Mobile === '' || strlen($ref2Mobile) === 10);

            if (!$existing) {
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

                $newCount++;
                $updRow->execute([':aid' => $aid, ':rhash' => $rowHash, ':act' => 'INSERT', ':diff' => null, ':id' => $row['id']]);
            } else {
                $mobOk = ($mobile === '' || strlen($mobile) === 10);
                $emiOk = ($emi === '' || preg_match('/^\d+(\.\d{1,2})?$/', $emi) === 1);
                $posOk = ($pos === '' || preg_match('/^\d+(\.\d{1,2})?$/', $pos) === 1);
                if (!$mobOk || !$ref1MobValid || !$ref2MobValid || !$emiOk || !$posOk || !$bccValid || !$penalValid || !$fcValid) {
                    $errCount++;
                    $insErr->execute([':bid' => $batchId, ':rnum' => $row['row_number'], ':aid' => $aid, ':fld' => 'row', ':ecode' => 'INVALID_ROW_DATA', ':emsg' => 'Invalid mobile/REF mobile or decimal amount in update row.', ':raw' => $row['raw_json']]);
                    $updRow->execute([':aid' => $aid, ':rhash' => null, ':act' => 'ERROR', ':diff' => null, ':id' => $row['id']]);
                    continue;
                }

                $emiNorm = $emi !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($emi)) : (string)$existing['emi_amount'];
                $posNorm = $pos !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($pos)) : (string)$existing['principal_outstanding'];
                $bccNorm = $bcc !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($bcc)) : (string)$existing['bcc_pending'];
                $penalNorm = $penal !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($penal)) : (string)$existing['penal_pending'];
                $fcNorm = $fc !== ''
                    ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($fc))
                    : (($pos !== '' || $bcc !== '' || $penal !== '')
                        ? EmiAnalyticsService::computeApproxForeclosure($posNorm, $bccNorm, $penalNorm)
                        : (string)($existing['approximate_foreclosure_amount'] ?? EmiAnalyticsService::computeApproxForeclosure($posNorm, $bccNorm, $penalNorm)));
                $rowHash = hash('sha256', implode('|', [$aid, $name !== '' ? $name : (string)$existing['customer_name'], $mobile !== '' ? $mobile : (string)$existing['mobile_number'], $ref1Name, $ref1Mobile, $ref2Name, $ref2Mobile, $city !== '' ? $city : (string)$existing['city'], $resolvedState !== '' ? $resolvedState : (string)($existing['state'] ?? ''), $bucket !== '' ? $bucket : (string)$existing['bucket'], $emiNorm, $posNorm, $bccNorm, $penalNorm, $fcNorm]));

                $diffs = [];
                $compare = [];
                if ($name !== '') $compare['customer_name'] = $name;
                if ($mobile !== '') $compare['mobile_number'] = $mobile;
                if ($ref1Name !== '') $compare['ref1_name'] = $ref1Name;
                if ($ref1Mobile !== '') $compare['ref1_mobile'] = $ref1Mobile;
                if ($ref2Name !== '') $compare['ref2_name'] = $ref2Name;
                if ($ref2Mobile !== '') $compare['ref2_mobile'] = $ref2Mobile;
                if ($city !== '') $compare['city'] = $city;
                if ($stateRaw !== '') $compare['state'] = $resolvedState;
                if ($bucket !== '') $compare['bucket'] = $bucket;
                if ($emi !== '') $compare['emi_amount'] = $emiNorm;
                if ($pos !== '') $compare['principal_outstanding'] = $posNorm;
                if ($bcc !== '') $compare['bcc_pending'] = $bccNorm;
                if ($penal !== '') $compare['penal_pending'] = $penalNorm;
                if ($fc !== '' || $pos !== '' || $bcc !== '' || $penal !== '') {
                    $compare['approximate_foreclosure_amount'] = $fcNorm;
                }
                foreach ($compare as $field => $newVal) {
                    $oldVal = (string)($existing[$field] ?? '');
                    if ($oldVal !== $newVal) {
                        $diffs[$field] = ['old' => $oldVal, 'new' => $newVal];
                    }
                }
                $mappedSet = array_flip(array_values(array_filter($mapping, static fn($v) => is_string($v) && $v !== '')));
                $existingExtras = !empty($existing['extra_attributes_json'])
                    ? (json_decode((string)$existing['extra_attributes_json'], true) ?: [])
                    : [];
                $hasExtraUpdate = false;
                foreach ($raw as $rk => $rv) {
                    $rks = trim((string)$rk);
                    $rvs = trim((string)$rv);
                    if ($rks === '' || $rvs === '' || isset($mappedSet[$rks])) continue;
                    if (($existingExtras[$rks] ?? '') !== $rvs) {
                        $hasExtraUpdate = true;
                        break;
                    }
                }
                if ($diffs === [] && !$hasExtraUpdate) {
                    $skipCount++;
                    $updRow->execute([':aid' => $aid, ':rhash' => $rowHash, ':act' => 'SKIP_UNCHANGED', ':diff' => null, ':id' => $row['id']]);
                } else {
                    if ($diffs === []) {
                        $diffs['enriched_columns'] = ['old' => '—', 'new' => 'Extra columns updated'];
                    }
                    $updateCount++;
                    $updRow->execute([':aid' => $aid, ':rhash' => $rowHash, ':act' => 'UPDATE', ':diff' => json_encode($diffs, JSON_UNESCAPED_UNICODE), ':id' => $row['id']]);
                }
            }
        }

        $validRows = $newCount + $updateCount + $skipCount;
        $pdo->prepare(
            'UPDATE import_batches
             SET status = "PREVIEWED", column_mapping_json = :map, source_headers_json = :shdr, missing_expected_columns_json = :mcol,
                 valid_rows = :vr, error_rows = :er, duplicate_rows = :dr, new_cases_count = :nc, updated_cases_count = :uc, skipped_unchanged_count = :sc
             WHERE id = :id'
        )->execute([
            ':map' => json_encode($mapping, JSON_UNESCAPED_UNICODE),
            ':shdr' => json_encode($uploadedHeaders, JSON_UNESCAPED_UNICODE),
            ':mcol' => $missingExpectedCols !== [] ? json_encode($missingExpectedCols, JSON_UNESCAPED_UNICODE) : null,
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
            $sourceHeaders = json_decode((string)($batch['source_headers_json'] ?? '[]'), true) ?: [];
            $missingExpectedCols = json_decode((string)($batch['missing_expected_columns_json'] ?? '[]'), true) ?: [];

            $csStmt = $pdo->prepare('SELECT expected_master_headers_json FROM client_settings WHERE client_id = :cid LIMIT 1');
            $csStmt->execute([':cid' => $batch['client_id']]);
            $existingBaseline = $csStmt->fetchColumn();
            if (!$existingBaseline && $sourceHeaders !== []) {
                $pdo->prepare(
                    'INSERT INTO client_settings (client_id, expected_master_headers_json)
                     VALUES (:cid, :hdr)
                     ON DUPLICATE KEY UPDATE expected_master_headers_json = COALESCE(expected_master_headers_json, VALUES(expected_master_headers_json))'
                )->execute([':cid' => $batch['client_id'], ':hdr' => json_encode($sourceHeaders, JSON_UNESCAPED_UNICODE)]);
            }

            $rows = $pdo->prepare('SELECT * FROM import_rows WHERE batch_id = :bid AND action_type IN ("INSERT","UPDATE") ORDER BY row_number ASC');
            $rows->execute([':bid' => $batchId]);

            $insCase = $pdo->prepare(
                'INSERT INTO cases (organization_id, client_id, agreement_id, customer_name, mobile_number, ref1_name, ref1_mobile, ref2_name, ref2_mobile, city, state, bucket, emi_amount, principal_outstanding, bcc_pending, penal_pending, approximate_foreclosure_amount, extra_attributes_json, missing_columns_json, case_status, settlement_status, import_batch_id)
                 VALUES (:org_id, :cid, :aid, :name, :mob, :r1n, :r1m, :r2n, :r2m, :city, :state, :bkt, :emi, :pos, :bcc, :penal, :fc, :extra, :miss, "UNASSIGNED", "UNSETTLED", :bid)'
            );
            $updCase = $pdo->prepare(
                'UPDATE cases SET
                   customer_name = COALESCE(:name, customer_name),
                   mobile_number = COALESCE(:mob, mobile_number),
                   ref1_name = COALESCE(:r1n, ref1_name),
                   ref1_mobile = COALESCE(:r1m, ref1_mobile),
                   ref2_name = COALESCE(:r2n, ref2_name),
                   ref2_mobile = COALESCE(:r2m, ref2_mobile),
                   city = COALESCE(:city, city),
                   state = COALESCE(:state, state),
                   bucket = COALESCE(:bkt, bucket),
                   emi_amount = COALESCE(:emi, emi_amount),
                   principal_outstanding = COALESCE(:pos, principal_outstanding),
                   bcc_pending = COALESCE(:bcc, bcc_pending),
                   penal_pending = COALESCE(:penal, penal_pending),
                   approximate_foreclosure_amount = COALESCE(:fc, approximate_foreclosure_amount),
                   extra_attributes_json = :extra,
                   missing_columns_json = :miss,
                   import_batch_id = :bid,
                   row_version = row_version + 1
                 WHERE id = :case_id'
            );
            $insAttr = $pdo->prepare(
                'INSERT INTO case_attributes_history (organization_id, client_id, case_id, import_batch_id, field_name, old_value, new_value, changed_by)
                 VALUES (:org_id, :cid, :case_id, :bid, :fld, :oldv, :newv, :uid)'
            );

            $mappedSet = array_flip(array_values(array_filter($mapping, static fn($v) => is_string($v) && $v !== '')));
            $coreHandled = [
                'agreement_id', 'customer_name', 'mobile_number', 'ref1_name', 'ref1_mobile', 'ref2_name', 'ref2_mobile',
                'city', 'state', 'bucket', 'emi_amount', 'principal_outstanding', 'bcc_pending', 'penal_pending',
                'approximate_foreclosure_amount',
            ];

            $inserted = 0;
            $updated = 0;

            foreach ($rows->fetchAll() as $r) {
                $raw = json_decode((string)$r['raw_json'], true) ?: [];
                $get = static function (string $f) use ($raw, $mapping): string {
                    $mk = $mapping[$f] ?? null;
                    if ($mk !== null && $mk !== '') {
                        return trim((string)($raw[$mk] ?? ''));
                    }
                    return trim((string)($raw[$f] ?? ''));
                };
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
                $stateRaw = $get('state');
                $bktRaw = $get('bucket');
                $emiRaw = str_replace(',', '', $get('emi_amount'));
                $posRaw = str_replace(',', '', $get('principal_outstanding'));
                $bccRaw = str_replace(',', '', $get('bcc_pending'));
                $penalRaw = str_replace(',', '', $get('penal_pending'));
                $fcRaw = str_replace(',', '', $get('approximate_foreclosure_amount'));

                $extras = [];
                foreach ($raw as $rk => $rv) {
                    $rks = trim((string)$rk);
                    $rvs = trim((string)$rv);
                    if ($rks === '' || $rvs === '' || isset($mappedSet[$rks])) continue;
                    if (in_array(strtolower($rks), $coreHandled, true)) continue;
                    $extras[$rks] = $rvs;
                }

                if ($r['action_type'] === 'INSERT') {
                    $state = EmiAnalyticsService::inferStateFromCity($city, $stateRaw);
                    $bkt = EmiAnalyticsService::normalizeBucketCode($bktRaw);
                    $emi = AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($emiRaw));
                    $pos = AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($posRaw));
                    $bcc = $bccRaw !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($bccRaw)) : '0.00';
                    $penal = $penalRaw !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($penalRaw)) : '0.00';
                    $fc = $fcRaw !== ''
                        ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($fcRaw))
                        : EmiAnalyticsService::computeApproxForeclosure($pos, $bcc, $penal);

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
                        ':extra' => $extras !== [] ? json_encode($extras, JSON_UNESCAPED_UNICODE) : null,
                        ':miss' => $missingExpectedCols !== [] ? json_encode($missingExpectedCols, JSON_UNESCAPED_UNICODE) : null,
                        ':bid' => $batchId,
                    ]);
                    $inserted++;
                } else {
                    $cStmt = $pdo->prepare('SELECT * FROM cases WHERE organization_id = :org_id AND client_id = :cid AND agreement_id = :aid LIMIT 1');
                    $cStmt->execute([':org_id' => $ctx['organization_id'], ':cid' => $batch['client_id'], ':aid' => $aid]);
                    $existingCase = $cStmt->fetch();
                    $caseId = (int)$existingCase['id'];

                    $mergedExtras = !empty($existingCase['extra_attributes_json'])
                        ? (json_decode((string)$existingCase['extra_attributes_json'], true) ?: [])
                        : [];
                    foreach ($extras as $ek => $ev) {
                        $mergedExtras[$ek] = $ev;
                    }

                    $missSet = $missingExpectedCols;
                    $missFiltered = [];
                    foreach ($missSet as $mc) {
                        $mcl = strtolower((string)$mc);
                        $hasExistingStd = !empty($existingCase[$mcl]);
                        $hasExistingExt = !empty($mergedExtras[$mc]);
                        if (!$hasExistingStd && !$hasExistingExt) {
                            $missFiltered[] = $mc;
                        }
                    }

                    $updPos = $posRaw !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($posRaw)) : null;
                    $updBcc = $bccRaw !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($bccRaw)) : null;
                    $updPenal = $penalRaw !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($penalRaw)) : null;
                    $updFc = $fcRaw !== ''
                        ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($fcRaw))
                        : (($updPos !== null || $updBcc !== null || $updPenal !== null)
                            ? EmiAnalyticsService::computeApproxForeclosure(
                                $updPos ?? (string)$existingCase['principal_outstanding'],
                                $updBcc ?? (string)$existingCase['bcc_pending'],
                                $updPenal ?? (string)$existingCase['penal_pending']
                            )
                            : null);

                    // Note: preserves current_owner_id, case_status, and omitted repeat columns!
                    $updCase->execute([
                        ':name' => $name !== '' ? $name : null,
                        ':mob' => strlen($mob) === 10 ? $mob : null,
                        ':r1n' => $r1n, ':r1m' => $r1m, ':r2n' => $r2n, ':r2m' => $r2m,
                        ':city' => $city !== '' ? $city : null,
                        ':state' => $stateRaw !== '' ? EmiAnalyticsService::inferStateFromCity($city ?: (string)$existingCase['city'], $stateRaw) : null,
                        ':bkt' => $bktRaw !== '' ? EmiAnalyticsService::normalizeBucketCode($bktRaw) : null,
                        ':emi' => $emiRaw !== '' ? AllocationEngine::paiseToDecimal(AllocationEngine::toPaise($emiRaw)) : null,
                        ':pos' => $updPos,
                        ':bcc' => $updBcc,
                        ':penal' => $updPenal,
                        ':fc' => $updFc,
                        ':extra' => $mergedExtras !== [] ? json_encode($mergedExtras, JSON_UNESCAPED_UNICODE) : null,
                        ':miss' => $missFiltered !== [] ? json_encode($missFiltered, JSON_UNESCAPED_UNICODE) : null,
                        ':bid' => $batchId,
                        ':case_id' => $caseId,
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

    public static function clientSchema(PDO $pdo, int $clientId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);
        AuthMiddleware::assertClientScope($ctx, $clientId);

        $cStmt = $pdo->prepare(
            'SELECT c.id, c.name, cs.expected_master_headers_json
             FROM clients c
             LEFT JOIN client_settings cs ON cs.client_id = c.id AND cs.organization_id = c.organization_id
             WHERE c.id = :cid AND c.organization_id = :org_id LIMIT 1'
        );
        $cStmt->execute([':cid' => $clientId, ':org_id' => $ctx['organization_id']]);
        $client = $cStmt->fetch();
        if (!$client) {
            Http::error(404, 'CLIENT_NOT_FOUND', 'Client not found.');
        }

        $bStmt = $pdo->prepare(
            'SELECT id, original_filename, column_mapping, source_headers_json FROM import_batches
             WHERE organization_id = :org_id AND client_id = :cid ORDER BY created_at ASC LIMIT 1'
        );
        $bStmt->execute([':org_id' => $ctx['organization_id'], ':cid' => $clientId]);
        $first = $bStmt->fetch() ?: null;

        $expected = json_decode((string)($client['expected_master_headers_json'] ?? 'null'), true);
        if (!is_array($expected) || $expected === []) {
            $sh = $first ? json_decode((string)($first['source_headers_json'] ?? 'null'), true) : null;
            $cm = $first ? json_decode((string)($first['column_mapping'] ?? 'null'), true) : null;
            $expected = is_array($sh) && $sh !== [] ? $sh : (is_array($cm) ? array_keys($cm) : [
                'agreement_id', 'customer_name', 'mobile_number', 'city', 'state', 'bucket',
                'emi_amount', 'principal_outstanding', 'bcc_pending', 'penal_pending', 'approximate_foreclosure_amount',
                'ref1_name', 'ref1_mobile', 'ref2_name', 'ref2_mobile',
            ]);
        }

        $cntStmt = $pdo->prepare('SELECT COUNT(*) FROM cases WHERE organization_id = :org_id AND client_id = :cid');
        $cntStmt->execute([':org_id' => $ctx['organization_id'], ':cid' => $clientId]);
        $totalCases = (int)$cntStmt->fetchColumn();

        $mStmt = $pdo->prepare('SELECT missing_columns_json FROM cases WHERE organization_id = :org_id AND client_id = :cid AND missing_columns_json IS NOT NULL');
        $mStmt->execute([':org_id' => $ctx['organization_id'], ':cid' => $clientId]);
        $missCounts = [];
        foreach ($mStmt->fetchAll(\PDO::FETCH_COLUMN) as $rawMiss) {
            $arr = json_decode((string)$rawMiss, true);
            if (is_array($arr)) {
                foreach ($arr as $col) {
                    $colStr = (string)$col;
                    $missCounts[$colStr] = ($missCounts[$colStr] ?? 0) + 1;
                }
            }
        }
        arsort($missCounts);
        $missingSummary = [];
        foreach ($missCounts as $field => $cnt) {
            $missingSummary[] = ['field' => $field, 'missing_cases' => $cnt];
        }

        Http::success([
            'client_id' => $clientId,
            'client_name' => $client['name'],
            'expected_headers' => $expected,
            'baseline_batch_id' => $first ? (int)$first['id'] : null,
            'baseline_filename' => $first ? (string)$first['original_filename'] : null,
            'total_client_cases' => $totalCases,
            'missing_field_counts' => $missingSummary,
        ]);
    }

    public static function vlookupEnrich(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $mode = strtoupper(trim((string)($body['mode'] ?? 'PREVIEW')));
        $clientId = (int)($body['client_id'] ?? 0);
        $fileName = trim((string)($body['file_name'] ?? 'supplementary_enrich.xlsx'));
        $keyColumn = trim((string)($body['key_column'] ?? 'agreement_id'));
        $rows = is_array($body['rows'] ?? null) ? $body['rows'] : [];
        $columnMapping = is_array($body['column_mapping'] ?? null) ? $body['column_mapping'] : [];

        AuthMiddleware::assertClientScope($ctx, $clientId);
        if ($keyColumn === '' || $rows === []) {
            Http::error(422, 'VALIDATION_ERROR', 'Key column and non-empty rows are required.');
        }

        $standardCols = [
            'customer_name', 'father_or_spouse_name', 'mobile_number', 'alternate_mobile', 'email',
            'ref1_name', 'ref1_mobile', 'ref2_name', 'ref2_mobile', 'co_borrower_name', 'co_borrower_mobile',
            'guarantor_name', 'guarantor_mobile', 'city', 'state', 'current_address', 'permanent_address',
            'office_address', 'pincode', 'landmark', 'employer_name', 'bucket', 'product_type', 'branch_name',
            'sanctioned_loan_amount', 'tenure_months', 'emi_paid_count', 'emi_pending_count', 'dpd_days',
            'emi_due_day', 'overdue_amount', 'disbursal_date', 'first_emi_date', 'maturity_date', 'nach_status',
            'last_bank_payment_date', 'last_bank_payment_amount', 'allocation_month', 'asset_description',
            'registration_number', 'engine_number', 'chassis_number',
        ];
        $standardSet = array_flip($standardCols);
        $numericSet = array_flip(['tenure_months', 'emi_paid_count', 'emi_pending_count', 'dpd_days', 'emi_due_day']);
        $decimalSet = array_flip(['sanctioned_loan_amount', 'overdue_amount', 'last_bank_payment_amount']);

        $rawHeaders = [];
        foreach ($rows as $r) {
            if (is_array($r)) {
                foreach (array_keys($r) as $k) {
                    $rawHeaders[(string)$k] = true;
                }
            }
        }
        $rawHeadersList = array_keys($rawHeaders);

        $cStmt = $pdo->prepare('SELECT * FROM cases WHERE organization_id = :org_id AND client_id = :cid');
        $cStmt->execute([':org_id' => $ctx['organization_id'], ':cid' => $clientId]);
        $caseMap = [];
        foreach ($cStmt->fetchAll() as $c) {
            $caseMap[strtolower(trim((string)$c['agreement_id']))] = $c;
        }

        $matched = 0;
        $unmatched = 0;
        $fieldUpdates = 0;
        $unmatchedSamples = [];
        $previewRows = [];

        if ($mode === 'COMMIT') {
            $pdo->beginTransaction();
        }
        try {
            $insAttr = $pdo->prepare(
                'INSERT INTO case_attributes_history (organization_id, client_id, case_id, import_batch_id, field_name, old_value, new_value, changed_by)
                 VALUES (:org_id, :cid, :case_id, NULL, :fld, :oldv, :newv, :uid)'
            );

            foreach ($rows as $idx => $rawRow) {
                if (!is_array($rawRow)) continue;
                $rowNum = $idx + 1;
                $aidRaw = trim((string)($rawRow[$keyColumn] ?? ($rawRow['agreement_id'] ?? '')));
                if ($aidRaw === '' || !isset($caseMap[strtolower($aidRaw)])) {
                    $unmatched++;
                    if (count($unmatchedSamples) < 25) {
                        $unmatchedSamples[] = [
                            'row_number' => $rowNum,
                            'agreement_id' => $aidRaw,
                            'reason' => $aidRaw === '' ? "Missing {$keyColumn}" : 'Agreement ID not found in client master DB',
                        ];
                    }
                    continue;
                }

                $target = $caseMap[strtolower($aidRaw)];
                $matched++;
                $changes = [];
                $missingInRow = [];
                $stdUpdates = [];
                $curExtra = json_decode((string)($target['extra_attributes_json'] ?? '{}'), true);
                if (!is_array($curExtra)) $curExtra = [];
                $extraChanged = false;

                foreach ($rawHeadersList as $srcCol) {
                    if ($srcCol === $keyColumn) continue;
                    $val = trim((string)($rawRow[$srcCol] ?? ''));
                    $mapped = trim((string)($columnMapping[$srcCol] ?? $srcCol));
                    if ($mapped === '' || $mapped === '__IGNORE__') continue;

                    if ($val === '') {
                        $missingInRow[] = $mapped;
                        continue;
                    }

                    if (isset($standardSet[$mapped])) {
                        $oldVal = $target[$mapped] !== null ? (string)$target[$mapped] : null;
                        $normVal = $val;
                        if (isset($decimalSet[$mapped])) {
                            $num = (float)str_replace(',', '', $val);
                            $normVal = number_format($num, 2, '.', '');
                        } elseif (isset($numericSet[$mapped])) {
                            $normVal = (string)(int)str_replace(',', '', $val);
                        }
                        if ((string)($oldVal ?? '') !== $normVal) {
                            $changes[$mapped] = ['old' => $oldVal, 'new' => $normVal, 'target' => 'standard'];
                            $stdUpdates[$mapped] = isset($numericSet[$mapped]) ? (int)$normVal : $normVal;
                            $fieldUpdates++;
                            if ($mode === 'COMMIT') {
                                $insAttr->execute([
                                    ':org_id' => $ctx['organization_id'], ':cid' => $clientId,
                                    ':case_id' => $target['id'], ':fld' => $mapped,
                                    ':oldv' => $oldVal, ':newv' => $normVal, ':uid' => $ctx['user_id'],
                                ]);
                            }
                        }
                    } else {
                        $oldVal = isset($curExtra[$mapped]) ? (string)$curExtra[$mapped] : null;
                        if ((string)($oldVal ?? '') !== $val) {
                            $changes[$mapped] = ['old' => $oldVal, 'new' => $val, 'target' => 'extra'];
                            $curExtra[$mapped] = $val;
                            $extraChanged = true;
                            $fieldUpdates++;
                            if ($mode === 'COMMIT') {
                                $insAttr->execute([
                                    ':org_id' => $ctx['organization_id'], ':cid' => $clientId,
                                    ':case_id' => $target['id'], ':fld' => "extra:{$mapped}",
                                    ':oldv' => $oldVal, ':newv' => $val, ':uid' => $ctx['user_id'],
                                ]);
                            }
                        }
                    }
                }

                if ($mode === 'COMMIT' && ($stdUpdates !== [] || $extraChanged || $missingInRow !== [])) {
                    $sets = ['last_enriched_at = UTC_TIMESTAMP(6)', 'updated_at = UTC_TIMESTAMP(6)'];
                    $execParams = [':cid' => $target['id']];
                    $pIdx = 0;
                    foreach ($stdUpdates as $col => $newVal) {
                        $pKey = ":u_{$pIdx}";
                        $sets[] = "`{$col}` = {$pKey}";
                        $execParams[$pKey] = $newVal;
                        $pIdx++;
                    }
                    if ($extraChanged) {
                        $sets[] = 'extra_attributes_json = :extra_json';
                        $execParams[':extra_json'] = json_encode($curExtra, JSON_UNESCAPED_UNICODE);
                    }
                    $prevMiss = json_decode((string)($target['missing_columns_json'] ?? '[]'), true);
                    $missMap = is_array($prevMiss) ? array_flip($prevMiss) : [];
                    foreach (array_keys($changes) as $ck) unset($missMap[$ck]);
                    foreach ($missingInRow as $mr) {
                        if (empty($target[$mr]) && empty($curExtra[$mr])) $missMap[$mr] = true;
                    }
                    $missList = array_keys($missMap);
                    $sets[] = 'missing_columns_json = :miss_json';
                    $execParams[':miss_json'] = $missList !== [] ? json_encode($missList, JSON_UNESCAPED_UNICODE) : null;

                    $sqlUpd = 'UPDATE cases SET ' . implode(', ', $sets) . ' WHERE id = :cid';
                    $pdo->prepare($sqlUpd)->execute($execParams);
                }

                if (count($previewRows) < 25) {
                    $previewRows[] = [
                        'row_number' => $rowNum,
                        'agreement_id' => $target['agreement_id'],
                        'case_id' => (int)$target['id'],
                        'customer_name' => $target['customer_name'],
                        'status' => 'MATCHED',
                        'changes' => $changes,
                        'missing_in_row' => $missingInRow,
                    ];
                }
            }

            if ($mode === 'COMMIT') {
                $pdo->commit();
            }
        } catch (\Throwable $e) {
            if ($mode === 'COMMIT' && $pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }

        Http::success([
            'mode' => $mode,
            'client_id' => $clientId,
            'total_rows' => count($rows),
            'matched_cases' => $matched,
            'unmatched_rows' => $unmatched,
            'enriched_field_updates' => $fieldUpdates,
            'detected_headers' => $rawHeadersList,
            'missing_from_baseline' => [],
            'unmatched_samples' => $unmatchedSamples,
            'preview_rows' => $previewRows,
        ]);
    }
}
