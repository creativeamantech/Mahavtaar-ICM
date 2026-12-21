<?php
declare(strict_types=1);

namespace Mahavtaar\Services;

use Mahavtaar\Support\Http;
use PDO;

final class AuditService
{
    public static function log(
        PDO $pdo,
        int $organizationId,
        ?int $clientId,
        ?int $userId,
        string $roleCode,
        string $action,
        string $entityType,
        string|int|null $entityId,
        mixed $before = null,
        mixed $after = null
    ): void {
        $stmt = $pdo->prepare(
            'INSERT INTO audit_logs
             (organization_id, client_id, user_id, role_code, action, entity_type, entity_id, before_json, after_json, ip_address, request_id)
             VALUES
             (:org_id, :client_id, :user_id, :role_code, :action, :entity_type, :entity_id, :before_json, :after_json, :ip, :request_id)'
        );
        $stmt->execute([
            ':org_id' => $organizationId,
            ':client_id' => $clientId,
            ':user_id' => $userId,
            ':role_code' => in_array($roleCode, ['MANAGEMENT', 'EMPLOYEE', 'SYSTEM'], true) ? $roleCode : 'SYSTEM',
            ':action' => $action,
            ':entity_type' => $entityType,
            ':entity_id' => $entityId !== null ? (string)$entityId : null,
            ':before_json' => $before !== null ? json_encode($before, JSON_UNESCAPED_UNICODE) : null,
            ':after_json' => $after !== null ? json_encode($after, JSON_UNESCAPED_UNICODE) : null,
            ':ip' => Http::clientIp(),
            ':request_id' => Http::requestId(),
        ]);
    }
}
