<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Support\Http;
use PDO;

final class UsersController
{
    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        [$page, $perPage, $offset] = Http::pagination();
        $search = trim((string)($_GET['q'] ?? ''));
        $role = strtoupper(trim((string)($_GET['role'] ?? '')));
        $status = strtoupper(trim((string)($_GET['status'] ?? '')));
        $city = trim((string)($_GET['city'] ?? ''));

        $where = ['u.organization_id = :org_id'];
        $params = [':org_id' => (int)$ctx['organization_id']];

        if ($role !== '' && in_array($role, ['MANAGEMENT', 'EMPLOYEE'], true)) {
            $where[] = 'r.code = :role';
            $params[':role'] = $role;
        }
        if ($status !== '' && in_array($status, ['ACTIVE', 'INACTIVE'], true)) {
            $where[] = 'u.status = :status';
            $params[':status'] = $status;
        }
        if ($city !== '') {
            $where[] = 'u.city = :city';
            $params[':city'] = $city;
        }
        if ($search !== '') {
            $where[] = '(u.full_name LIKE :q OR u.email LIKE :q OR u.employee_code LIKE :q OR u.mobile_number LIKE :q)';
            $params[':q'] = '%' . $search . '%';
        }

        $whereSql = implode(' AND ', $where);
        $countStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM users u INNER JOIN roles r ON r.id = u.role_id WHERE $whereSql"
        );
        $countStmt->execute($params);
        $total = (int)$countStmt->fetchColumn();

        $sql = "SELECT
                  u.id, u.employee_code, u.full_name, u.email, u.mobile_number, u.city, u.status,
                  u.last_login_at, u.created_at,
                  r.code AS role,
                  COALESCE(ecs.max_active_cases, 100) AS max_active_cases,
                  COALESCE(ecs.max_active_pos, 50000000.00) AS max_active_pos,
                  COALESCE(ecs.allocation_weight, 1.0000) AS allocation_weight,
                  (SELECT COUNT(*) FROM cases ca WHERE ca.current_owner_id = u.id AND ca.case_status IN ('ACTIVE','RELEASE_REQUESTED')) AS active_cases_count,
                  (SELECT COALESCE(SUM(ca.principal_outstanding), 0.00) FROM cases ca WHERE ca.current_owner_id = u.id AND ca.case_status IN ('ACTIVE','RELEASE_REQUESTED')) AS active_pos
                FROM users u
                INNER JOIN roles r ON r.id = u.role_id
                LEFT JOIN executive_capacity_settings ecs ON ecs.user_id = u.id AND ecs.organization_id = u.organization_id
                WHERE $whereSql
                ORDER BY r.code ASC, u.full_name ASC
                LIMIT :limit OFFSET :offset";
        $stmt = $pdo->prepare($sql);
        foreach ($params as $k => $v) {
            $stmt->bindValue($k, $v);
        }
        $stmt->bindValue(':limit', $perPage, PDO::PARAM_INT);
        $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
        $stmt->execute();
        $rows = $stmt->fetchAll();

        // Hydrate authorized clients per user in a single query (avoid N+1)
        if ($rows !== []) {
            $uIds = implode(',', array_map(static fn(array $r): int => (int)$r['id'], $rows));
            $permRows = $pdo->query(
                "SELECT ucp.user_id, c.id AS client_id, c.name, c.code
                 FROM user_client_permissions ucp
                 INNER JOIN clients c ON c.id = ucp.client_id
                 WHERE ucp.user_id IN ($uIds) AND ucp.can_view = 1"
            )->fetchAll();
            $byUser = [];
            foreach ($permRows as $pr) {
                $byUser[(int)$pr['user_id']][] = [
                    'id' => (int)$pr['client_id'],
                    'name' => $pr['name'],
                    'code' => $pr['code'],
                ];
            }
            foreach ($rows as &$row) {
                $row['id'] = (int)$row['id'];
                $row['max_active_cases'] = (int)$row['max_active_cases'];
                $row['active_cases_count'] = (int)$row['active_cases_count'];
                $row['authorized_clients'] = $byUser[$row['id']] ?? [];
            }
            unset($row);
        }

        Http::success($rows, [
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
        $idemKey = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/users', $body);

        $role = strtoupper(trim((string)($body['role'] ?? 'EMPLOYEE')));
        $employeeCode = strtoupper(trim((string)($body['employee_code'] ?? '')));
        $fullName = trim((string)($body['full_name'] ?? ''));
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $mobile = preg_replace('/\D+/', '', (string)($body['mobile_number'] ?? '')) ?? '';
        $city = trim((string)($body['city'] ?? ''));
        $password = (string)($body['password'] ?? '');
        $maxCases = (int)($body['max_active_cases'] ?? 100);
        $maxPos = (string)($body['max_active_pos'] ?? '50000000.00');
        $weight = (string)($body['allocation_weight'] ?? '1.0000');
        $clientIds = array_map('intval', (array)($body['client_ids'] ?? []));

        $fields = [];
        if (!in_array($role, ['MANAGEMENT', 'EMPLOYEE'], true)) {
            $fields['role'] = 'Only MANAGEMENT and EMPLOYEE roles are permitted.';
        }
        if ($employeeCode === '') $fields['employee_code'] = 'Employee code is required.';
        if ($fullName === '') $fields['full_name'] = 'Full name is required.';
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) $fields['email'] = 'Enter a valid email address.';
        if (strlen($mobile) !== 10) $fields['mobile_number'] = 'Enter a valid 10-digit mobile number.';
        if (strlen($password) < 8) $fields['password'] = 'Password must be at least 8 characters.';
        if ($maxCases < 1 || $maxCases > 100000) $fields['max_active_cases'] = 'Max cases must be between 1 and 100,000.';
        if (!preg_match('/^\d+(\.\d{1,2})?$/', $maxPos)) $fields['max_active_pos'] = 'Enter a valid decimal amount.';
        if (!preg_match('/^\d+(\.\d{1,4})?$/', $weight)) $fields['allocation_weight'] = 'Enter a valid weight.';
        if ($fields !== []) {
            Http::error(422, 'VALIDATION_ERROR', 'Please check the user details.', $fields);
        }

        $pdo->beginTransaction();
        try {
            $roleId = (int)$pdo->query("SELECT id FROM roles WHERE code = " . $pdo->quote($role) . " LIMIT 1")->fetchColumn();
            $dup = $pdo->prepare('SELECT id FROM users WHERE organization_id = :org_id AND (email = :email OR employee_code = :ecode) LIMIT 1');
            $dup->execute([':org_id' => $ctx['organization_id'], ':email' => $email, ':ecode' => $employeeCode]);
            if ($dup->fetch()) {
                $pdo->rollBack();
                Http::error(409, 'DUPLICATE_USER', 'A user with that email or employee code already exists.');
            }

            $stmt = $pdo->prepare(
                'INSERT INTO users
                 (organization_id, role_id, employee_code, full_name, email, mobile_number, city, password_hash, status, is_demo)
                 VALUES
                 (:org_id, :role_id, :ecode, :name, :email, :mobile, :city, :phash, "ACTIVE", :is_demo)'
            );
            $stmt->execute([
                ':org_id' => $ctx['organization_id'],
                ':role_id' => $roleId,
                ':ecode' => $employeeCode,
                ':name' => $fullName,
                ':email' => $email,
                ':mobile' => $mobile,
                ':city' => $city !== '' ? $city : null,
                ':phash' => password_hash($password, PASSWORD_DEFAULT),
                ':is_demo' => (int)$ctx['org_is_demo'],
            ]);
            $userId = (int)$pdo->lastInsertId();

            $pdo->prepare(
                'INSERT INTO executive_capacity_settings (organization_id, user_id, max_active_cases, max_active_pos, allocation_weight, updated_by)
                 VALUES (:org_id, :uid, :mc, :mp, :wt, :uby)'
            )->execute([
                ':org_id' => $ctx['organization_id'],
                ':uid' => $userId,
                ':mc' => $maxCases,
                ':mp' => $maxPos,
                ':wt' => $weight,
                ':uby' => $ctx['user_id'],
            ]);

            if ($clientIds !== []) {
                $validClients = $pdo->prepare(
                    'SELECT id FROM clients WHERE organization_id = :org_id AND id IN (' . implode(',', $clientIds) . ')'
                );
                $validClients->execute([':org_id' => $ctx['organization_id']]);
                $insPerm = $pdo->prepare(
                    'INSERT INTO user_client_permissions (organization_id, user_id, client_id, can_view, can_work, granted_by)
                     VALUES (:org_id, :uid, :cid, 1, 1, :gby)'
                );
                foreach ($validClients->fetchAll() as $vc) {
                    $insPerm->execute([
                        ':org_id' => $ctx['organization_id'],
                        ':uid' => $userId,
                        ':cid' => (int)$vc['id'],
                        ':gby' => $ctx['user_id'],
                    ]);
                }
            }

            $after = [
                'id' => $userId,
                'employee_code' => $employeeCode,
                'full_name' => $fullName,
                'email' => $email,
                'mobile_number' => $mobile,
                'city' => $city ?: null,
                'role' => $role,
                'status' => 'ACTIVE',
                'max_active_cases' => $maxCases,
                'max_active_pos' => $maxPos,
                'allocation_weight' => $weight,
                'client_ids' => $clientIds,
            ];

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                null,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'USER_CREATED',
                'user',
                $userId,
                null,
                $after
            );

            Http::storeIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/users', $idemKey, $body, 201, ['ok' => true, 'data' => $after]);
            $pdo->commit();
            Http::success($after, null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function update(PDO $pdo, int $targetUserId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare(
                'SELECT u.*, r.code AS role FROM users u INNER JOIN roles r ON r.id = u.role_id
                 WHERE u.id = :id AND u.organization_id = :org_id FOR UPDATE'
            );
            $stmt->execute([':id' => $targetUserId, ':org_id' => $ctx['organization_id']]);
            $before = $stmt->fetch();
            if (!$before) {
                $pdo->rollBack();
                Http::error(404, 'USER_NOT_FOUND', 'Employee record not found.');
            }

            $fullName = array_key_exists('full_name', $body) ? trim((string)$body['full_name']) : (string)$before['full_name'];
            $mobile = array_key_exists('mobile_number', $body) ? (preg_replace('/\D+/', '', (string)$body['mobile_number']) ?? '') : (string)$before['mobile_number'];
            $city = array_key_exists('city', $body) ? trim((string)$body['city']) : (string)($before['city'] ?? '');
            $role = array_key_exists('role', $body) ? strtoupper(trim((string)$body['role'])) : (string)$before['role'];

            if ($fullName === '' || strlen($mobile) !== 10 || !in_array($role, ['MANAGEMENT', 'EMPLOYEE'], true)) {
                $pdo->rollBack();
                Http::error(422, 'VALIDATION_ERROR', 'Valid full_name, 10-digit mobile_number, and role (MANAGEMENT or EMPLOYEE) are required.');
            }

            $roleId = (int)$pdo->query("SELECT id FROM roles WHERE code = " . $pdo->quote($role) . " LIMIT 1")->fetchColumn();
            $pdo->prepare(
                'UPDATE users SET full_name = :name, mobile_number = :mobile, city = :city, role_id = :rid
                 WHERE id = :id AND organization_id = :org_id'
            )->execute([
                ':name' => $fullName,
                ':mobile' => $mobile,
                ':city' => $city !== '' ? $city : null,
                ':rid' => $roleId,
                ':id' => $targetUserId,
                ':org_id' => $ctx['organization_id'],
            ]);

            if (isset($body['max_active_cases']) || isset($body['max_active_pos']) || isset($body['allocation_weight'])) {
                $pdo->prepare(
                    'INSERT INTO executive_capacity_settings (organization_id, user_id, max_active_cases, max_active_pos, allocation_weight, updated_by)
                     VALUES (:org_id, :uid, :mc, :mp, :wt, :uby)
                     ON DUPLICATE KEY UPDATE
                       max_active_cases = VALUES(max_active_cases),
                       max_active_pos = VALUES(max_active_pos),
                       allocation_weight = VALUES(allocation_weight),
                       updated_by = VALUES(updated_by)'
                )->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':uid' => $targetUserId,
                    ':mc' => (int)($body['max_active_cases'] ?? 100),
                    ':mp' => (string)($body['max_active_pos'] ?? '50000000.00'),
                    ':wt' => (string)($body['allocation_weight'] ?? '1.0000'),
                    ':uby' => $ctx['user_id'],
                ]);
            }

            if (array_key_exists('client_ids', $body) && is_array($body['client_ids'])) {
                $pdo->prepare('DELETE FROM user_client_permissions WHERE organization_id = :org_id AND user_id = :uid')
                    ->execute([':org_id' => $ctx['organization_id'], ':uid' => $targetUserId]);
                $clientIds = array_map('intval', $body['client_ids']);
                if ($clientIds !== []) {
                    $validClients = $pdo->prepare(
                        'SELECT id FROM clients WHERE organization_id = :org_id AND id IN (' . implode(',', $clientIds) . ')'
                    );
                    $validClients->execute([':org_id' => $ctx['organization_id']]);
                    $insPerm = $pdo->prepare(
                        'INSERT INTO user_client_permissions (organization_id, user_id, client_id, can_view, can_work, granted_by)
                         VALUES (:org_id, :uid, :cid, 1, 1, :gby)'
                    );
                    foreach ($validClients->fetchAll() as $vc) {
                        $insPerm->execute([
                            ':org_id' => $ctx['organization_id'],
                            ':uid' => $targetUserId,
                            ':cid' => (int)$vc['id'],
                            ':gby' => $ctx['user_id'],
                        ]);
                    }
                }
            }

            $after = [
                'id' => $targetUserId,
                'full_name' => $fullName,
                'mobile_number' => $mobile,
                'city' => $city ?: null,
                'role' => $role,
            ];

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                null,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'USER_UPDATED',
                'user',
                $targetUserId,
                ['full_name' => $before['full_name'], 'role' => $before['role'], 'city' => $before['city']],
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

    public static function deactivate(PDO $pdo, int $targetUserId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        if ($targetUserId === (int)$ctx['user_id']) {
            Http::error(422, 'CANNOT_DEACTIVATE_SELF', 'You cannot deactivate your own active session account.');
        }

        $handling = strtoupper(trim((string)($body['active_cases_handling'] ?? '')));
        $targetOwnerId = isset($body['reassign_to_user_id']) ? (int)$body['reassign_to_user_id'] : null;

        $pdo->beginTransaction();
        try {
            $uStmt = $pdo->prepare('SELECT * FROM users WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $uStmt->execute([':id' => $targetUserId, ':org_id' => $ctx['organization_id']]);
            $targetUser = $uStmt->fetch();
            if (!$targetUser) {
                $pdo->rollBack();
                Http::error(404, 'USER_NOT_FOUND', 'User not found.');
            }

            $cStmt = $pdo->prepare(
                "SELECT id, client_id FROM cases
                 WHERE organization_id = :org_id AND current_owner_id = :uid
                   AND case_status IN ('ACTIVE','RELEASE_REQUESTED')
                 ORDER BY id ASC
                 FOR UPDATE"
            );
            $cStmt->execute([':org_id' => $ctx['organization_id'], ':uid' => $targetUserId]);
            $activeCases = $cStmt->fetchAll();

            if ($activeCases !== []) {
                if (!in_array($handling, ['REASSIGN', 'RELEASE_TO_POOL'], true)) {
                    $pdo->rollBack();
                    Http::error(
                        409,
                        'ACTIVE_CASES_REQUIRE_HANDLING',
                        'This employee holds active cases. Choose REASSIGN or RELEASE_TO_POOL before deactivating.'
                    );
                }

                if ($handling === 'REASSIGN') {
                    if (!$targetOwnerId || $targetOwnerId === $targetUserId) {
                        $pdo->rollBack();
                        Http::error(422, 'INVALID_REASSIGN_TARGET', 'Select a valid active employee to receive these cases.');
                    }
                    $newOwnerStmt = $pdo->prepare(
                        'SELECT id FROM users WHERE id = :id AND organization_id = :org_id AND status = "ACTIVE" LIMIT 1'
                    );
                    $newOwnerStmt->execute([':id' => $targetOwnerId, ':org_id' => $ctx['organization_id']]);
                    if (!$newOwnerStmt->fetch()) {
                        $pdo->rollBack();
                        Http::error(422, 'INACTIVE_EXECUTIVE', 'Target executive is not active.');
                    }
                }

                $nowUtc = gmdate('Y-m-d H:i:s.u');
                $closeHist = $pdo->prepare(
                    'UPDATE case_ownership_history SET released_at = :now_utc WHERE case_id = :cid AND released_at IS NULL'
                );
                $openHist = $pdo->prepare(
                    'INSERT INTO case_ownership_history
                     (organization_id, client_id, case_id, owner_id, assigned_at, assignment_type, assigned_by)
                     VALUES (:org_id, :client_id, :case_id, :owner_id, :now_utc, "MANAGEMENT_REASSIGN", :by_uid)'
                );
                $updCase = $pdo->prepare(
                    'UPDATE cases SET current_owner_id = :owner_id, case_status = :status, row_version = row_version + 1 WHERE id = :id'
                );

                foreach ($activeCases as $ac) {
                    $closeHist->execute([':now_utc' => $nowUtc, ':cid' => $ac['id']]);
                    if ($handling === 'REASSIGN') {
                        $openHist->execute([
                            ':org_id' => $ctx['organization_id'],
                            ':client_id' => $ac['client_id'],
                            ':case_id' => $ac['id'],
                            ':owner_id' => $targetOwnerId,
                            ':now_utc' => $nowUtc,
                            ':by_uid' => $ctx['user_id'],
                        ]);
                        $updCase->execute([':owner_id' => $targetOwnerId, ':status' => 'ACTIVE', ':id' => $ac['id']]);
                    } else {
                        $updCase->execute([':owner_id' => null, ':status' => 'READY_TO_ASSIGN', ':id' => $ac['id']]);
                    }
                }
            }

            $pdo->prepare('UPDATE users SET status = "INACTIVE" WHERE id = :id AND organization_id = :org_id')
                ->execute([':id' => $targetUserId, ':org_id' => $ctx['organization_id']]);
            $pdo->prepare('UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP(6) WHERE user_id = :id AND revoked_at IS NULL')
                ->execute([':id' => $targetUserId]);

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                null,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'USER_DEACTIVATED',
                'user',
                $targetUserId,
                ['status' => $targetUser['status'], 'active_cases_count' => count($activeCases)],
                ['status' => 'INACTIVE', 'handling' => $handling ?: 'NONE', 'reassign_to_user_id' => $targetOwnerId]
            );

            $pdo->commit();
            Http::success([
                'id' => $targetUserId,
                'status' => 'INACTIVE',
                'cases_processed' => count($activeCases),
            ]);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function activate(PDO $pdo, int $targetUserId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT status FROM users WHERE id = :id AND organization_id = :org_id FOR UPDATE');
            $stmt->execute([':id' => $targetUserId, ':org_id' => $ctx['organization_id']]);
            $before = $stmt->fetch();
            if (!$before) {
                $pdo->rollBack();
                Http::error(404, 'USER_NOT_FOUND', 'User not found.');
            }

            $pdo->prepare('UPDATE users SET status = "ACTIVE" WHERE id = :id AND organization_id = :org_id')
                ->execute([':id' => $targetUserId, ':org_id' => $ctx['organization_id']]);

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                null,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'USER_ACTIVATED',
                'user',
                $targetUserId,
                ['status' => $before['status']],
                ['status' => 'ACTIVE']
            );

            $pdo->commit();
            Http::success(['id' => $targetUserId, 'status' => 'ACTIVE']);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }
}
