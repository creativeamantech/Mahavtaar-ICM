<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use DateTimeImmutable;
use DateTimeZone;
use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Support\Http;
use PDO;

final class PaymentsController
{
    private static function parseIstTimestampToUtc(string $dateStr, string $timeStr): array
    {
        $d = trim($dateStr);
        $t = trim($timeStr);
        $rawStr = trim($d . ($t !== '' ? ' ' . $t : ''));
        if ($d === '') {
            return ['ok' => false, 'utc' => null, 'raw' => $rawStr];
        }

        $ist = new DateTimeZone('Asia/Kolkata');
        $utc = new DateTimeZone('UTC');

        // Support ISO with offset directly if present
        if (preg_match('/(Z|[+-]\d{2}:?\d{2})$/i', $rawStr) === 1) {
            try {
                $dt = new DateTimeImmutable($rawStr);
                return ['ok' => true, 'utc' => $dt->setTimezone($utc)->format('Y-m-d H:i:s.000000'), 'raw' => $rawStr];
            } catch (\Throwable) {
                return ['ok' => false, 'utc' => null, 'raw' => $rawStr];
            }
        }

        $timePart = $t !== '' ? $t : '12:00:00';
        if (preg_match('/^\d{1,2}:\d{2}$/', $timePart) === 1) {
            $timePart .= ':00';
        }
        $candidate = $d . ' ' . $timePart;
        foreach (['Y-m-d H:i:s', 'd-m-Y H:i:s', 'd/m/Y H:i:s', 'Y/m/d H:i:s'] as $fmt) {
            $dt = DateTimeImmutable::createFromFormat($fmt, $candidate, $ist);
            if ($dt instanceof DateTimeImmutable) {
                return ['ok' => true, 'utc' => $dt->setTimezone($utc)->format('Y-m-d H:i:s.000000'), 'raw' => $rawStr . ' IST'];
            }
        }

        return ['ok' => false, 'utc' => null, 'raw' => $rawStr];
    }

    private static function handleAlreadyPaidNoOwnerTransition(
        PDO $pdo,
        int $orgId,
        int $caseId,
        string $txAmount,
        string $sourceRef,
        string $rawTs,
        int $actorId
    ): void {
        $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
        $cStmt->execute([':id' => $caseId, ':org_id' => $orgId]);
        $c = $cStmt->fetch();
        if (
            !$c ||
            $c['case_status'] === 'ALREADY_PAID' ||
            $c['settlement_status'] === 'CONFIRMED_SETTLED' ||
            $c['case_status'] === 'ROLLBACK_ASSIGNED' ||
            $c['case_status'] === 'ROLLBACK_CLOSED'
        ) {
            return;
        }

        $prevStatus = $c['case_status'];
        $prevSettlement = $c['settlement_status'];

        $pdo->prepare('UPDATE case_ownership_history SET released_at = UTC_TIMESTAMP(6) WHERE case_id = :cid AND released_at IS NULL')
            ->execute([':cid' => $caseId]);

        $pdo->prepare(
            "UPDATE cases
             SET case_status = 'ALREADY_PAID', settlement_status = 'CONFIRMED_SETTLED',
                 current_owner_id = NULL, is_locked = 1, row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6)
             WHERE id = :cid"
        )->execute([':cid' => $caseId]);

        $hasSet = $pdo->prepare('SELECT id FROM case_settlements WHERE case_id = :cid AND is_active = 1 LIMIT 1');
        $hasSet->execute([':cid' => $caseId]);
        if (!$hasSet->fetch()) {
            $pdo->prepare(
                'INSERT INTO case_settlements
                 (organization_id, client_id, case_id, confirmed_paid_total, foreclosure_amount, settlement_amount, settlement_notes, confirmed_by, is_active)
                 VALUES (:org_id, :cid, :case_id, :ptot, :fc, :samt, :notes, :uid, 1)'
            )->execute([
                ':org_id' => $orgId,
                ':cid' => $c['client_id'],
                ':case_id' => $caseId,
                ':ptot' => $txAmount,
                ':fc' => $c['approximate_foreclosure_amount'],
                ':samt' => $txAmount,
                ':notes' => "Auto-recorded Already Paid - No Owner ({$sourceRef}) per R2.",
                ':uid' => $actorId,
            ]);
        }

        $pdo->prepare(
            "INSERT INTO case_status_history
             (organization_id, client_id, case_id, from_case_status, to_case_status, from_settlement_status, to_settlement_status, changed_by, reason, source_event)
             VALUES (:org_id, :cid, :case_id, :fcs, 'ALREADY_PAID', :fss, 'CONFIRMED_SETTLED', :uid, :reason, 'PAYMENT_ALREADY_PAID_NO_OWNER')"
        )->execute([
            ':org_id' => $orgId,
            ':cid' => $c['client_id'],
            ':case_id' => $caseId,
            ':fcs' => $prevStatus,
            ':fss' => $prevSettlement,
            ':uid' => $actorId,
            ':reason' => "Already Paid with no owner at {$rawTs} ({$sourceRef}).",
        ]);
    }

    private static function recomputeCaseSettlementFlag(PDO $pdo, int $caseId): void
    {
        $cStmt = $pdo->prepare('SELECT id, settlement_status, approximate_foreclosure_amount FROM cases WHERE id = :id LIMIT 1');
        $cStmt->execute([':id' => $caseId]);
        $c = $cStmt->fetch();
        if (!$c || $c['settlement_status'] === 'CONFIRMED_SETTLED') {
            return;
        }

        $sumStmt = $pdo->prepare(
            "SELECT COALESCE(SUM(amount), 0.00) FROM payment_transactions WHERE case_id = :cid AND decision_status = 'PAID'"
        );
        $sumStmt->execute([':cid' => $caseId]);
        $paidTotal = (float)$sumStmt->fetchColumn();
        $fc = (float)$c['approximate_foreclosure_amount'];

        $nextFlag = 'UNSETTLED';
        if ($paidTotal > 0.0) {
            $nextFlag = ($fc > 0.0 && $paidTotal >= $fc) ? 'PENDING_CONFIRMATION' : 'PARTIAL_PAID';
        }

        $pdo->prepare('UPDATE cases SET settlement_status = :ss, updated_at = UTC_TIMESTAMP(6) WHERE id = :cid')
            ->execute([':ss' => $nextFlag, ':cid' => $caseId]);
    }

    public static function collectionsSummary(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $orgId = (int)$ctx['organization_id'];
        $isMgmt = $ctx['role'] === 'MANAGEMENT';

        $where = ['pt.organization_id = :org_id'];
        $params = [':org_id' => $orgId];

        if (!$isMgmt) {
            $where[] = 'pt.attributed_owner_id = :self_uid';
            $params[':self_uid'] = (int)$ctx['user_id'];
        } else {
            $execId = (int)($_GET['executive_id'] ?? 0);
            if ($execId > 0) {
                $where[] = 'pt.attributed_owner_id = :exec_id';
                $params[':exec_id'] = $execId;
            }
            $clientId = (int)($_GET['client_id'] ?? 0);
            if ($clientId > 0) {
                $where[] = 'pt.client_id = :client_id';
                $params[':client_id'] = $clientId;
            }
        }

        $month = trim((string)($_GET['month'] ?? ''));
        if (preg_match('/^\d{4}-\d{2}$/', $month) === 1) {
            $where[] = "DATE_FORMAT(CONVERT_TZ(pt.payment_ts, '+00:00', '+05:30'), '%Y-%m') = :month";
            $params[':month'] = $month;
        }

        $whereSql = implode(' AND ', $where);
        $stmt = $pdo->prepare(
            "SELECT
                pt.payment_type,
                COALESCE(SUM(CASE WHEN pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS paid_total,
                SUM(CASE WHEN pt.decision_status = 'PAID' THEN 1 ELSE 0 END) AS paid_count,
                COALESCE(SUM(CASE WHEN pt.decision_status = 'PAID' AND pt.is_rollback_payment = 1 THEN pt.amount ELSE 0.00 END), 0.00) AS rollback_paid_total,
                SUM(CASE WHEN pt.decision_status = 'PAID' AND pt.is_rollback_payment = 1 THEN 1 ELSE 0 END) AS rollback_paid_count,
                COALESCE(SUM(CASE WHEN pt.decision_status = 'PENDING_REVIEW' THEN pt.amount ELSE 0.00 END), 0.00) AS pending_total,
                SUM(CASE WHEN pt.decision_status = 'PENDING_REVIEW' THEN 1 ELSE 0 END) AS pending_count,
                COALESCE(SUM(CASE WHEN pt.decision_status = 'UNPAID' THEN pt.amount ELSE 0.00 END), 0.00) AS unpaid_total,
                COALESCE(SUM(CASE WHEN pt.decision_status = 'REVERSED' THEN pt.amount ELSE 0.00 END), 0.00) AS reversed_total
             FROM payment_transactions pt
             WHERE {$whereSql}
             GROUP BY pt.payment_type"
        );
        $stmt->execute($params);
        $grouped = [];
        foreach ($stmt->fetchAll() as $r) {
            $grouped[$r['payment_type']] = [
                'paid_total' => (string)$r['paid_total'],
                'paid_count' => (int)$r['paid_count'],
                'rollback_paid_total' => (string)$r['rollback_paid_total'],
                'rollback_paid_count' => (int)$r['rollback_paid_count'],
                'pending_total' => (string)$r['pending_total'],
                'pending_count' => (int)$r['pending_count'],
                'unpaid_total' => (string)$r['unpaid_total'],
                'reversed_total' => (string)$r['reversed_total'],
            ];
        }

        $empty = [
            'paid_total' => '0.00',
            'paid_count' => 0,
            'rollback_paid_total' => '0.00',
            'rollback_paid_count' => 0,
            'pending_total' => '0.00',
            'pending_count' => 0,
            'unpaid_total' => '0.00',
            'reversed_total' => '0.00',
        ];

        $qStmt = $pdo->prepare(
            "SELECT
                SUM(CASE WHEN decision_status = 'PENDING_REVIEW' THEN 1 ELSE 0 END) AS pending_review_count,
                SUM(CASE WHEN attribution_status IN ('EXCEPTION_NO_OWNER','EXCEPTION_AMBIGUOUS','EXCEPTION_NO_TIMESTAMP') THEN 1 ELSE 0 END) AS exceptions_count,
                SUM(CASE WHEN attribution_status = 'ALREADY_PAID_NO_OWNER' THEN 1 ELSE 0 END) AS already_paid_no_owner_count,
                SUM(CASE WHEN is_rollback_payment = 1 THEN 1 ELSE 0 END) AS rollback_count
             FROM payment_transactions pt
             WHERE {$whereSql}"
        );
        $qStmt->execute($params);
        $qRow = $qStmt->fetch();

        Http::success([
            'dac' => $grouped['DAC'] ?? $empty,
            'ecs' => $grouped['ECS'] ?? $empty,
            'special' => $grouped['SPECIAL'] ?? $empty,
            'pending_review_count' => (int)($qRow['pending_review_count'] ?? 0),
            'exceptions_count' => (int)($qRow['exceptions_count'] ?? 0),
            'already_paid_no_owner_count' => (int)($qRow['already_paid_no_owner_count'] ?? 0),
            'rollback_count' => (int)($qRow['rollback_count'] ?? 0),
        ]);
    }

    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        [$page, $perPage, $offset] = Http::pagination();

        $where = ['pt.organization_id = :org_id'];
        $params = [':org_id' => (int)$ctx['organization_id']];

        if ($ctx['role'] !== 'MANAGEMENT') {
            $where[] = 'pt.attributed_owner_id = :self_uid';
            $params[':self_uid'] = (int)$ctx['user_id'];
        } else {
            if (($cid = (int)($_GET['client_id'] ?? 0)) > 0) {
                $where[] = 'pt.client_id = :client_id';
                $params[':client_id'] = $cid;
            }
            if (($eid = (int)($_GET['executive_id'] ?? 0)) > 0) {
                $where[] = 'pt.attributed_owner_id = :exec_id';
                $params[':exec_id'] = $eid;
            }
        }

        $queue = strtoupper(trim((string)($_GET['queue'] ?? '')));
        if ($queue === 'PENDING_REVIEW') {
            $where[] = "pt.decision_status = 'PENDING_REVIEW'";
        } elseif ($queue === 'PAID') {
            $where[] = "pt.decision_status = 'PAID'";
        } elseif ($queue === 'UNPAID') {
            $where[] = "pt.decision_status = 'UNPAID'";
        } elseif ($queue === 'REVERSED') {
            $where[] = "pt.decision_status = 'REVERSED'";
        } elseif ($queue === 'EXCEPTIONS') {
            $where[] = "pt.attribution_status IN ('EXCEPTION_NO_OWNER','EXCEPTION_AMBIGUOUS','EXCEPTION_NO_TIMESTAMP')";
        } elseif ($queue === 'ALREADY_PAID_NO_OWNER') {
            $where[] = "pt.attribution_status = 'ALREADY_PAID_NO_OWNER'";
        } elseif ($queue === 'ROLLBACK') {
            $where[] = 'pt.is_rollback_payment = 1';
        }

        $ptype = strtoupper(trim((string)($_GET['payment_type'] ?? '')));
        if (in_array($ptype, ['DAC', 'ECS', 'SPECIAL'], true)) {
            $where[] = 'pt.payment_type = :ptype';
            $params[':ptype'] = $ptype;
        }

        if (($caseId = (int)($_GET['case_id'] ?? 0)) > 0) {
            $where[] = 'pt.case_id = :case_id';
            $params[':case_id'] = $caseId;
        }

        $month = trim((string)($_GET['month'] ?? ''));
        if (preg_match('/^\d{4}-\d{2}$/', $month) === 1) {
            $where[] = "DATE_FORMAT(CONVERT_TZ(pt.payment_ts, '+00:00', '+05:30'), '%Y-%m') = :month";
            $params[':month'] = $month;
        }

        $q = trim((string)($_GET['q'] ?? ''));
        if ($q !== '') {
            $where[] = '(pt.agreement_id LIKE :q1 OR pt.source_reference LIKE :q2 OR pt.transaction_code LIKE :q3 OR c.customer_name LIKE :q4)';
            $like = '%' . $q . '%';
            $params[':q1'] = $like;
            $params[':q2'] = $like;
            $params[':q3'] = $like;
            $params[':q4'] = $like;
        }

        $whereSql = implode(' AND ', $where);
        $cntStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM payment_transactions pt INNER JOIN cases c ON c.id = pt.case_id WHERE {$whereSql}"
        );
        $cntStmt->execute($params);
        $total = (int)$cntStmt->fetchColumn();

        $sql = "SELECT pt.*, c.customer_name, c.city, c.bucket, c.principal_outstanding, c.case_status, c.settlement_status,
                       cl.name AS client_name, cl.code AS client_code,
                       u_own.full_name AS attributed_owner_name, u_own.employee_code AS attributed_owner_code,
                       u_dec.full_name AS decision_by_name
                FROM payment_transactions pt
                INNER JOIN cases c ON c.id = pt.case_id
                INNER JOIN clients cl ON cl.id = pt.client_id
                LEFT JOIN users u_own ON u_own.id = pt.attributed_owner_id
                LEFT JOIN users u_dec ON u_dec.id = pt.decision_by
                WHERE {$whereSql}
                ORDER BY COALESCE(pt.payment_ts, pt.created_at) DESC, pt.id DESC
                LIMIT :limit OFFSET :offset";

        $stmt = $pdo->prepare($sql);
        foreach ($params as $k => $v) {
            $stmt->bindValue($k, $v);
        }
        $stmt->bindValue(':limit', $perPage, PDO::PARAM_INT);
        $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
        $stmt->execute();

        Http::success($stmt->fetchAll(), ['page' => $page, 'per_page' => $perPage, 'total' => $total]);
    }

    public static function batches(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);
        [$page, $perPage, $offset] = Http::pagination();

        $cntStmt = $pdo->prepare('SELECT COUNT(*) FROM payment_upload_batches WHERE organization_id = :org_id');
        $cntStmt->execute([':org_id' => $ctx['organization_id']]);
        $total = (int)$cntStmt->fetchColumn();

        $stmt = $pdo->prepare(
            'SELECT pub.*, cl.name AS client_name, cl.code AS client_code, u.full_name AS uploaded_by_name
             FROM payment_upload_batches pub
             INNER JOIN clients cl ON cl.id = pub.client_id
             INNER JOIN users u ON u.id = pub.uploaded_by
             WHERE pub.organization_id = :org_id
             ORDER BY pub.created_at DESC
             LIMIT :limit OFFSET :offset'
        );
        $stmt->bindValue(':org_id', (int)$ctx['organization_id'], PDO::PARAM_INT);
        $stmt->bindValue(':limit', $perPage, PDO::PARAM_INT);
        $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
        $stmt->execute();

        Http::success($stmt->fetchAll(), ['page' => $page, 'per_page' => $perPage, 'total' => $total]);
    }

    public static function template(): never
    {
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="payment_import_template.csv"');
        $out = fopen('php://output', 'wb');
        fputcsv($out, ['agreement_id', 'source_reference', 'amount', 'payment_type', 'payment_date', 'payment_time', 'decision']);
        fputcsv($out, ['180100024', 'UTR-2026-881201', '12500.00', 'DAC', '2026-12-18', '14:25:00', 'PAID']);
        fputcsv($out, ['180100755', 'NACH-ECS-55019', '8400.00', 'ECS', '2026-12-18', '10:05:00', '']);
        fputcsv($out, ['180101486', 'SPL-OTS-91002', '45000.00', 'SPECIAL', '2026-12-18', '16:40:00', 'PAID']);
        fclose($out);
        exit;
    }

    public static function uploadImport(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $clientId = (int)($body['client_id'] ?? 0);
        $filename = trim((string)($body['file_name'] ?? 'payments.csv'));
        $rows = (array)($body['rows'] ?? []);
        $allowDuplicate = !empty($body['allow_duplicate_file']);
        $overrideReason = trim((string)($body['duplicate_override_reason'] ?? ''));

        if ($clientId <= 0) {
            Http::error(422, 'VALIDATION_ERROR', 'Select a financial client before uploading.');
        }
        AuthMiddleware::assertClientScope($ctx, $clientId);
        if ($rows === []) {
            Http::error(422, 'EMPTY_IMPORT', 'Uploaded payment file contains no rows.');
        }

        $fileHash = hash('sha256', json_encode($rows, JSON_UNESCAPED_UNICODE) ?: '');
        $dup = $pdo->prepare(
            "SELECT id FROM payment_upload_batches
             WHERE organization_id = :org_id AND client_id = :cid AND file_hash = :fhash
               AND status IN ('COMPLETED','COMPLETED_WITH_ERRORS')
             LIMIT 1"
        );
        $dup->execute([':org_id' => $ctx['organization_id'], ':cid' => $clientId, ':fhash' => $fileHash]);
        if ($dup->fetch() && (!$allowDuplicate || $overrideReason === '')) {
            Http::error(409, 'DUPLICATE_FILE_DETECTED', 'This exact payment file was already uploaded for this client. Provide an override reason to proceed.');
        }

        $headers = array_keys((array)$rows[0]);
        $pdo->prepare(
            "INSERT INTO payment_upload_batches
             (organization_id, client_id, original_filename, file_hash, duplicate_override_reason, status, total_rows, uploaded_by)
             VALUES (:org_id, :cid, :fname, :fhash, :dreason, 'UPLOADED', :trows, :uid)"
        )->execute([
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
            "INSERT INTO payment_import_rows (batch_id, row_number, raw_json, action_type) VALUES (:bid, :rnum, :rjson, 'IMPORT')"
        );
        foreach ($rows as $idx => $r) {
            $insRow->execute([
                ':bid' => $batchId,
                ':rnum' => $idx + 1,
                ':rjson' => json_encode($r, JSON_UNESCAPED_UNICODE),
            ]);
        }

        AuditService::record($pdo, [
            'organization_id' => $ctx['organization_id'],
            'client_id' => $clientId,
            'user_id' => $ctx['user_id'],
            'role_code' => $ctx['role'],
            'action' => 'PAYMENT_IMPORT_UPLOADED',
            'entity_type' => 'payment_upload_batch',
            'entity_id' => (string)$batchId,
            'after' => ['file_name' => $filename, 'total_rows' => count($rows)],
        ]);

        Http::success(['batch_id' => $batchId, 'detected_headers' => $headers, 'total_rows' => count($rows)], null, 201);
    }

    public static function validateImport(PDO $pdo, int $batchId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $mapping = (array)($body['mapping'] ?? []);

        $bStmt = $pdo->prepare('SELECT * FROM payment_upload_batches WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $bStmt->execute([':id' => $batchId, ':org_id' => $ctx['organization_id']]);
        $batch = $bStmt->fetch();
        if (!$batch) {
            Http::error(404, 'IMPORT_NOT_FOUND', 'Payment upload batch not found.');
        }

        $pdo->prepare('DELETE FROM payment_import_errors WHERE batch_id = :bid')->execute([':bid' => $batchId]);
        $rStmt = $pdo->prepare('SELECT * FROM payment_import_rows WHERE batch_id = :bid ORDER BY row_number ASC');
        $rStmt->execute([':bid' => $batchId]);
        $rows = $rStmt->fetchAll();

        $lookupCase = $pdo->prepare(
            'SELECT id FROM cases WHERE organization_id = :org_id AND client_id = :cid AND agreement_id = :aid LIMIT 1'
        );
        $lookupDupTx = $pdo->prepare(
            'SELECT id FROM payment_transactions WHERE organization_id = :org_id AND payment_idempotency_key = :ikey LIMIT 1'
        );
        $lookupRb = $pdo->prepare(
            'SELECT rollback_case_id, rollback_executive_id FROM rollback_assignments
             WHERE case_id = :cid AND assigned_at <= :pts AND (released_at IS NULL OR :pts2 < released_at)'
        );
        $lookupOh = $pdo->prepare(
            'SELECT id, owner_id FROM case_ownership_history
             WHERE case_id = :cid AND assigned_at <= :pts AND (released_at IS NULL OR :pts2 < released_at)'
        );
        $insErr = $pdo->prepare(
            'INSERT INTO payment_import_errors (batch_id, row_number, agreement_id, source_reference, field_name, error_code, error_message, raw_row_json)
             VALUES (:bid, :rnum, :aid, :sref, :fld, :ecode, :emsg, :raw)'
        );
        $updRow = $pdo->prepare(
            'UPDATE payment_import_rows
             SET agreement_id = :aid, case_id = :cid, source_reference = :sref, payment_type = :ptype,
                 amount = :amt, raw_decision = :rdec, payment_ts = :pts, attribution_status = :ast,
                 attributed_owner_id = :aoid, ownership_history_id = :ohid,
                 is_rollback_payment = :isrb, rollback_case_id = :rbcid,
                 payment_idempotency_key = :ikey, action_type = :act
             WHERE id = :id'
        );

        $seenKeys = [];
        $validRows = 0;
        $errRows = 0;
        $dupRows = 0;
        $attrRows = 0;
        $excRows = 0;
        $totalAmount = 0.0;

        foreach ($rows as $row) {
            $raw = json_decode((string)$row['raw_json'], true) ?: [];
            $get = static fn(string $f): string => trim((string)($raw[$mapping[$f] ?? $f] ?? ''));

            $aid = $get('agreement_id');
            $sref = $get('source_reference');
            $amtRaw = str_replace([',', '₹', ' '], '', $get('amount'));
            $ptype = strtoupper($get('payment_type'));
            $pdate = $get('payment_date');
            $ptime = $get('payment_time');
            $rawDec = strtoupper($get('decision'));

            if ($aid === '' || $sref === '') {
                $errRows++;
                $insErr->execute([':bid' => $batchId, ':rnum' => $row['row_number'], ':aid' => $aid ?: null, ':sref' => $sref ?: null, ':fld' => $aid === '' ? 'agreement_id' : 'source_reference', ':ecode' => 'MISSING_REQUIRED_FIELD', ':emsg' => 'Agreement ID and Source Reference are mandatory.', ':raw' => $row['raw_json']]);
                $updRow->execute([':aid' => $aid ?: null, ':cid' => null, ':sref' => $sref ?: null, ':ptype' => null, ':amt' => null, ':rdec' => $rawDec ?: null, ':pts' => null, ':ast' => null, ':aoid' => null, ':ohid' => null, ':isrb' => 0, ':rbcid' => null, ':ikey' => null, ':act' => 'ERROR', ':id' => $row['id']]);
                continue;
            }

            if ($rawDec !== '' && !in_array($rawDec, ['PAID', 'UNPAID'], true)) {
                $errRows++;
                $insErr->execute([':bid' => $batchId, ':rnum' => $row['row_number'], ':aid' => $aid, ':sref' => $sref, ':fld' => 'decision', ':ecode' => 'INVALID_DECISION', ':emsg' => "Decision column must be PAID, UNPAID, or blank (got '{$rawDec}').", ':raw' => $row['raw_json']]);
                $updRow->execute([':aid' => $aid, ':cid' => null, ':sref' => $sref, ':ptype' => null, ':amt' => null, ':rdec' => $rawDec, ':pts' => null, ':ast' => null, ':aoid' => null, ':ohid' => null, ':isrb' => 0, ':rbcid' => null, ':ikey' => null, ':act' => 'ERROR', ':id' => $row['id']]);
                continue;
            }

            if (!in_array($ptype, ['DAC', 'ECS', 'SPECIAL'], true)) {
                $errRows++;
                $insErr->execute([':bid' => $batchId, ':rnum' => $row['row_number'], ':aid' => $aid, ':sref' => $sref, ':fld' => 'payment_type', ':ecode' => 'INVALID_PAYMENT_TYPE', ':emsg' => "Payment type must be DAC, ECS, or SPECIAL (got '{$ptype}').", ':raw' => $row['raw_json']]);
                $updRow->execute([':aid' => $aid, ':cid' => null, ':sref' => $sref, ':ptype' => null, ':amt' => null, ':rdec' => $rawDec ?: null, ':pts' => null, ':ast' => null, ':aoid' => null, ':ohid' => null, ':isrb' => 0, ':rbcid' => null, ':ikey' => null, ':act' => 'ERROR', ':id' => $row['id']]);
                continue;
            }

            if (preg_match('/^\d+(\.\d{1,2})?$/', $amtRaw) !== 1 || (float)$amtRaw <= 0.0) {
                $errRows++;
                $insErr->execute([':bid' => $batchId, ':rnum' => $row['row_number'], ':aid' => $aid, ':sref' => $sref, ':fld' => 'amount', ':ecode' => 'INVALID_AMOUNT', ':emsg' => 'Amount must be a positive decimal with up to 2 decimal places.', ':raw' => $row['raw_json']]);
                $updRow->execute([':aid' => $aid, ':cid' => null, ':sref' => $sref, ':ptype' => $ptype, ':amt' => null, ':rdec' => $rawDec ?: null, ':pts' => null, ':ast' => null, ':aoid' => null, ':ohid' => null, ':isrb' => 0, ':rbcid' => null, ':ikey' => null, ':act' => 'ERROR', ':id' => $row['id']]);
                continue;
            }
            $amtNorm = number_format((float)$amtRaw, 2, '.', '');

            $lookupCase->execute([':org_id' => $ctx['organization_id'], ':cid' => $batch['client_id'], ':aid' => $aid]);
            $caseId = $lookupCase->fetchColumn();
            if (!$caseId) {
                $errRows++;
                $insErr->execute([':bid' => $batchId, ':rnum' => $row['row_number'], ':aid' => $aid, ':sref' => $sref, ':fld' => 'agreement_id', ':ecode' => 'CASE_NOT_FOUND', ':emsg' => "Agreement ID {$aid} does not exist under this client.", ':raw' => $row['raw_json']]);
                $updRow->execute([':aid' => $aid, ':cid' => null, ':sref' => $sref, ':ptype' => $ptype, ':amt' => $amtNorm, ':rdec' => $rawDec ?: null, ':pts' => null, ':ast' => null, ':aoid' => null, ':ohid' => null, ':isrb' => 0, ':rbcid' => null, ':ikey' => null, ':act' => 'ERROR', ':id' => $row['id']]);
                continue;
            }
            $caseId = (int)$caseId;

            $parsedTs = self::parseIstTimestampToUtc($pdate, $ptime);
            $utcTs = $parsedTs['utc'];
            $idemSeed = implode('|', [(string)$batch['client_id'], $aid, $utcTs ?? $parsedTs['raw'], $amtNorm, $ptype, $sref]);
            $idemKey = hash('sha256', $idemSeed);

            if (isset($seenKeys[$idemKey])) {
                $dupRows++;
                $insErr->execute([':bid' => $batchId, ':rnum' => $row['row_number'], ':aid' => $aid, ':sref' => $sref, ':fld' => 'source_reference', ':ecode' => 'DUPLICATE_IN_FILE', ':emsg' => "Duplicate payment transaction inside file ({$sref}).", ':raw' => $row['raw_json']]);
                $updRow->execute([':aid' => $aid, ':cid' => $caseId, ':sref' => $sref, ':ptype' => $ptype, ':amt' => $amtNorm, ':rdec' => $rawDec ?: null, ':pts' => $utcTs, ':ast' => null, ':aoid' => null, ':ohid' => null, ':isrb' => 0, ':rbcid' => null, ':ikey' => $idemKey, ':act' => 'DUPLICATE', ':id' => $row['id']]);
                continue;
            }
            $seenKeys[$idemKey] = true;

            $lookupDupTx->execute([':org_id' => $ctx['organization_id'], ':ikey' => $idemKey]);
            if ($lookupDupTx->fetch()) {
                $dupRows++;
                $insErr->execute([':bid' => $batchId, ':rnum' => $row['row_number'], ':aid' => $aid, ':sref' => $sref, ':fld' => 'source_reference', ':ecode' => 'DUPLICATE_EXISTING_TRANSACTION', ':emsg' => "Transaction {$sref} already exists in the ledger.", ':raw' => $row['raw_json']]);
                $updRow->execute([':aid' => $aid, ':cid' => $caseId, ':sref' => $sref, ':ptype' => $ptype, ':amt' => $amtNorm, ':rdec' => $rawDec ?: null, ':pts' => $utcTs, ':ast' => null, ':aoid' => null, ':ohid' => null, ':isrb' => 0, ':rbcid' => null, ':ikey' => $idemKey, ':act' => 'DUPLICATE', ':id' => $row['id']]);
                continue;
            }

            // R1-R4 Attribution Query: check rollback intervals first, then ownership intervals, then R2 Paid-No-Owner
            $attrStatus = 'EXCEPTION_NO_TIMESTAMP';
            $attrOwnerId = null;
            $ohId = null;
            $isRollback = 0;
            $rbCaseId = null;
            if ($parsedTs['ok'] && $utcTs !== null) {
                $lookupRb->execute([':cid' => $caseId, ':pts' => $utcTs, ':pts2' => $utcTs]);
                $rbMatches = $lookupRb->fetchAll();
                if (count($rbMatches) === 1) {
                    $attrStatus = 'ATTRIBUTED_ROLLBACK';
                    $attrOwnerId = (int)$rbMatches[0]['rollback_executive_id'];
                    $isRollback = 1;
                    $rbCaseId = (int)$rbMatches[0]['rollback_case_id'];
                    $attrRows++;
                } elseif (count($rbMatches) > 1) {
                    $attrStatus = 'EXCEPTION_AMBIGUOUS';
                    $isRollback = 1;
                    $rbCaseId = (int)$rbMatches[0]['rollback_case_id'];
                    $excRows++;
                } else {
                    $lookupOh->execute([':cid' => $caseId, ':pts' => $utcTs, ':pts2' => $utcTs]);
                    $matches = $lookupOh->fetchAll();
                    if (count($matches) === 1) {
                        $attrStatus = 'ATTRIBUTED';
                        $attrOwnerId = (int)$matches[0]['owner_id'];
                        $ohId = (int)$matches[0]['id'];
                        $attrRows++;
                    } elseif (count($matches) > 1) {
                        $attrStatus = 'EXCEPTION_AMBIGUOUS';
                        $excRows++;
                    } elseif ($rawDec === 'PAID') {
                        $attrStatus = 'ALREADY_PAID_NO_OWNER';
                        $attrRows++;
                    } else {
                        $attrStatus = 'EXCEPTION_NO_OWNER';
                        $excRows++;
                    }
                }
            } else {
                $excRows++;
            }

            $validRows++;
            $totalAmount += (float)$amtNorm;
            $updRow->execute([
                ':aid' => $aid,
                ':cid' => $caseId,
                ':sref' => $sref,
                ':ptype' => $ptype,
                ':amt' => $amtNorm,
                ':rdec' => $rawDec ?: null,
                ':pts' => $utcTs,
                ':ast' => $attrStatus,
                ':aoid' => $attrOwnerId,
                ':ohid' => $ohId,
                ':isrb' => $isRollback,
                ':rbcid' => $rbCaseId,
                ':ikey' => $idemKey,
                ':act' => 'IMPORT',
                ':id' => $row['id'],
            ]);
        }

        $pdo->prepare(
            "UPDATE payment_upload_batches
             SET status = 'PREVIEWED', column_mapping_json = :map, valid_rows = :vr, error_rows = :er,
                 duplicate_rows = :dr, attributed_rows = :ar, exception_rows = :xr, total_amount = :tamt
             WHERE id = :id"
        )->execute([
            ':map' => json_encode($mapping, JSON_UNESCAPED_UNICODE),
            ':vr' => $validRows,
            ':er' => $errRows,
            ':dr' => $dupRows,
            ':ar' => $attrRows,
            ':xr' => $excRows,
            ':tamt' => number_format($totalAmount, 2, '.', ''),
            ':id' => $batchId,
        ]);

        self::showImport($pdo, $batchId);
    }

    public static function showImport(PDO $pdo, int $batchId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $bStmt = $pdo->prepare(
            'SELECT pub.*, cl.name AS client_name FROM payment_upload_batches pub
             INNER JOIN clients cl ON cl.id = pub.client_id
             WHERE pub.id = :id AND pub.organization_id = :org_id LIMIT 1'
        );
        $bStmt->execute([':id' => $batchId, ':org_id' => $ctx['organization_id']]);
        $batch = $bStmt->fetch();
        if (!$batch) {
            Http::error(404, 'IMPORT_NOT_FOUND', 'Payment upload batch not found.');
        }

        $eStmt = $pdo->prepare('SELECT * FROM payment_import_errors WHERE batch_id = :bid ORDER BY row_number ASC LIMIT 100');
        $eStmt->execute([':bid' => $batchId]);

        $sStmt = $pdo->prepare(
            "SELECT pir.*, u.full_name AS attributed_owner_name
             FROM payment_import_rows pir
             LEFT JOIN users u ON u.id = pir.attributed_owner_id
             WHERE pir.batch_id = :bid AND pir.action_type = 'IMPORT'
             ORDER BY pir.row_number ASC LIMIT 50"
        );
        $sStmt->execute([':bid' => $batchId]);

        Http::success(['batch' => $batch, 'errors' => $eStmt->fetchAll(), 'sample_rows' => $sStmt->fetchAll()]);
    }

    public static function commitImport(PDO $pdo, int $batchId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $idemKey = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], "POST /api/v1/payments/import/{$batchId}/commit", $body);
        $skipInvalid = !empty($body['skip_invalid_rows']);

        $pdo->beginTransaction();
        try {
            $bStmt = $pdo->prepare('SELECT * FROM payment_upload_batches WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $bStmt->execute([':id' => $batchId, ':org_id' => $ctx['organization_id']]);
            $batch = $bStmt->fetch();
            if (!$batch || $batch['status'] !== 'PREVIEWED') {
                $pdo->rollBack();
                Http::error(409, 'INVALID_BATCH_STATE', 'Payment import batch must be previewed before committing.');
            }
            if (((int)$batch['error_rows'] > 0 || (int)$batch['duplicate_rows'] > 0) && !$skipInvalid) {
                $pdo->rollBack();
                Http::error(422, 'IMPORT_HAS_ERRORS', 'Payment batch contains errors or duplicates. Explicitly choose to skip invalid rows to continue.');
            }

            $mapping = json_decode((string)$batch['column_mapping_json'], true) ?: [];
            $rows = $pdo->prepare("SELECT * FROM payment_import_rows WHERE batch_id = :bid AND action_type = 'IMPORT' ORDER BY row_number ASC");
            $rows->execute([':bid' => $batchId]);

            $insTx = $pdo->prepare(
                "INSERT INTO payment_transactions
                 (organization_id, client_id, case_id, agreement_id, upload_batch_id, transaction_code, source_reference,
                  payment_idempotency_key, amount, payment_type, raw_payment_date, raw_payment_time, raw_timestamp_string,
                  payment_ts, decision_status, decision_by, decision_at, decision_reason,
                  attribution_status, attributed_owner_id, ownership_history_id, is_rollback_payment, rollback_case_id)
                 VALUES (:org_id, :cid, :case_id, :aid, :bid, :tcode, :sref, :ikey, :amt, :ptype, :rdate, :rtime, :rstr,
                         :pts, :dstat, :dby, :dat, :dreason, :ast, :aoid, :ohid, :isrb, :rbcid)"
            );
            $insAttr = $pdo->prepare(
                'INSERT INTO payment_attributions
                 (organization_id, payment_transaction_id, case_id, previous_owner_id, attributed_owner_id, ownership_history_id, attribution_status, resolution_reason, is_active, attributed_by)
                 VALUES (:org_id, :txid, :cid, NULL, :aoid, :ohid, :ast, :rreason, 1, :uid)'
            );
            $insDec = $pdo->prepare(
                "INSERT INTO payment_decisions (organization_id, payment_transaction_id, previous_decision, new_decision, reason, decided_by)
                 VALUES (:org_id, :txid, NULL, :newd, :reason, :uid)"
            );

            $inserted = 0;
            foreach ($rows->fetchAll() as $r) {
                $raw = json_decode((string)$r['raw_json'], true) ?: [];
                $get = static fn(string $f): string => trim((string)($raw[$mapping[$f] ?? $f] ?? ''));
                $rdate = $get('payment_date');
                $rtime = $get('payment_time');
                $rstr = trim($rdate . ($rtime !== '' ? ' ' . $rtime . ' IST' : ''));
                $txCode = 'PAY-' . $batchId . '-' . str_pad((string)$r['row_number'], 4, '0', STR_PAD_LEFT) . '-' . substr(bin2hex(random_bytes(2)), 0, 4);

                $rawDec = strtoupper((string)($r['raw_decision'] ?? ''));
                $hasFileDecision = in_array($rawDec, ['PAID', 'UNPAID'], true);
                $initialDecision = $hasFileDecision ? $rawDec : 'PENDING_REVIEW';
                $decReason = $hasFileDecision ? 'Decision supplied in payment upload Decision column (C2).' : null;

                $insTx->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':cid' => $batch['client_id'],
                    ':case_id' => $r['case_id'],
                    ':aid' => $r['agreement_id'],
                    ':bid' => $batchId,
                    ':tcode' => $txCode,
                    ':sref' => $r['source_reference'],
                    ':ikey' => $r['payment_idempotency_key'],
                    ':amt' => $r['amount'],
                    ':ptype' => $r['payment_type'],
                    ':rdate' => $rdate,
                    ':rtime' => $rtime !== '' ? $rtime : null,
                    ':rstr' => $rstr !== '' ? $rstr : 'MISSING_TIMESTAMP',
                    ':pts' => $r['payment_ts'],
                    ':dstat' => $initialDecision,
                    ':dby' => $hasFileDecision ? $ctx['user_id'] : null,
                    ':dat' => $hasFileDecision ? gmdate('Y-m-d H:i:s.000000') : null,
                    ':dreason' => $decReason,
                    ':ast' => $r['attribution_status'],
                    ':aoid' => $r['attributed_owner_id'],
                    ':ohid' => $r['ownership_history_id'],
                    ':isrb' => (int)($r['is_rollback_payment'] ?? 0),
                    ':rbcid' => $r['rollback_case_id'],
                ]);
                $txId = (int)$pdo->lastInsertId();
                $attrReason = null;
                if ($r['attribution_status'] === 'ALREADY_PAID_NO_OWNER') {
                    $attrReason = 'Automatic R2 Already Paid - No Owner (no executive credit)';
                } elseif (!empty($r['is_rollback_payment'])) {
                    $attrReason = 'Attributed to rollback executive interval (R3)';
                }
                $insAttr->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':txid' => $txId,
                    ':cid' => $r['case_id'],
                    ':aoid' => $r['attributed_owner_id'],
                    ':ohid' => $r['ownership_history_id'],
                    ':ast' => $r['attribution_status'],
                    ':rreason' => $attrReason,
                    ':uid' => $ctx['user_id'],
                ]);

                if ($hasFileDecision) {
                    $insDec->execute([
                        ':org_id' => $ctx['organization_id'],
                        ':txid' => $txId,
                        ':newd' => $initialDecision,
                        ':reason' => $decReason,
                        ':uid' => $ctx['user_id'],
                    ]);
                    if ($initialDecision === 'PAID' && $r['attribution_status'] === 'ALREADY_PAID_NO_OWNER') {
                        self::handleAlreadyPaidNoOwnerTransition(
                            $pdo,
                            (int)$ctx['organization_id'],
                            (int)$r['case_id'],
                            (string)$r['amount'],
                            (string)$r['source_reference'],
                            $rstr !== '' ? $rstr : 'MISSING_TIMESTAMP',
                            (int)$ctx['user_id']
                        );
                    } else {
                        self::recomputeCaseSettlementFlag($pdo, (int)$r['case_id']);
                    }
                }
                $inserted++;
            }

            $finalStatus = ((int)$batch['error_rows'] > 0 || (int)$batch['duplicate_rows'] > 0) ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
            $pdo->prepare(
                'UPDATE payment_upload_batches SET status = :st, confirmed_by = :uid, confirmed_at = UTC_TIMESTAMP(6), completed_at = UTC_TIMESTAMP(6) WHERE id = :id'
            )->execute([':st' => $finalStatus, ':uid' => $ctx['user_id'], ':id' => $batchId]);

            $payload = ['batch_id' => $batchId, 'status' => $finalStatus, 'inserted_transactions' => $inserted];
            AuditService::record($pdo, [
                'organization_id' => $ctx['organization_id'],
                'client_id' => (int)$batch['client_id'],
                'user_id' => $ctx['user_id'],
                'role_code' => $ctx['role'],
                'action' => 'PAYMENT_IMPORT_COMMITTED',
                'entity_type' => 'payment_upload_batch',
                'entity_id' => (string)$batchId,
                'after' => $payload,
            ]);
            Http::storeIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], "POST /api/v1/payments/import/{$batchId}/commit", $idemKey, $body, 200, ['ok' => true, 'data' => $payload]);
            $pdo->commit();
            Http::success($payload);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function downloadImportErrors(PDO $pdo, int $batchId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $bStmt = $pdo->prepare('SELECT id FROM payment_upload_batches WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $bStmt->execute([':id' => $batchId, ':org_id' => $ctx['organization_id']]);
        if (!$bStmt->fetch()) {
            Http::error(404, 'IMPORT_NOT_FOUND', 'Payment upload batch not found.');
        }

        $eStmt = $pdo->prepare('SELECT row_number, agreement_id, source_reference, field_name, error_code, error_message, raw_row_json FROM payment_import_errors WHERE batch_id = :bid ORDER BY row_number ASC');
        $eStmt->execute([':bid' => $batchId]);

        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="payment_import_errors_batch_' . $batchId . '.csv"');
        $out = fopen('php://output', 'wb');
        fputcsv($out, ['Row Number', 'Agreement ID', 'Source Reference', 'Field', 'Error Code', 'Error Message', 'Raw Row']);
        foreach ($eStmt->fetchAll() as $e) {
            fputcsv($out, [$e['row_number'], $e['agreement_id'], $e['source_reference'], $e['field_name'], $e['error_code'], $e['error_message'], $e['raw_row_json']]);
        }
        fclose($out);
        exit;
    }

    public static function show(PDO $pdo, int $txId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $stmt = $pdo->prepare(
            'SELECT pt.*, c.customer_name, c.mobile_number, c.city, c.bucket, c.principal_outstanding, c.emi_amount,
                    c.approximate_foreclosure_amount, c.case_status, c.settlement_status, c.is_locked,
                    cl.name AS client_name, cl.code AS client_code,
                    u_own.full_name AS attributed_owner_name, u_own.employee_code AS attributed_owner_code,
                    u_dec.full_name AS decision_by_name
             FROM payment_transactions pt
             INNER JOIN cases c ON c.id = pt.case_id
             INNER JOIN clients cl ON cl.id = pt.client_id
             LEFT JOIN users u_own ON u_own.id = pt.attributed_owner_id
             LEFT JOIN users u_dec ON u_dec.id = pt.decision_by
             WHERE pt.id = :id AND pt.organization_id = :org_id LIMIT 1'
        );
        $stmt->execute([':id' => $txId, ':org_id' => $ctx['organization_id']]);
        $tx = $stmt->fetch();
        if (!$tx) {
            Http::error(404, 'PAYMENT_NOT_FOUND', 'Payment transaction not found.');
        }
        if ($ctx['role'] !== 'MANAGEMENT' && (int)$tx['attributed_owner_id'] !== (int)$ctx['user_id']) {
            Http::error(403, 'FORBIDDEN_ROLE', 'Employees may only view payments attributed to them.');
        }

        $ohStmt = $pdo->prepare(
            'SELECT oh.*, u.full_name AS owner_name, u.employee_code AS owner_code
             FROM case_ownership_history oh
             INNER JOIN users u ON u.id = oh.owner_id
             WHERE oh.case_id = :cid ORDER BY oh.assigned_at DESC'
        );
        $ohStmt->execute([':cid' => $tx['case_id']]);

        $decStmt = $pdo->prepare(
            'SELECT pd.*, u.full_name AS decided_by_name FROM payment_decisions pd
             INNER JOIN users u ON u.id = pd.decided_by
             WHERE pd.payment_transaction_id = :txid ORDER BY pd.decided_at DESC'
        );
        $decStmt->execute([':txid' => $txId]);

        $attrStmt = $pdo->prepare(
            'SELECT pa.*, u.full_name AS attributed_owner_name, a.full_name AS attributed_by_name
             FROM payment_attributions pa
             LEFT JOIN users u ON u.id = pa.attributed_owner_id
             LEFT JOIN users a ON a.id = pa.attributed_by
             WHERE pa.payment_transaction_id = :txid ORDER BY pa.attributed_at DESC'
        );
        $attrStmt->execute([':txid' => $txId]);

        $revStmt = $pdo->prepare(
            'SELECT pr.*, u.full_name AS reversed_by_name FROM payment_reversals pr
             INNER JOIN users u ON u.id = pr.reversed_by
             WHERE pr.payment_transaction_id = :txid LIMIT 1'
        );
        $revStmt->execute([':txid' => $txId]);

        Http::success([
            'transaction' => $tx,
            'ownership_history' => $ohStmt->fetchAll(),
            'decisions' => $decStmt->fetchAll(),
            'attributions' => $attrStmt->fetchAll(),
            'reversal' => $revStmt->fetch() ?: null,
        ]);
    }

    private static function decideSingleInTx(PDO $pdo, array $ctx, int $txId, string $decision, string $reason): array
    {
        $stmt = $pdo->prepare('SELECT * FROM payment_transactions WHERE id = :id AND organization_id = :org_id FOR UPDATE');
        $stmt->execute([':id' => $txId, ':org_id' => $ctx['organization_id']]);
        $tx = $stmt->fetch();
        if (!$tx) {
            Http::error(404, 'PAYMENT_NOT_FOUND', "Payment transaction #{$txId} not found.");
        }
        if ($tx['decision_status'] === 'REVERSED') {
            Http::error(409, 'INVALID_STATE_TRANSITION', "Transaction {$tx['transaction_code']} has already been REVERSED and cannot be decided.");
        }
        if ($tx['decision_status'] !== 'PENDING_REVIEW' && $reason === '') {
            Http::error(422, 'VALIDATION_ERROR', "Revising an existing decision for {$tx['transaction_code']} requires an explicit reason.");
        }

        $prev = $tx['decision_status'];
        $finalAttrStatus = $tx['attribution_status'];
        if ($decision === 'PAID' && $tx['attribution_status'] === 'EXCEPTION_NO_OWNER') {
            $finalAttrStatus = 'ALREADY_PAID_NO_OWNER';
            $pdo->prepare('UPDATE payment_attributions SET is_active = 0 WHERE payment_transaction_id = :txid')
                ->execute([':txid' => $txId]);
            $pdo->prepare(
                "INSERT INTO payment_attributions
                 (organization_id, payment_transaction_id, case_id, previous_owner_id, attributed_owner_id, ownership_history_id, attribution_status, resolution_reason, is_active, attributed_by)
                 VALUES (:org_id, :txid, :cid, NULL, NULL, NULL, 'ALREADY_PAID_NO_OWNER', 'Automatic R2 Already Paid - No Owner (no executive credit)', 1, :uid)"
            )->execute([
                ':org_id' => $ctx['organization_id'],
                ':txid' => $txId,
                ':cid' => $tx['case_id'],
                ':uid' => $ctx['user_id'],
            ]);
        }

        $pdo->prepare(
            'UPDATE payment_transactions
             SET decision_status = :ds, attribution_status = :ast, decision_by = :uid, decision_at = UTC_TIMESTAMP(6), decision_reason = :reason
             WHERE id = :id'
        )->execute([
            ':ds' => $decision,
            ':ast' => $finalAttrStatus,
            ':uid' => $ctx['user_id'],
            ':reason' => $reason !== '' ? $reason : "Confirmed {$decision} by management.",
            ':id' => $txId,
        ]);

        $pdo->prepare(
            'INSERT INTO payment_decisions (organization_id, payment_transaction_id, previous_decision, new_decision, reason, decided_by)
             VALUES (:org_id, :txid, :prev, :newd, :reason, :uid)'
        )->execute([
            ':org_id' => $ctx['organization_id'],
            ':txid' => $txId,
            ':prev' => $prev,
            ':newd' => $decision,
            ':reason' => $reason !== '' ? $reason : "Confirmed {$decision} by management.",
            ':uid' => $ctx['user_id'],
        ]);

        if ($finalAttrStatus === 'ALREADY_PAID_NO_OWNER' && $decision === 'PAID') {
            self::handleAlreadyPaidNoOwnerTransition(
                $pdo,
                (int)$ctx['organization_id'],
                (int)$tx['case_id'],
                (string)$tx['amount'],
                (string)$tx['source_reference'],
                (string)$tx['raw_timestamp_string'],
                (int)$ctx['user_id']
            );
        } else {
            self::recomputeCaseSettlementFlag($pdo, (int)$tx['case_id']);
        }

        AuditService::record($pdo, [
            'organization_id' => $ctx['organization_id'],
            'client_id' => (int)$tx['client_id'],
            'user_id' => $ctx['user_id'],
            'role_code' => $ctx['role'],
            'action' => 'PAYMENT_DECISION_RECORDED',
            'entity_type' => 'payment_transaction',
            'entity_id' => (string)$txId,
            'before' => ['decision_status' => $prev, 'attribution_status' => $tx['attribution_status']],
            'after' => ['decision_status' => $decision, 'attribution_status' => $finalAttrStatus, 'payment_type' => $tx['payment_type'], 'amount' => $tx['amount'], 'reason' => $reason],
        ]);

        return ['id' => $txId, 'transaction_code' => $tx['transaction_code'], 'decision_status' => $decision, 'attribution_status' => $finalAttrStatus, 'payment_type' => $tx['payment_type'], 'amount' => $tx['amount']];
    }

    public static function decide(PDO $pdo, int $txId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $idemKey = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], "POST /api/v1/payments/{$txId}/decide", $body);

        $decision = strtoupper(trim((string)($body['decision'] ?? '')));
        $reason = trim((string)($body['reason'] ?? ''));
        if (!in_array($decision, ['PAID', 'UNPAID'], true)) {
            Http::error(422, 'VALIDATION_ERROR', 'Decision must be PAID or UNPAID.');
        }

        $pdo->beginTransaction();
        try {
            $res = self::decideSingleInTx($pdo, $ctx, $txId, $decision, $reason);
            Http::storeIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], "POST /api/v1/payments/{$txId}/decide", $idemKey, $body, 200, ['ok' => true, 'data' => $res]);
            $pdo->commit();
            Http::success($res);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function bulkDecide(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $idemKey = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/payments/bulk-decide', $body);

        $ids = array_values(array_unique(array_filter(array_map('intval', (array)($body['transaction_ids'] ?? [])), static fn($v) => $v > 0)));
        sort($ids);
        $decision = strtoupper(trim((string)($body['decision'] ?? '')));
        $reason = trim((string)($body['reason'] ?? ''));

        if ($ids === [] || !in_array($decision, ['PAID', 'UNPAID'], true)) {
            Http::error(422, 'VALIDATION_ERROR', 'Select at least one transaction and a valid PAID/UNPAID decision.');
        }

        $pdo->beginTransaction();
        try {
            $items = [];
            foreach ($ids as $id) {
                $items[] = self::decideSingleInTx($pdo, $ctx, $id, $decision, $reason);
            }
            $payload = ['decided_count' => count($items), 'decision' => $decision, 'items' => $items];
            Http::storeIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/payments/bulk-decide', $idemKey, $body, 200, ['ok' => true, 'data' => $payload]);
            $pdo->commit();
            Http::success($payload);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function resolveAttribution(PDO $pdo, int $txId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $ownerId = (int)($body['attributed_owner_id'] ?? 0);
        $ohId = isset($body['ownership_history_id']) && (int)$body['ownership_history_id'] > 0 ? (int)$body['ownership_history_id'] : null;
        $reason = trim((string)($body['reason'] ?? ''));

        if ($ownerId <= 0 || $reason === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Executive owner and resolution reason are mandatory.');
        }

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM payment_transactions WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $stmt->execute([':id' => $txId, ':org_id' => $ctx['organization_id']]);
            $tx = $stmt->fetch();
            if (!$tx) {
                $pdo->rollBack();
                Http::error(404, 'PAYMENT_NOT_FOUND', 'Payment transaction not found.');
            }
            if (!in_array($tx['attribution_status'], ['EXCEPTION_NO_OWNER', 'EXCEPTION_AMBIGUOUS', 'EXCEPTION_NO_TIMESTAMP'], true)) {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', 'Only unattributed/exception transactions can be resolved through this flow.');
            }

            $uStmt = $pdo->prepare('SELECT id FROM users WHERE id = :uid AND organization_id = :org_id LIMIT 1');
            $uStmt->execute([':uid' => $ownerId, ':org_id' => $ctx['organization_id']]);
            if (!$uStmt->fetch()) {
                $pdo->rollBack();
                Http::error(404, 'USER_NOT_FOUND', 'Target executive not found in this organization.');
            }

            $pdo->prepare('UPDATE payment_attributions SET is_active = 0 WHERE payment_transaction_id = :txid')->execute([':txid' => $txId]);
            $pdo->prepare(
                "INSERT INTO payment_attributions
                 (organization_id, payment_transaction_id, case_id, previous_owner_id, attributed_owner_id, ownership_history_id, attribution_status, resolution_reason, is_active, attributed_by)
                 VALUES (:org_id, :txid, :cid, :prev, :aoid, :ohid, 'MANUAL_RESOLVED', :reason, 1, :uid)"
            )->execute([
                ':org_id' => $ctx['organization_id'],
                ':txid' => $txId,
                ':cid' => $tx['case_id'],
                ':prev' => $tx['attributed_owner_id'],
                ':aoid' => $ownerId,
                ':ohid' => $ohId,
                ':reason' => $reason,
                ':uid' => $ctx['user_id'],
            ]);

            $pdo->prepare(
                "UPDATE payment_transactions
                 SET attribution_status = 'MANUAL_RESOLVED', attributed_owner_id = :aoid, ownership_history_id = :ohid
                 WHERE id = :txid"
            )->execute([':aoid' => $ownerId, ':ohid' => $ohId, ':txid' => $txId]);

            AuditService::record($pdo, [
                'organization_id' => $ctx['organization_id'],
                'client_id' => (int)$tx['client_id'],
                'user_id' => $ctx['user_id'],
                'role_code' => $ctx['role'],
                'action' => 'PAYMENT_ATTRIBUTION_RESOLVED',
                'entity_type' => 'payment_transaction',
                'entity_id' => (string)$txId,
                'before' => ['attribution_status' => $tx['attribution_status'], 'attributed_owner_id' => $tx['attributed_owner_id']],
                'after' => ['attribution_status' => 'MANUAL_RESOLVED', 'attributed_owner_id' => $ownerId, 'reason' => $reason],
            ]);

            $pdo->commit();
            Http::success(['id' => $txId, 'attribution_status' => 'MANUAL_RESOLVED', 'attributed_owner_id' => $ownerId]);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function reverse(PDO $pdo, int $txId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $idemKey = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], "POST /api/v1/payments/{$txId}/reverse", $body);

        $revRef = trim((string)($body['reversal_reference'] ?? ''));
        $reason = trim((string)($body['reason'] ?? ''));
        if ($revRef === '' || $reason === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Reversal reference and reason are mandatory.');
        }

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM payment_transactions WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $stmt->execute([':id' => $txId, ':org_id' => $ctx['organization_id']]);
            $tx = $stmt->fetch();
            if (!$tx) {
                $pdo->rollBack();
                Http::error(404, 'PAYMENT_NOT_FOUND', 'Payment transaction not found.');
            }
            if ($tx['decision_status'] !== 'PAID') {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', 'Only confirmed PAID transactions can be reversed.');
            }

            $pdo->prepare(
                'INSERT INTO payment_reversals (organization_id, client_id, payment_transaction_id, case_id, reversal_reference, reversal_amount, reason, reversed_by)
                 VALUES (:org_id, :cid, :txid, :case_id, :rref, :ramt, :reason, :uid)'
            )->execute([
                ':org_id' => $ctx['organization_id'],
                ':cid' => $tx['client_id'],
                ':txid' => $txId,
                ':case_id' => $tx['case_id'],
                ':rref' => $revRef,
                ':ramt' => $tx['amount'],
                ':reason' => $reason,
                ':uid' => $ctx['user_id'],
            ]);

            $pdo->prepare("UPDATE payment_transactions SET decision_status = 'REVERSED' WHERE id = :txid")->execute([':txid' => $txId]);
            $pdo->prepare(
                "INSERT INTO payment_decisions (organization_id, payment_transaction_id, previous_decision, new_decision, reason, decided_by)
                 VALUES (:org_id, :txid, 'PAID', 'REVERSED', :reason, :uid)"
            )->execute([':org_id' => $ctx['organization_id'], ':txid' => $txId, ':reason' => "Reversal {$revRef}: {$reason}", ':uid' => $ctx['user_id']]);

            self::recomputeCaseSettlementFlag($pdo, (int)$tx['case_id']);

            AuditService::record($pdo, [
                'organization_id' => $ctx['organization_id'],
                'client_id' => (int)$tx['client_id'],
                'user_id' => $ctx['user_id'],
                'role_code' => $ctx['role'],
                'action' => 'PAYMENT_REVERSED',
                'entity_type' => 'payment_transaction',
                'entity_id' => (string)$txId,
                'before' => ['decision_status' => 'PAID'],
                'after' => ['decision_status' => 'REVERSED', 'reversal_reference' => $revRef, 'reason' => $reason],
            ]);

            $payload = ['id' => $txId, 'decision_status' => 'REVERSED', 'reversal_reference' => $revRef];
            Http::storeIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], "POST /api/v1/payments/{$txId}/reverse", $idemKey, $body, 200, ['ok' => true, 'data' => $payload]);
            $pdo->commit();
            Http::success($payload);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function settlementCandidates(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $stmt = $pdo->prepare(
            "SELECT c.id AS case_id, c.agreement_id, c.customer_name, c.city, c.bucket, c.principal_outstanding,
                    c.approximate_foreclosure_amount, c.case_status, c.settlement_status, c.is_locked,
                    cl.name AS client_name, cl.code AS client_code,
                    u.full_name AS owner_name,
                    COALESCE(SUM(CASE WHEN pt.decision_status = 'PAID' AND pt.payment_type = 'DAC' THEN pt.amount ELSE 0.00 END), 0.00) AS paid_dac,
                    COALESCE(SUM(CASE WHEN pt.decision_status = 'PAID' AND pt.payment_type = 'ECS' THEN pt.amount ELSE 0.00 END), 0.00) AS paid_ecs,
                    COALESCE(SUM(CASE WHEN pt.decision_status = 'PAID' AND pt.payment_type = 'SPECIAL' THEN pt.amount ELSE 0.00 END), 0.00) AS paid_special,
                    COALESCE(SUM(CASE WHEN pt.decision_status = 'PAID' THEN pt.amount ELSE 0.00 END), 0.00) AS total_paid_all_types,
                    COUNT(pt.id) AS tx_count,
                    cs.confirmed_at AS settled_at,
                    u_set.full_name AS settled_by_name
             FROM cases c
             INNER JOIN clients cl ON cl.id = c.client_id
             LEFT JOIN users u ON u.id = c.current_owner_id
             INNER JOIN payment_transactions pt ON pt.case_id = c.id AND pt.decision_status = 'PAID'
             LEFT JOIN case_settlements cs ON cs.case_id = c.id AND cs.is_active = 1
             LEFT JOIN users u_set ON u_set.id = cs.confirmed_by
             WHERE c.organization_id = :org_id
             GROUP BY c.id
             ORDER BY FIELD(c.settlement_status, 'PENDING_CONFIRMATION', 'PARTIAL_PAID', 'CONFIRMED_SETTLED', 'UNSETTLED'), c.updated_at DESC"
        );
        $stmt->execute([':org_id' => $ctx['organization_id']]);
        Http::success($stmt->fetchAll());
    }

    public static function settleCase(PDO $pdo, int $caseId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $idemKey = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], "POST /api/v1/cases/{$caseId}/settle", $body);

        $notes = trim((string)($body['settlement_notes'] ?? ''));
        $settlementAmount = $body['settlement_amount'] ?? null;
        if ($notes === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Settlement confirmation notes are mandatory.');
        }

        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare('SELECT * FROM cases WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $cStmt->execute([':id' => $caseId, ':org_id' => $ctx['organization_id']]);
            $c = $cStmt->fetch();
            if (!$c) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'Case not found.');
            }
            if ($c['settlement_status'] === 'CONFIRMED_SETTLED' || $c['case_status'] === 'ALREADY_PAID') {
                $pdo->rollBack();
                Http::error(409, 'ALREADY_SETTLED', 'Case settlement has already been confirmed.');
            }

            $paidStmt = $pdo->prepare(
                "SELECT COALESCE(SUM(amount), 0.00) FROM payment_transactions WHERE case_id = :cid AND decision_status = 'PAID'"
            );
            $paidStmt->execute([':cid' => $caseId]);
            $paidTotal = (string)$paidStmt->fetchColumn();
            if ((float)$paidTotal <= 0.0 && empty($body['override_zero_paid'])) {
                $pdo->rollBack();
                Http::error(422, 'NO_PAID_TRANSACTIONS', 'At least one confirmed PAID transaction is required before confirming full settlement.');
            }

            $settledAmtNorm = $settlementAmount !== null && is_numeric($settlementAmount)
                ? number_format((float)$settlementAmount, 2, '.', '')
                : $paidTotal;

            // Close active ownership interval if currently assigned (preserves full immutable history)
            $pdo->prepare(
                'UPDATE case_ownership_history SET released_at = UTC_TIMESTAMP(6) WHERE case_id = :cid AND released_at IS NULL'
            )->execute([':cid' => $caseId]);

            $pdo->prepare(
                "UPDATE cases
                 SET case_status = 'ALREADY_PAID', settlement_status = 'CONFIRMED_SETTLED',
                     current_owner_id = NULL, is_locked = 1, row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6)
                 WHERE id = :cid"
            )->execute([':cid' => $caseId]);

            $pdo->prepare(
                'INSERT INTO case_settlements
                 (organization_id, client_id, case_id, confirmed_paid_total, foreclosure_amount, settlement_amount, settlement_notes, confirmed_by, is_active)
                 VALUES (:org_id, :cid, :case_id, :paid_tot, :fc, :samt, :notes, :uid, 1)'
            )->execute([
                ':org_id' => $ctx['organization_id'],
                ':cid' => $c['client_id'],
                ':case_id' => $caseId,
                ':paid_tot' => $paidTotal,
                ':fc' => $c['approximate_foreclosure_amount'],
                ':samt' => $settledAmtNorm,
                ':notes' => $notes,
                ':uid' => $ctx['user_id'],
            ]);

            AuditService::record($pdo, [
                'organization_id' => $ctx['organization_id'],
                'client_id' => (int)$c['client_id'],
                'user_id' => $ctx['user_id'],
                'role_code' => $ctx['role'],
                'action' => 'CASE_SETTLEMENT_CONFIRMED',
                'entity_type' => 'case',
                'entity_id' => (string)$caseId,
                'before' => ['case_status' => $c['case_status'], 'settlement_status' => $c['settlement_status']],
                'after' => ['case_status' => 'ALREADY_PAID', 'settlement_status' => 'CONFIRMED_SETTLED', 'confirmed_paid_total' => $paidTotal, 'notes' => $notes],
            ]);

            $payload = ['case_id' => $caseId, 'case_status' => 'ALREADY_PAID', 'settlement_status' => 'CONFIRMED_SETTLED'];
            Http::storeIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], "POST /api/v1/cases/{$caseId}/settle", $idemKey, $body, 200, ['ok' => true, 'data' => $payload]);
            $pdo->commit();
            Http::success($payload);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }
}
