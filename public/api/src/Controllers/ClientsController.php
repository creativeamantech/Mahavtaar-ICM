<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Services\EmiAnalyticsService;
use Mahavtaar\Support\Http;
use PDO;

final class ClientsController
{
    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        [$page, $perPage, $offset] = Http::pagination();

        $search = trim((string)($_GET['q'] ?? ''));
        $status = strtoupper(trim((string)($_GET['status'] ?? '')));

        $where = ['c.organization_id = :org_id'];
        $params = [':org_id' => (int)$ctx['organization_id']];

        if ($ctx['role_code'] !== 'MANAGEMENT') {
            if ($ctx['authorized_client_ids'] === []) {
                Http::success([], ['page' => $page, 'per_page' => $perPage, 'total' => 0]);
            }
            $ids = implode(',', array_map('intval', $ctx['authorized_client_ids']));
            $where[] = "c.id IN ($ids)";
        }

        if ($status !== '' && in_array($status, ['ACTIVE', 'INACTIVE'], true)) {
            $where[] = 'c.status = :status';
            $params[':status'] = $status;
        }
        if ($search !== '') {
            $where[] = '(c.name LIKE :q OR c.code LIKE :q OR c.contact_email LIKE :q)';
            $params[':q'] = '%' . $search . '%';
        }

        $whereSql = implode(' AND ', $where);

        $countStmt = $pdo->prepare("SELECT COUNT(*) FROM clients c WHERE $whereSql");
        $countStmt->execute($params);
        $total = (int)$countStmt->fetchColumn();

        $sql = "SELECT
                  c.id, c.name, c.code, c.contact_name, c.contact_email, c.contact_phone, c.status,
                  c.created_at, c.updated_at,
                  COALESCE(cs.transfer_requires_management_approval, 0) AS transfer_requires_management_approval,
                  COALESCE(cs.confirm_word_case_threshold, 100) AS confirm_word_case_threshold,
                  COALESCE(cs.small_case_pos_limit, 25000.00) AS small_case_pos_limit,
                  COALESCE(cs.small_case_emi_limit, 5000.00) AS small_case_emi_limit,
                  COALESCE(cs.small_case_rule_mode, 'AND') AS small_case_rule_mode,
                  cs.expected_master_headers_json,
                  (SELECT COUNT(*) FROM cases ca WHERE ca.client_id = c.id) AS total_cases,
                  (SELECT COALESCE(SUM(ca.principal_outstanding), 0.00) FROM cases ca WHERE ca.client_id = c.id) AS total_pos,
                  (SELECT COUNT(*) FROM user_client_permissions ucp WHERE ucp.client_id = c.id AND ucp.can_view = 1) AS assigned_users_count
                FROM clients c
                LEFT JOIN client_settings cs ON cs.client_id = c.id AND cs.organization_id = c.organization_id
                WHERE $whereSql
                ORDER BY c.name ASC
                LIMIT :limit OFFSET :offset";
        $stmt = $pdo->prepare($sql);
        foreach ($params as $k => $v) {
            $stmt->bindValue($k, $v);
        }
        $stmt->bindValue(':limit', $perPage, PDO::PARAM_INT);
        $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
        $stmt->execute();

        Http::success($stmt->fetchAll(), [
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
        ]);
    }

    public static function create(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);

        $body = Http::jsonBody();
        $idemKey = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/clients', $body);

        $name = trim((string)($body['name'] ?? ''));
        $code = strtoupper(trim((string)($body['code'] ?? '')));
        $contactName = trim((string)($body['contact_name'] ?? ''));
        $contactEmail = trim((string)($body['contact_email'] ?? ''));
        $contactPhone = preg_replace('/\D+/', '', (string)($body['contact_phone'] ?? '')) ?? '';
        $transferApproval = !empty($body['transfer_requires_management_approval']) ? 1 : 0;

        $fields = [];
        if ($name === '') $fields['name'] = 'Client name is required.';
        if ($code === '' || preg_match('/^[A-Z0-9_]{2,32}$/', $code) !== 1) {
            $fields['code'] = 'Use 2-32 uppercase letters, numbers, or underscores.';
        }
        if ($contactEmail !== '' && !filter_var($contactEmail, FILTER_VALIDATE_EMAIL)) {
            $fields['contact_email'] = 'Enter a valid email address.';
        }
        if ($contactPhone !== '' && strlen($contactPhone) !== 10) {
            $fields['contact_phone'] = 'Phone must be 10 digits.';
        }
        if ($fields !== []) {
            Http::error(422, 'VALIDATION_ERROR', 'Invalid client details.', $fields);
        }

        $pdo->beginTransaction();
        try {
            $dup = $pdo->prepare('SELECT id FROM clients WHERE organization_id = :org_id AND code = :code LIMIT 1');
            $dup->execute([':org_id' => $ctx['organization_id'], ':code' => $code]);
            if ($dup->fetch()) {
                $pdo->rollBack();
                Http::error(409, 'DUPLICATE_CLIENT_CODE', "Client code {$code} already exists in this organization.");
            }

            $stmt = $pdo->prepare(
                'INSERT INTO clients (organization_id, name, code, contact_name, contact_email, contact_phone, status)
                 VALUES (:org_id, :name, :code, :cname, :cemail, :cphone, "ACTIVE")'
            );
            $stmt->execute([
                ':org_id' => $ctx['organization_id'],
                ':name' => $name,
                ':code' => $code,
                ':cname' => $contactName !== '' ? $contactName : null,
                ':cemail' => $contactEmail !== '' ? $contactEmail : null,
                ':cphone' => $contactPhone !== '' ? $contactPhone : null,
            ]);
            $clientId = (int)$pdo->lastInsertId();

            $posLim = array_key_exists('small_case_pos_limit', $body) ? max(0, (float)$body['small_case_pos_limit']) : 25000.0;
            $emiLim = array_key_exists('small_case_emi_limit', $body) ? max(0, (float)$body['small_case_emi_limit']) : 5000.0;
            $ruleMode = strtoupper(trim((string)($body['small_case_rule_mode'] ?? 'AND')));
            if (!in_array($ruleMode, ['AND', 'OR'], true)) $ruleMode = 'AND';

            $pdo->prepare(
                'INSERT INTO client_settings (organization_id, client_id, transfer_requires_management_approval, confirm_word_case_threshold, small_case_pos_limit, small_case_emi_limit, small_case_rule_mode, updated_by)
                 VALUES (:org_id, :cid, :tma, 100, :pos_lim, :emi_lim, :mode, :uid)'
            )->execute([
                ':org_id' => $ctx['organization_id'],
                ':cid' => $clientId,
                ':tma' => $transferApproval,
                ':pos_lim' => number_format($posLim, 2, '.', ''),
                ':emi_lim' => number_format($emiLim, 2, '.', ''),
                ':mode' => $ruleMode,
                ':uid' => $ctx['user_id'],
            ]);

            EmiAnalyticsService::seedDefaultBucketRulesForClient($pdo, (int)$ctx['organization_id'], $clientId);

            $after = [
                'id' => $clientId,
                'name' => $name,
                'code' => $code,
                'status' => 'ACTIVE',
                'transfer_requires_management_approval' => (bool)$transferApproval,
                'small_case_pos_limit' => number_format($posLim, 2, '.', ''),
                'small_case_emi_limit' => number_format($emiLim, 2, '.', ''),
                'small_case_rule_mode' => $ruleMode,
            ];
            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                $clientId,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'CLIENT_CREATED',
                'client',
                $clientId,
                null,
                $after
            );

            $payload = ['ok' => true, 'data' => $after];
            Http::storeIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/clients', $idemKey, $body, 201, $payload);
            $pdo->commit();
            Http::success($after, null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function update(PDO $pdo, int $clientId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);

        $body = Http::jsonBody();

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM clients WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $stmt->execute([':id' => $clientId, ':org_id' => $ctx['organization_id']]);
            $before = $stmt->fetch();
            if (!$before) {
                $pdo->rollBack();
                Http::error(404, 'CLIENT_NOT_FOUND', 'Client record not found.');
            }

            $name = array_key_exists('name', $body) ? trim((string)$body['name']) : (string)$before['name'];
            $status = array_key_exists('status', $body) ? strtoupper(trim((string)$body['status'])) : (string)$before['status'];
            $contactName = array_key_exists('contact_name', $body) ? trim((string)$body['contact_name']) : $before['contact_name'];
            $contactEmail = array_key_exists('contact_email', $body) ? trim((string)$body['contact_email']) : $before['contact_email'];
            $contactPhone = array_key_exists('contact_phone', $body) ? (preg_replace('/\D+/', '', (string)$body['contact_phone']) ?? '') : $before['contact_phone'];

            if ($name === '' || !in_array($status, ['ACTIVE', 'INACTIVE'], true)) {
                $pdo->rollBack();
                Http::error(422, 'VALIDATION_ERROR', 'Valid name and status (ACTIVE/INACTIVE) are required.');
            }

            $upd = $pdo->prepare(
                'UPDATE clients SET name = :name, contact_name = :cname, contact_email = :cemail, contact_phone = :cphone, status = :status
                 WHERE id = :id AND organization_id = :org_id'
            );
            $upd->execute([
                ':name' => $name,
                ':cname' => $contactName ?: null,
                ':cemail' => $contactEmail ?: null,
                ':cphone' => $contactPhone ?: null,
                ':status' => $status,
                ':id' => $clientId,
                ':org_id' => $ctx['organization_id'],
            ]);

            if (
                array_key_exists('transfer_requires_management_approval', $body)
                || array_key_exists('small_case_pos_limit', $body)
                || array_key_exists('small_case_emi_limit', $body)
                || array_key_exists('small_case_rule_mode', $body)
            ) {
                $curSt = $pdo->prepare('SELECT * FROM client_settings WHERE organization_id = :org_id AND client_id = :cid LIMIT 1');
                $curSt->execute([':org_id' => $ctx['organization_id'], ':cid' => $clientId]);
                $cur = $curSt->fetch() ?: [];
                $tma = array_key_exists('transfer_requires_management_approval', $body)
                    ? (!empty($body['transfer_requires_management_approval']) ? 1 : 0)
                    : (int)($cur['transfer_requires_management_approval'] ?? 0);
                $posLim = array_key_exists('small_case_pos_limit', $body)
                    ? max(0, (float)$body['small_case_pos_limit'])
                    : (float)($cur['small_case_pos_limit'] ?? 25000);
                $emiLim = array_key_exists('small_case_emi_limit', $body)
                    ? max(0, (float)$body['small_case_emi_limit'])
                    : (float)($cur['small_case_emi_limit'] ?? 5000);
                $mode = strtoupper(trim((string)($body['small_case_rule_mode'] ?? ($cur['small_case_rule_mode'] ?? 'AND'))));
                if (!in_array($mode, ['AND', 'OR'], true)) $mode = 'AND';

                $pdo->prepare(
                    'INSERT INTO client_settings (organization_id, client_id, transfer_requires_management_approval, small_case_pos_limit, small_case_emi_limit, small_case_rule_mode, updated_by)
                     VALUES (:org_id, :cid, :tma, :pos_lim, :emi_lim, :mode, :uid)
                     ON DUPLICATE KEY UPDATE
                       transfer_requires_management_approval = VALUES(transfer_requires_management_approval),
                       small_case_pos_limit = VALUES(small_case_pos_limit),
                       small_case_emi_limit = VALUES(small_case_emi_limit),
                       small_case_rule_mode = VALUES(small_case_rule_mode),
                       updated_by = VALUES(updated_by)'
                )->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':cid' => $clientId,
                    ':tma' => $tma,
                    ':pos_lim' => number_format($posLim, 2, '.', ''),
                    ':emi_lim' => number_format($emiLim, 2, '.', ''),
                    ':mode' => $mode,
                    ':uid' => $ctx['user_id'],
                ]);
            }

            $after = [
                'id' => $clientId,
                'name' => $name,
                'code' => $before['code'],
                'contact_name' => $contactName ?: null,
                'contact_email' => $contactEmail ?: null,
                'contact_phone' => $contactPhone ?: null,
                'status' => $status,
            ];

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                $clientId,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'CLIENT_UPDATED',
                'client',
                $clientId,
                $before,
                $after
            );

            $pdo->commit();
            Http::success($after);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }
}
