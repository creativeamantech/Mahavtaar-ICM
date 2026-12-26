<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Support\Http;
use PDO;

final class SearchController
{
    public static function globalSearch(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $q = trim((string)($_GET['q'] ?? ''));

        $cases = [];
        $clients = [];
        $users = [];

        if ($q !== '') {
            $like = '%' . $q . '%';
            $clientScope = '';
            $caseScope = '';
            if ($ctx['role_code'] !== 'MANAGEMENT') {
                $ids = $ctx['authorized_client_ids'] ? implode(',', array_map('intval', $ctx['authorized_client_ids'])) : '0';
                $clientScope = " AND id IN ($ids)";
                $caseScope = " AND c.client_id IN ($ids) AND c.current_owner_id = " . (int)$ctx['user_id'];
            }

            $caStmt = $pdo->prepare(
                "SELECT c.id, c.agreement_id, c.customer_name, c.mobile_number, c.city, c.bucket, c.principal_outstanding, c.case_status
                 FROM cases c
                 WHERE c.organization_id = :org_id $caseScope
                   AND (c.agreement_id LIKE :q OR c.customer_name LIKE :q OR RIGHT(COALESCE(c.mobile_number, ''), 4) LIKE :q)
                 ORDER BY c.principal_outstanding DESC LIMIT 6"
            );
            $caStmt->execute([':org_id' => $ctx['organization_id'], ':q' => $like]);
            $cases = $caStmt->fetchAll();
            foreach ($cases as &$caseRow) {
                $caseRow['mobile_number'] = WorkActivityController::maskPhone($caseRow['mobile_number'] ?? null) ?? '';
            }
            unset($caseRow);

            $cStmt = $pdo->prepare(
                "SELECT id, name, code, status FROM clients
                 WHERE organization_id = :org_id $clientScope AND (name LIKE :q OR code LIKE :q)
                 ORDER BY name ASC LIMIT 5"
            );
            $cStmt->execute([':org_id' => $ctx['organization_id'], ':q' => $like]);
            $clients = $cStmt->fetchAll();

            if ($ctx['role_code'] === 'MANAGEMENT') {
                $uStmt = $pdo->prepare(
                    'SELECT u.id, u.full_name, u.employee_code, u.city, r.code AS role, u.status
                     FROM users u INNER JOIN roles r ON r.id = u.role_id
                     WHERE u.organization_id = :org_id AND (u.full_name LIKE :q OR u.employee_code LIKE :q OR u.mobile_number LIKE :q)
                     ORDER BY u.full_name ASC LIMIT 5'
                );
                $uStmt->execute([':org_id' => $ctx['organization_id'], ':q' => $like]);
                $users = $uStmt->fetchAll();
            }
        }

        Http::success([
            'cases' => $cases,
            'clients' => $clients,
            'users' => $users,
        ]);
    }
}
