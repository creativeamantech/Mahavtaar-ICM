<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AllocationEngine;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Support\Http;
use PDO;

final class AllocationStrategiesController
{
    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        AuthMiddleware::requireManagement($ctx);

        $stmt = $pdo->prepare(
            'SELECT s.*, u.full_name AS created_by_name
             FROM allocation_strategies s
             INNER JOIN users u ON u.id = s.created_by
             WHERE s.organization_id = :org_id
             ORDER BY s.is_demo ASC, s.created_at DESC'
        );
        $stmt->execute([':org_id' => $ctx['organization_id']]);
        $rows = $stmt->fetchAll();
        foreach ($rows as &$r) {
            $r['config'] = json_decode((string)$r['config_json'], true) ?: [];
            $r['filters'] = $r['filters_json'] ? (json_decode((string)$r['filters_json'], true) ?: null) : null;
            unset($r['config_json'], $r['filters_json']);
        }
        unset($r);
        Http::success($rows);
    }

    public static function create(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $name = trim((string)($body['name'] ?? ''));
        $method = strtoupper(trim((string)($body['method_code'] ?? '')));
        $config = is_array($body['config'] ?? null) ? $body['config'] : [];
        $filters = is_array($body['filters'] ?? null) ? $body['filters'] : null;

        if ($name === '' || !in_array($method, AllocationEngine::VALID_METHODS, true)) {
            Http::error(422, 'VALIDATION_ERROR', 'Strategy name and valid method_code are required.');
        }

        $ins = $pdo->prepare(
            'INSERT INTO allocation_strategies (organization_id, name, description, method_code, config_json, filters_json, is_shared, is_demo, created_by)
             VALUES (:org_id, :name, :desc, :mc, :cfg, :flt, :sh, 0, :uid)'
        );
        $ins->execute([
            ':org_id' => $ctx['organization_id'],
            ':name' => mb_substr($name, 0, 150),
            ':desc' => isset($body['description']) ? mb_substr(trim((string)$body['description']), 0, 255) : null,
            ':mc' => $method,
            ':cfg' => json_encode($config, JSON_UNESCAPED_UNICODE),
            ':flt' => $filters ? json_encode($filters, JSON_UNESCAPED_UNICODE) : null,
            ':sh' => !empty($body['is_shared']) ? 1 : 0,
            ':uid' => $ctx['user_id'],
        ]);
        $sid = (int)$pdo->lastInsertId();

        AuditService::log($pdo, (int)$ctx['organization_id'], null, (int)$ctx['user_id'], (string)$ctx['role_code'], 'ALLOCATION_STRATEGY_SAVED', 'allocation_strategy', $sid, null, ['name' => $name, 'method_code' => $method]);

        Http::success(['id' => $sid, 'name' => $name, 'method_code' => $method, 'config' => $config], null, 201);
    }

    public static function remove(PDO $pdo, int $strategyId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);

        $stmt = $pdo->prepare('DELETE FROM allocation_strategies WHERE id = :id AND organization_id = :org_id');
        $stmt->execute([':id' => $strategyId, ':org_id' => $ctx['organization_id']]);
        if ($stmt->rowCount() === 0) {
            Http::error(404, 'STRATEGY_NOT_FOUND', 'Saved allocation strategy not found.');
        }
        Http::success(['deleted' => true]);
    }
}
