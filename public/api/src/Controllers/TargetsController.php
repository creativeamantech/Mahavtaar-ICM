<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Services\EmiAnalyticsService;
use Mahavtaar\Support\Http;
use PDO;

final class TargetsController
{
    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $where = ['m.organization_id = :org_id'];
        $params = [':org_id' => (int)$ctx['organization_id']];

        $month = trim((string)($_GET['month'] ?? ''));
        if ($month !== '') {
            $where[] = 'm.target_month = :month';
            $params[':month'] = $month;
        }
        $clientId = (int)($_GET['client_id'] ?? 0);
        if ($clientId > 0) {
            $where[] = 'm.client_id = :cid';
            $params[':cid'] = $clientId;
        }
        $execId = (int)($_GET['executive_id'] ?? 0);
        if ($execId > 0) {
            $where[] = 'm.executive_id = :eid';
            $params[':eid'] = $execId;
        }

        $stmt = $pdo->prepare(
            'SELECT m.*, COALESCE(cl.name, "All Clients") AS client_name,
                    u.full_name AS executive_name, u.employee_code AS employee_code
             FROM monthly_collection_targets m
             LEFT JOIN clients cl ON cl.id = m.client_id
             LEFT JOIN users u ON u.id = m.executive_id
             WHERE ' . implode(' AND ', $where) . '
             ORDER BY m.end_date ASC, m.id ASC'
        );
        $stmt->execute($params);
        $rows = $stmt->fetchAll();

        foreach ($rows as &$r) {
            $r['id'] = (int)$r['id'];
            $r['organization_id'] = (int)$r['organization_id'];
            $r['client_id'] = $r['client_id'] !== null ? (int)$r['client_id'] : null;
            $r['executive_id'] = isset($r['executive_id']) && $r['executive_id'] !== null ? (int)$r['executive_id'] : null;
            $r['is_active'] = (bool)$r['is_active'];
            $r['remaining_days'] = EmiAnalyticsService::calcRemainingDaysIst((string)$r['end_date']);
        }
        unset($r);

        Http::success($rows);
    }

    public static function create(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $name = trim((string)($body['target_name'] ?? ''));
        $month = trim((string)($body['target_month'] ?? ''));
        $pct = (float)($body['target_percentage'] ?? 0);
        $start = trim((string)($body['start_date'] ?? ''));
        $end = trim((string)($body['end_date'] ?? ''));
        $clientId = !empty($body['client_id']) ? (int)$body['client_id'] : null;
        $execId = !empty($body['executive_id']) ? (int)$body['executive_id'] : null;
        $bucketRaw = trim((string)($body['bucket_code'] ?? ''));
        $bucketCode = $bucketRaw !== '' ? EmiAnalyticsService::normalizeBucketCode($bucketRaw) : null;
        $scopeRaw = strtoupper(trim((string)($body['target_scope'] ?? 'BOTH')));
        $scope = $execId !== null ? 'TEAM' : (in_array($scopeRaw, ['MAIN', 'TEAM', 'BOTH'], true) ? $scopeRaw : 'BOTH');
        $isActive = array_key_exists('is_active', $body) ? (!empty($body['is_active']) ? 1 : 0) : 1;

        $fields = [];
        if ($name === '') $fields['target_name'] = 'Target name is required.';
        if (preg_match('/^\d{4}-\d{2}$/', $month) !== 1) $fields['target_month'] = 'Target month must be YYYY-MM.';
        if ($pct <= 0 || $pct > 100) $fields['target_percentage'] = 'Target percentage must be between 0.01 and 100.00.';
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $start) !== 1) $fields['start_date'] = 'Start date must be YYYY-MM-DD.';
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $end) !== 1) $fields['end_date'] = 'End date must be YYYY-MM-DD.';
        if ($start !== '' && $end !== '' && $end < $start) $fields['end_date'] = 'End date must be on or after start date.';
        if ($clientId !== null) {
            $chk = $pdo->prepare('SELECT id FROM clients WHERE id = :id AND organization_id = :org_id LIMIT 1');
            $chk->execute([':id' => $clientId, ':org_id' => $ctx['organization_id']]);
            if (!$chk->fetch()) {
                $fields['client_id'] = 'Invalid client selected.';
            }
        }
        if ($execId !== null) {
            $uChk = $pdo->prepare(
                "SELECT u.id FROM users u INNER JOIN roles r ON r.id = u.role_id
                 WHERE u.id = :id AND u.organization_id = :org_id AND r.code = 'EMPLOYEE' AND u.status = 'ACTIVE' LIMIT 1"
            );
            $uChk->execute([':id' => $execId, ':org_id' => $ctx['organization_id']]);
            if (!$uChk->fetch()) {
                $fields['executive_id'] = 'Invalid active executive selected.';
            }
        }
        if ($fields !== []) {
            Http::error(422, 'VALIDATION_ERROR', 'Please provide valid monthly target details.', $fields);
        }

        $stmt = $pdo->prepare(
            'INSERT INTO monthly_collection_targets
             (organization_id, client_id, executive_id, bucket_code, target_month, target_name, target_percentage, start_date, end_date, target_scope, is_active, created_by)
             VALUES
             (:org_id, :cid, :eid, :bcode, :tmonth, :tname, :tpct, :sdate, :edate, :tscope, :active, :uid)'
        );
        $stmt->execute([
            ':org_id' => $ctx['organization_id'],
            ':cid' => $clientId,
            ':eid' => $execId,
            ':bcode' => $bucketCode,
            ':tmonth' => $month,
            ':tname' => substr($name, 0, 120),
            ':tpct' => number_format($pct, 2, '.', ''),
            ':sdate' => $start,
            ':edate' => $end,
            ':tscope' => $scope,
            ':active' => $isActive,
            ':uid' => $ctx['user_id'],
        ]);
        $id = (int)$pdo->lastInsertId();

        $rStmt = $pdo->prepare(
            'SELECT m.*, COALESCE(cl.name, "All Clients") AS client_name, u.full_name AS executive_name, u.employee_code AS employee_code
             FROM monthly_collection_targets m
             LEFT JOIN clients cl ON cl.id = m.client_id
             LEFT JOIN users u ON u.id = m.executive_id
             WHERE m.id = :id LIMIT 1'
        );
        $rStmt->execute([':id' => $id]);
        $created = $rStmt->fetch();
        $created['id'] = (int)$created['id'];
        $created['executive_id'] = $created['executive_id'] !== null ? (int)$created['executive_id'] : null;
        $created['is_active'] = (bool)$created['is_active'];

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            $clientId,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'COLLECTION_TARGET_CREATED',
            'monthly_collection_target',
            $id,
            null,
            $created
        );

        Http::success($created, null, 201);
    }

    public static function createBatch(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $rows = is_array($body['targets'] ?? null) ? $body['targets'] : [];
        if ($rows === [] || count($rows) > 50) {
            Http::error(422, 'VALIDATION_ERROR', 'Provide between 1 and 50 targets in a batch.');
        }

        $validated = [];
        $errors = [];
        foreach ($rows as $idx => $r) {
            $name = trim((string)($r['target_name'] ?? ''));
            $month = trim((string)($r['target_month'] ?? ''));
            $pct = (float)($r['target_percentage'] ?? 0);
            $start = trim((string)($r['start_date'] ?? ''));
            $end = trim((string)($r['end_date'] ?? ''));
            $clientId = !empty($r['client_id']) ? (int)$r['client_id'] : null;
            $execId = !empty($r['executive_id']) ? (int)$r['executive_id'] : null;
            $bucketRaw = trim((string)($r['bucket_code'] ?? ''));
            $bucketCode = $bucketRaw !== '' ? EmiAnalyticsService::normalizeBucketCode($bucketRaw) : null;
            $scopeRaw = strtoupper(trim((string)($r['target_scope'] ?? 'BOTH')));
            $scope = $execId !== null ? 'TEAM' : (in_array($scopeRaw, ['MAIN', 'TEAM', 'BOTH'], true) ? $scopeRaw : 'BOTH');
            $isActive = array_key_exists('is_active', $r) ? (!empty($r['is_active']) ? 1 : 0) : 1;

            if ($name === '') $errors[] = ['row_index' => $idx, 'field' => 'target_name', 'message' => 'Target name required.'];
            if (preg_match('/^\d{4}-\d{2}$/', $month) !== 1) $errors[] = ['row_index' => $idx, 'field' => 'target_month', 'message' => 'Invalid YYYY-MM.'];
            if ($pct <= 0 || $pct > 100) $errors[] = ['row_index' => $idx, 'field' => 'target_percentage', 'message' => 'Target % must be 0.01 - 100.'];
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $start) !== 1) $errors[] = ['row_index' => $idx, 'field' => 'start_date', 'message' => 'Invalid start date.'];
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $end) !== 1) $errors[] = ['row_index' => $idx, 'field' => 'end_date', 'message' => 'Invalid achievement date.'];
            if ($start !== '' && $end !== '' && $end < $start) $errors[] = ['row_index' => $idx, 'field' => 'end_date', 'message' => 'Achievement date cannot precede start date.'];

            if ($clientId !== null) {
                $chk = $pdo->prepare('SELECT id FROM clients WHERE id = :id AND organization_id = :org_id LIMIT 1');
                $chk->execute([':id' => $clientId, ':org_id' => $ctx['organization_id']]);
                if (!$chk->fetch()) $errors[] = ['row_index' => $idx, 'field' => 'client_id', 'message' => 'Invalid client.'];
            }
            if ($execId !== null) {
                $uChk = $pdo->prepare(
                    "SELECT u.id FROM users u INNER JOIN roles r ON r.id = u.role_id
                     WHERE u.id = :id AND u.organization_id = :org_id AND r.code = 'EMPLOYEE' AND u.status = 'ACTIVE' LIMIT 1"
                );
                $uChk->execute([':id' => $execId, ':org_id' => $ctx['organization_id']]);
                if (!$uChk->fetch()) $errors[] = ['row_index' => $idx, 'field' => 'executive_id', 'message' => 'Invalid executive.'];
            }

            $validated[] = [
                'client_id' => $clientId,
                'executive_id' => $execId,
                'bucket_code' => $bucketCode,
                'target_month' => $month,
                'target_name' => substr($name, 0, 120),
                'target_percentage' => number_format($pct, 2, '.', ''),
                'start_date' => $start,
                'end_date' => $end,
                'target_scope' => $scope,
                'is_active' => $isActive,
            ];
        }

        if ($errors !== []) {
            Http::error(422, 'VALIDATION_ERROR', 'Row ' . ($errors[0]['row_index'] + 1) . ': ' . $errors[0]['message'], [
                'batch_errors' => json_encode($errors),
            ]);
        }

        $pdo->beginTransaction();
        try {
            $ins = $pdo->prepare(
                'INSERT INTO monthly_collection_targets
                 (organization_id, client_id, executive_id, bucket_code, target_month, target_name, target_percentage, start_date, end_date, target_scope, is_active, created_by)
                 VALUES
                 (:org_id, :cid, :eid, :bcode, :tmonth, :tname, :tpct, :sdate, :edate, :tscope, :active, :uid)'
            );
            $rStmt = $pdo->prepare(
                'SELECT m.*, COALESCE(cl.name, "All Clients") AS client_name, u.full_name AS executive_name, u.employee_code AS employee_code
                 FROM monthly_collection_targets m
                 LEFT JOIN clients cl ON cl.id = m.client_id
                 LEFT JOIN users u ON u.id = m.executive_id
                 WHERE m.id = :id LIMIT 1'
            );
            $createdList = [];
            foreach ($validated as $v) {
                $ins->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':cid' => $v['client_id'],
                    ':eid' => $v['executive_id'],
                    ':bcode' => $v['bucket_code'],
                    ':tmonth' => $v['target_month'],
                    ':tname' => $v['target_name'],
                    ':tpct' => $v['target_percentage'],
                    ':sdate' => $v['start_date'],
                    ':edate' => $v['end_date'],
                    ':tscope' => $v['target_scope'],
                    ':active' => $v['is_active'],
                    ':uid' => $ctx['user_id'],
                ]);
                $id = (int)$pdo->lastInsertId();
                $rStmt->execute([':id' => $id]);
                $row = $rStmt->fetch();
                $row['id'] = (int)$row['id'];
                $row['executive_id'] = $row['executive_id'] !== null ? (int)$row['executive_id'] : null;
                $row['is_active'] = (bool)$row['is_active'];
                $row['remaining_days'] = EmiAnalyticsService::calcRemainingDaysIst((string)$row['end_date']);
                $createdList[] = $row;
            }

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                null,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'COLLECTION_TARGETS_BATCH_CREATED',
                'monthly_collection_target',
                'batch',
                null,
                ['created_count' => count($createdList)]
            );
            $pdo->commit();
            Http::success(['created_count' => count($createdList), 'targets' => $createdList], null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function update(PDO $pdo, int $targetId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $stmt = $pdo->prepare('SELECT * FROM monthly_collection_targets WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $stmt->execute([':id' => $targetId, ':org_id' => $ctx['organization_id']]);
        $before = $stmt->fetch();
        if (!$before) {
            Http::error(404, 'TARGET_NOT_FOUND', 'Monthly target not found.');
        }

        $name = array_key_exists('target_name', $body) ? trim((string)$body['target_name']) : (string)$before['target_name'];
        $month = array_key_exists('target_month', $body) ? trim((string)$body['target_month']) : (string)$before['target_month'];
        $pct = array_key_exists('target_percentage', $body) ? (float)$body['target_percentage'] : (float)$before['target_percentage'];
        $start = array_key_exists('start_date', $body) ? trim((string)$body['start_date']) : (string)$before['start_date'];
        $end = array_key_exists('end_date', $body) ? trim((string)$body['end_date']) : (string)$before['end_date'];
        $execId = array_key_exists('executive_id', $body)
            ? (!empty($body['executive_id']) ? (int)$body['executive_id'] : null)
            : ($before['executive_id'] !== null ? (int)$before['executive_id'] : null);
        $scopeRaw = array_key_exists('target_scope', $body) ? strtoupper(trim((string)$body['target_scope'])) : (string)$before['target_scope'];
        $scope = in_array($scopeRaw, ['MAIN', 'TEAM', 'BOTH'], true) ? $scopeRaw : (string)$before['target_scope'];
        $isActive = array_key_exists('is_active', $body) ? (!empty($body['is_active']) ? 1 : 0) : (int)$before['is_active'];

        if ($name === '' || preg_match('/^\d{4}-\d{2}$/', $month) !== 1 || $pct <= 0 || $pct > 100 || $end < $start) {
            Http::error(422, 'VALIDATION_ERROR', 'Invalid target update fields.');
        }
        if ($execId !== null) {
            $uChk = $pdo->prepare(
                "SELECT u.id FROM users u INNER JOIN roles r ON r.id = u.role_id
                 WHERE u.id = :id AND u.organization_id = :org_id AND r.code = 'EMPLOYEE' AND u.status = 'ACTIVE' LIMIT 1"
            );
            $uChk->execute([':id' => $execId, ':org_id' => $ctx['organization_id']]);
            if (!$uChk->fetch()) {
                Http::error(422, 'VALIDATION_ERROR', 'Invalid active executive selected.');
            }
        }

        $pdo->prepare(
            'UPDATE monthly_collection_targets
             SET executive_id = :eid, target_name = :tname, target_month = :tmonth, target_percentage = :tpct,
                 start_date = :sdate, end_date = :edate, target_scope = :tscope, is_active = :active
             WHERE id = :id AND organization_id = :org_id'
        )->execute([
            ':eid' => $execId,
            ':tname' => substr($name, 0, 120),
            ':tmonth' => $month,
            ':tpct' => number_format($pct, 2, '.', ''),
            ':sdate' => $start,
            ':edate' => $end,
            ':tscope' => $scope,
            ':active' => $isActive,
            ':id' => $targetId,
            ':org_id' => $ctx['organization_id'],
        ]);

        $stmt->execute([':id' => $targetId, ':org_id' => $ctx['organization_id']]);
        $after = $stmt->fetch();
        $after['id'] = (int)$after['id'];
        $after['executive_id'] = $after['executive_id'] !== null ? (int)$after['executive_id'] : null;
        $after['is_active'] = (bool)$after['is_active'];

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            $after['client_id'] !== null ? (int)$after['client_id'] : null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'COLLECTION_TARGET_UPDATED',
            'monthly_collection_target',
            $targetId,
            $before,
            $after
        );

        Http::success($after);
    }

    public static function remove(PDO $pdo, int $targetId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);

        $stmt = $pdo->prepare('SELECT * FROM monthly_collection_targets WHERE id = :id AND organization_id = :org_id LIMIT 1');
        $stmt->execute([':id' => $targetId, ':org_id' => $ctx['organization_id']]);
        $before = $stmt->fetch();
        if (!$before) {
            Http::error(404, 'TARGET_NOT_FOUND', 'Monthly target not found.');
        }

        $pdo->prepare('DELETE FROM monthly_collection_targets WHERE id = :id AND organization_id = :org_id')
            ->execute([':id' => $targetId, ':org_id' => $ctx['organization_id']]);

        AuditService::log(
            $pdo,
            (int)$ctx['organization_id'],
            $before['client_id'] !== null ? (int)$before['client_id'] : null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'COLLECTION_TARGET_DELETED',
            'monthly_collection_target',
            $targetId,
            $before,
            null
        );

        Http::success(['deleted' => true, 'id' => $targetId]);
    }
}
