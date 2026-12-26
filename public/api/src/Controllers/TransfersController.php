<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Support\Http;
use PDO;

final class TransfersController
{
    public static function recipients(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $stmt = $pdo->prepare(
            "SELECT u.id, u.employee_code, u.full_name, u.city, u.role
             FROM users u
             WHERE u.organization_id = :org_id
               AND u.status = 'ACTIVE'
               AND u.role = 'EMPLOYEE'
               AND u.id <> :self_id
             ORDER BY u.full_name ASC"
        );
        $stmt->execute([':org_id' => $ctx['organization_id'], ':self_id' => $ctx['user_id']]);
        $users = $stmt->fetchAll();

        $ucpStmt = $pdo->prepare('SELECT user_id, client_id FROM user_client_permissions WHERE organization_id = :org_id AND can_work = 1');
        $ucpStmt->execute([':org_id' => $ctx['organization_id']]);
        $clientMap = [];
        foreach ($ucpStmt->fetchAll() as $r) {
            $clientMap[(int)$r['user_id']][] = (int)$r['client_id'];
        }

        foreach ($users as &$u) {
            $u['id'] = (int)$u['id'];
            $u['authorized_client_ids'] = $clientMap[$u['id']] ?? [];
        }
        Http::success($users);
    }

    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        [$page, $perPage, $offset] = Http::pagination();

        $scope = strtolower(trim((string)($_GET['scope'] ?? ($ctx['role_code'] === 'MANAGEMENT' ? 'all' : 'incoming'))));
        $status = strtoupper(trim((string)($_GET['status'] ?? '')));
        $caseId = (int)($_GET['case_id'] ?? 0);

        $where = ['tr.organization_id = :org_id'];
        $params = [':org_id' => (int)$ctx['organization_id']];

        if ($ctx['role_code'] !== 'MANAGEMENT') {
            if ($scope === 'incoming') {
                $where[] = 'tr.receiving_user_id = :uid';
                $params[':uid'] = (int)$ctx['user_id'];
            } elseif ($scope === 'outgoing') {
                $where[] = 'tr.requesting_user_id = :uid';
                $params[':uid'] = (int)$ctx['user_id'];
            } else {
                $where[] = '(tr.receiving_user_id = :uid1 OR tr.requesting_user_id = :uid2)';
                $params[':uid1'] = (int)$ctx['user_id'];
                $params[':uid2'] = (int)$ctx['user_id'];
            }
        } else {
            if ($scope === 'incoming') {
                $where[] = 'tr.receiving_user_id = :uid';
                $params[':uid'] = (int)$ctx['user_id'];
            } elseif ($scope === 'outgoing') {
                $where[] = 'tr.requesting_user_id = :uid';
                $params[':uid'] = (int)$ctx['user_id'];
            }
        }

        if (in_array($status, ['PENDING_RECIPIENT', 'PENDING_MANAGEMENT', 'ACCEPTED', 'APPROVED', 'REJECTED', 'CANCELLED'], true)) {
            $where[] = 'tr.status = :status';
            $params[':status'] = $status;
        }
        if ($caseId > 0) {
            $where[] = 'EXISTS (SELECT 1 FROM transfer_request_items tri2 WHERE tri2.transfer_request_id = tr.id AND tri2.case_id = :case_id)';
            $params[':case_id'] = $caseId;
        }

        $whereSql = implode(' AND ', $where);

        $cntStmt = $pdo->prepare("SELECT COUNT(*) FROM transfer_requests tr WHERE {$whereSql}");
        $cntStmt->execute($params);
        $total = (int)$cntStmt->fetchColumn();

        $sql = "SELECT tr.*,
                       u_req.full_name AS requesting_user_name, u_req.employee_code AS requesting_user_code,
                       u_rec.full_name AS receiving_user_name, u_rec.employee_code AS receiving_user_code,
                       u_mgmt.full_name AS management_decision_by_name
                FROM transfer_requests tr
                INNER JOIN users u_req ON u_req.id = tr.requesting_user_id
                INNER JOIN users u_rec ON u_rec.id = tr.receiving_user_id
                LEFT JOIN users u_mgmt ON u_mgmt.id = tr.management_decision_by
                WHERE {$whereSql}
                ORDER BY tr.created_at DESC
                LIMIT :limit OFFSET :offset";
        $stmt = $pdo->prepare($sql);
        foreach ($params as $k => $v) {
            $stmt->bindValue($k, $v);
        }
        $stmt->bindValue(':limit', $perPage, PDO::PARAM_INT);
        $stmt->bindValue(':offset', $offset, PDO::PARAM_INT);
        $stmt->execute();
        $rows = $stmt->fetchAll();

        if ($rows !== []) {
            $reqIds = array_map(static fn(array $r) => (int)$r['id'], $rows);
            $ph = implode(',', array_fill(0, count($reqIds), '?'));
            $iStmt = $pdo->prepare(
                "SELECT tri.*, c.customer_name, c.city, c.bucket, c.principal_outstanding, cl.name AS client_name
                 FROM transfer_request_items tri
                 INNER JOIN cases c ON c.id = tri.case_id
                 INNER JOIN clients cl ON cl.id = tri.client_id
                 WHERE tri.transfer_request_id IN ({$ph})
                 ORDER BY tri.id ASC"
            );
            $iStmt->execute($reqIds);
            $byReq = [];
            foreach ($iStmt->fetchAll() as $it) {
                $byReq[(int)$it['transfer_request_id']][] = $it;
            }
            foreach ($rows as &$r) {
                $r['requires_management_approval'] = (bool)$r['requires_management_approval'];
                $r['items'] = $byReq[(int)$r['id']] ?? [];
            }
        }

        Http::success($rows, ['page' => $page, 'per_page' => $perPage, 'total' => $total]);
    }

    public static function create(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();
        $idemKey = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/transfers', $body);

        $receivingUserId = (int)($body['receiving_user_id'] ?? 0);
        $reason = trim((string)($body['reason'] ?? ''));
        $caseIds = [];
        if (isset($body['case_ids']) && is_array($body['case_ids'])) {
            foreach ($body['case_ids'] as $cid) {
                $v = (int)$cid;
                if ($v > 0) $caseIds[$v] = $v;
            }
        }
        $caseIds = array_values($caseIds);

        $fields = [];
        if ($receivingUserId <= 0 || $receivingUserId === (int)$ctx['user_id']) {
            $fields['receiving_user_id'] = 'Select a valid receiving colleague.';
        }
        if ($caseIds === []) {
            $fields['case_ids'] = 'Select at least one active case to transfer.';
        }
        if ($reason === '') {
            $fields['reason'] = 'Transfer reason is mandatory.';
        }
        if ($fields !== []) {
            Http::error(422, 'VALIDATION_ERROR', 'Please complete all transfer details.', $fields);
        }

        $recStmt = $pdo->prepare(
            "SELECT u.id, r.code AS role_code, u.status
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             WHERE u.id = :id AND u.organization_id = :org_id LIMIT 1"
        );
        $recStmt->execute([':id' => $receivingUserId, ':org_id' => $ctx['organization_id']]);
        $recipient = $recStmt->fetch();
        if (!$recipient || $recipient['status'] !== 'ACTIVE' || $recipient['role_code'] !== 'EMPLOYEE') {
            Http::error(422, 'INVALID_RECIPIENT', 'Receiving employee must be an ACTIVE EMPLOYEE in your organization.');
        }

        $ucpStmt = $pdo->prepare('SELECT client_id FROM user_client_permissions WHERE user_id = :uid AND can_work = 1');
        $ucpStmt->execute([':uid' => $receivingUserId]);
        $recipientClientIds = array_map(static fn($r) => (int)$r['client_id'], $ucpStmt->fetchAll());

        sort($caseIds);
        $ph = implode(',', array_fill(0, count($caseIds), '?'));

        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare("SELECT * FROM cases WHERE organization_id = ? AND id IN ({$ph}) ORDER BY id ASC FOR UPDATE");
            $cStmt->execute(array_merge([(int)$ctx['organization_id']], $caseIds));
            $cases = $cStmt->fetchAll();

            if (count($cases) !== count($caseIds)) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'One or more selected cases were not found.');
            }

            $involvedClientIds = [];
            foreach ($cases as $c) {
                $cid = (int)$c['client_id'];
                $involvedClientIds[$cid] = $cid;
                if ((int)$c['current_owner_id'] !== (int)$ctx['user_id']) {
                    $pdo->rollBack();
                    Http::error(403, 'NOT_CASE_OWNER', "Agreement {$c['agreement_id']} is not assigned to you.");
                }
                if ($c['case_status'] !== 'ACTIVE' || (bool)$c['is_locked'] || $c['settlement_status'] === 'CONFIRMED_SETTLED') {
                    $pdo->rollBack();
                    Http::error(409, 'CASE_INELIGIBLE_FOR_TRANSFER', "Agreement {$c['agreement_id']} is locked, settled, or not ACTIVE.");
                }
                if (!in_array($cid, $recipientClientIds, true)) {
                    $pdo->rollBack();
                    Http::error(422, 'RECIPIENT_CLIENT_UNAUTHORIZED', "Receiving employee does not have client authorization for Agreement {$c['agreement_id']}.");
                }
            }

            // Determine whether any involved client requires management approval (Section 32.3)
            $clPh = implode(',', array_fill(0, count($involvedClientIds), '?'));
            $csStmt = $pdo->prepare(
                "SELECT MAX(transfer_requires_management_approval) FROM client_settings WHERE organization_id = ? AND client_id IN ({$clPh})"
            );
            $csStmt->execute(array_merge([(int)$ctx['organization_id']], array_values($involvedClientIds)));
            $requiresMgmt = (bool)$csStmt->fetchColumn();

            $insTr = $pdo->prepare(
                "INSERT INTO transfer_requests (organization_id, requesting_user_id, receiving_user_id, reason, status, requires_management_approval)
                 VALUES (:org_id, :req_by, :rec_by, :reason, 'PENDING_RECIPIENT', :req_mgmt)"
            );
            $insTr->execute([
                ':org_id' => $ctx['organization_id'],
                ':req_by' => $ctx['user_id'],
                ':rec_by' => $receivingUserId,
                ':reason' => $reason,
                ':req_mgmt' => $requiresMgmt ? 1 : 0,
            ]);
            $trId = (int)$pdo->lastInsertId();

            $insItem = $pdo->prepare(
                "INSERT INTO transfer_request_items (transfer_request_id, organization_id, client_id, case_id, agreement_id, case_row_version, item_status)
                 VALUES (:tr_id, :org_id, :cid, :case_id, :aid, :rv, 'PENDING')"
            );
            foreach ($cases as $c) {
                $insItem->execute([
                    ':tr_id' => $trId,
                    ':org_id' => $ctx['organization_id'],
                    ':cid' => $c['client_id'],
                    ':case_id' => $c['id'],
                    ':aid' => $c['agreement_id'],
                    ':rv' => $c['row_version'],
                ]);
            }

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                (int)($cases[0]['client_id'] ?? 0) ?: null,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'TRANSFER_REQUEST_CREATED',
                'transfer_request',
                (string)$trId,
                null,
                [
                    'receiving_user_id' => $receivingUserId,
                    'case_count' => count($cases),
                    'requires_management_approval' => $requiresMgmt,
                ]
            );

            $pdo->prepare(
                "INSERT INTO notifications (organization_id, user_id, category, title, body, link_route)
                 VALUES (:org_id, :uid, 'TRANSFER_REQUEST_INCOMING', :title, :body, '/transfers')"
            )->execute([
                ':org_id' => $ctx['organization_id'],
                ':uid' => $receivingUserId,
                ':title' => "New Peer Transfer #{$trId} (" . count($cases) . " Cases)",
                ':body' => "A colleague requested to transfer " . count($cases) . " case(s) to you. Review on Transfers page.",
            ]);

            $pdo->commit();
            $payload = ['id' => $trId, 'status' => 'PENDING_RECIPIENT', 'requires_management_approval' => $requiresMgmt, 'cases_count' => count($cases)];
            Http::storeIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/transfers', $idemKey, $body, 201, ['ok' => true, 'data' => $payload]);
            Http::success($payload, null, 201);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    private static function executeAtomicBatchTransferInTx(PDO $pdo, array $ctx, array $tr, string $assignmentType, string $finalStatus): array
    {
        $iStmt = $pdo->prepare('SELECT * FROM transfer_request_items WHERE transfer_request_id = :tr_id ORDER BY case_id ASC FOR UPDATE');
        $iStmt->execute([':tr_id' => $tr['id']]);
        $items = $iStmt->fetchAll();

        if ($items === []) {
            Http::error(422, 'EMPTY_TRANSFER_BATCH', 'No cases found in transfer batch.');
        }

        $caseIds = array_map(static fn($it) => (int)$it['case_id'], $items);
        $ph = implode(',', array_fill(0, count($caseIds), '?'));
        $cStmt = $pdo->prepare("SELECT * FROM cases WHERE organization_id = ? AND id IN ({$ph}) ORDER BY id ASC FOR UPDATE");
        $cStmt->execute(array_merge([(int)$ctx['organization_id']], $caseIds));
        $casesById = [];
        foreach ($cStmt->fetchAll() as $c) {
            $casesById[(int)$c['id']] = $c;
        }

        $ineligible = [];
        foreach ($items as $it) {
            $c = $casesById[(int)$it['case_id']] ?? null;
            if (!$c) {
                $ineligible[] = $it['agreement_id'] . ' (missing)';
                continue;
            }
            if ((int)$c['current_owner_id'] !== (int)$tr['requesting_user_id']) {
                $ineligible[] = $it['agreement_id'] . ' (ownership changed)';
            } elseif ($c['case_status'] !== 'ACTIVE') {
                $ineligible[] = $it['agreement_id'] . " (status {$c['case_status']})";
            } elseif ((bool)$c['is_locked'] || $c['settlement_status'] === 'CONFIRMED_SETTLED') {
                $ineligible[] = $it['agreement_id'] . ' (locked or settled)';
            }
        }

        if ($ineligible !== []) {
            Http::error(
                409,
                'TRANSFER_ITEMS_INELIGIBLE',
                'Atomic batch transfer failed because one or more cases are no longer eligible. Resubmit without the listed agreements.',
                ['ineligible_agreements' => implode(', ', $ineligible)]
            );
        }

        $closeOh = $pdo->prepare('UPDATE case_ownership_history SET released_at = UTC_TIMESTAMP(6), transfer_reference = :tr_id WHERE case_id = :cid AND released_at IS NULL');
        $openOh = $pdo->prepare(
            'INSERT INTO case_ownership_history (organization_id, client_id, case_id, owner_id, assigned_at, released_at, assignment_type, assigned_by, transfer_reference)
             VALUES (:org_id, :client_id, :case_id, :owner_id, UTC_TIMESTAMP(6), NULL, :atype, :assigned_by, :tr_id)'
        );
        $updCase = $pdo->prepare('UPDATE cases SET current_owner_id = :owner_id, row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :cid');

        foreach ($items as $it) {
            $c = $casesById[(int)$it['case_id']];
            $closeOh->execute([':tr_id' => $tr['id'], ':cid' => $c['id']]);
            $openOh->execute([
                ':org_id' => $ctx['organization_id'],
                ':client_id' => $c['client_id'],
                ':case_id' => $c['id'],
                ':owner_id' => $tr['receiving_user_id'],
                ':atype' => $assignmentType,
                ':assigned_by' => $ctx['user_id'],
                ':tr_id' => $tr['id'],
            ]);
            $updCase->execute([':owner_id' => $tr['receiving_user_id'], ':cid' => $c['id']]);
        }

        $pdo->prepare("UPDATE transfer_request_items SET item_status = 'TRANSFERRED' WHERE transfer_request_id = :tr_id")
            ->execute([':tr_id' => $tr['id']]);

        return $caseIds;
    }

    public static function accept(PDO $pdo, int $transferId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();
        $reason = trim((string)($body['reason'] ?? 'Accepted by receiving executive.'));

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM transfer_requests WHERE id = :id AND organization_id = :org_id LIMIT 1 FOR UPDATE');
            $stmt->execute([':id' => $transferId, ':org_id' => $ctx['organization_id']]);
            $tr = $stmt->fetch();
            if (!$tr) {
                $pdo->rollBack();
                Http::error(404, 'TRANSFER_NOT_FOUND', 'Transfer request not found.');
            }
            if ((int)$tr['receiving_user_id'] !== (int)$ctx['user_id']) {
                $pdo->rollBack();
                Http::error(403, 'FORBIDDEN_ROLE', 'Only the designated receiving employee can accept this transfer.');
            }
            if ($tr['status'] !== 'PENDING_RECIPIENT') {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', "Transfer request is in status {$tr['status']}.");
            }

            if ((bool)$tr['requires_management_approval']) {
                $pdo->prepare(
                    "UPDATE transfer_requests
                     SET status = 'PENDING_MANAGEMENT', recipient_decision_reason = :reason, recipient_decided_at = UTC_TIMESTAMP(6)
                     WHERE id = :id"
                )->execute([':reason' => $reason, ':id' => $transferId]);

                AuditService::log(
                    $pdo,
                    (int)$ctx['organization_id'],
                    null,
                    (int)$ctx['user_id'],
                    (string)$ctx['role_code'],
                    'TRANSFER_RECIPIENT_ACCEPTED_PENDING_MGMT',
                    'transfer_request',
                    (string)$transferId,
                    ['status' => 'PENDING_RECIPIENT'],
                    ['status' => 'PENDING_MANAGEMENT']
                );
                $nIns = $pdo->prepare("INSERT INTO notifications (organization_id, user_id, category, title, body, link_route) VALUES (:org_id, :uid, :cat, :title, :body, '/transfers')");
                $nIns->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':uid' => $tr['requesting_user_id'],
                    ':cat' => 'TRANSFER_PENDING_MGMT',
                    ':title' => "Transfer #{$transferId} Accepted — Awaiting Mgmt Sign-Off",
                    ':body' => "Recipient accepted Transfer #{$transferId}. Waiting for Management approval.",
                ]);
                $mStmt = $pdo->prepare("SELECT u.id FROM users u INNER JOIN roles r ON r.id = u.role_id WHERE u.organization_id = :org_id AND r.code = 'MANAGEMENT' AND u.status = 'ACTIVE'");
                $mStmt->execute([':org_id' => $ctx['organization_id']]);
                foreach ($mStmt->fetchAll(\PDO::FETCH_COLUMN) as $mid) {
                    $nIns->execute([
                        ':org_id' => $ctx['organization_id'],
                        ':uid' => (int)$mid,
                        ':cat' => 'TRANSFER_APPROVAL_NEEDED',
                        ':title' => "Peer Transfer #{$transferId} Needs Mgmt Approval",
                        ':body' => "Both executives agreed on Transfer #{$transferId}. Approve to move ownership.",
                    ]);
                }
                $pdo->commit();
                Http::success(['id' => $transferId, 'status' => 'PENDING_MANAGEMENT']);
            } else {
                $transferredIds = self::executeAtomicBatchTransferInTx($pdo, $ctx, $tr, 'TRANSFER_ACCEPTED', 'ACCEPTED');
                $pdo->prepare(
                    "UPDATE transfer_requests
                     SET status = 'ACCEPTED', recipient_decision_reason = :reason, recipient_decided_at = UTC_TIMESTAMP(6), final_ownership_at = UTC_TIMESTAMP(6)
                     WHERE id = :id"
                )->execute([':reason' => $reason, ':id' => $transferId]);

                AuditService::log(
                    $pdo,
                    (int)$ctx['organization_id'],
                    null,
                    (int)$ctx['user_id'],
                    (string)$ctx['role_code'],
                    'TRANSFER_ACCEPTED_OWNERSHIP_MOVED',
                    'transfer_request',
                    (string)$transferId,
                    ['status' => 'PENDING_RECIPIENT', 'owner_id' => (int)$tr['requesting_user_id']],
                    ['status' => 'ACCEPTED', 'owner_id' => (int)$tr['receiving_user_id'], 'case_ids' => $transferredIds]
                );
                $pdo->prepare("INSERT INTO notifications (organization_id, user_id, category, title, body, link_route) VALUES (:org_id, :uid, 'TRANSFER_ACCEPTED', :title, :body, '/transfers')")
                    ->execute([
                        ':org_id' => $ctx['organization_id'],
                        ':uid' => $tr['requesting_user_id'],
                        ':title' => "Transfer #{$transferId} Completed (" . count($transferredIds) . " Cases)",
                        ':body' => "Recipient accepted Transfer #{$transferId}. Ownership updated.",
                    ]);
                $pdo->commit();
                Http::success(['id' => $transferId, 'status' => 'ACCEPTED', 'transferred_count' => count($transferredIds)]);
            }
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function approveManagement(PDO $pdo, int $transferId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $reason = trim((string)($body['reason'] ?? 'Approved by management.'));

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM transfer_requests WHERE id = :id AND organization_id = :org_id LIMIT 1 FOR UPDATE');
            $stmt->execute([':id' => $transferId, ':org_id' => $ctx['organization_id']]);
            $tr = $stmt->fetch();
            if (!$tr) {
                $pdo->rollBack();
                Http::error(404, 'TRANSFER_NOT_FOUND', 'Transfer request not found.');
            }
            if ($tr['status'] !== 'PENDING_MANAGEMENT') {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', "Transfer request must be PENDING_MANAGEMENT (current: {$tr['status']}).");
            }

            $transferredIds = self::executeAtomicBatchTransferInTx($pdo, $ctx, $tr, 'TRANSFER_ACCEPTED', 'APPROVED');
            $pdo->prepare(
                "UPDATE transfer_requests
                 SET status = 'APPROVED', management_decision_by = :uid, management_decision_reason = :reason, management_decided_at = UTC_TIMESTAMP(6), final_ownership_at = UTC_TIMESTAMP(6)
                 WHERE id = :id"
            )->execute([':uid' => $ctx['user_id'], ':reason' => $reason, ':id' => $transferId]);

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                null,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'TRANSFER_MANAGEMENT_APPROVED',
                'transfer_request',
                (string)$transferId,
                ['status' => 'PENDING_MANAGEMENT', 'owner_id' => (int)$tr['requesting_user_id']],
                ['status' => 'APPROVED', 'owner_id' => (int)$tr['receiving_user_id'], 'case_ids' => $transferredIds]
            );
            $nIns = $pdo->prepare("INSERT INTO notifications (organization_id, user_id, category, title, body, link_route) VALUES (:org_id, :uid, 'TRANSFER_APPROVED', :title, :body, '/transfers')");
            foreach (array_unique([(int)$tr['requesting_user_id'], (int)$tr['receiving_user_id']]) as $uid) {
                $nIns->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':uid' => $uid,
                    ':title' => "Transfer #{$transferId} Approved by Management",
                    ':body' => "Transfer #{$transferId} (" . count($transferredIds) . " cases) approved. Ownership moved.",
                ]);
            }
            $pdo->commit();
            Http::success(['id' => $transferId, 'status' => 'APPROVED', 'transferred_count' => count($transferredIds)]);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function reject(PDO $pdo, int $transferId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $body = Http::jsonBody();
        $reason = trim((string)($body['reason'] ?? ''));

        if ($reason === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Rejection reason is mandatory.', ['reason' => 'Enter a clear reason for rejecting this transfer.']);
        }

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM transfer_requests WHERE id = :id AND organization_id = :org_id LIMIT 1 FOR UPDATE');
            $stmt->execute([':id' => $transferId, ':org_id' => $ctx['organization_id']]);
            $tr = $stmt->fetch();
            if (!$tr) {
                $pdo->rollBack();
                Http::error(404, 'TRANSFER_NOT_FOUND', 'Transfer request not found.');
            }

            if ($tr['status'] === 'PENDING_RECIPIENT') {
                if ((int)$tr['receiving_user_id'] !== (int)$ctx['user_id'] && $ctx['role_code'] !== 'MANAGEMENT') {
                    $pdo->rollBack();
                    Http::error(403, 'FORBIDDEN_ROLE', 'Only the recipient or management may reject this transfer.');
                }
                $pdo->prepare(
                    "UPDATE transfer_requests SET status = 'REJECTED', recipient_decision_reason = :reason, recipient_decided_at = UTC_TIMESTAMP(6) WHERE id = :id"
                )->execute([':reason' => $reason, ':id' => $transferId]);
            } elseif ($tr['status'] === 'PENDING_MANAGEMENT') {
                AuthMiddleware::requireManagement($ctx);
                $pdo->prepare(
                    "UPDATE transfer_requests SET status = 'REJECTED', management_decision_by = :uid, management_decision_reason = :reason, management_decided_at = UTC_TIMESTAMP(6) WHERE id = :id"
                )->execute([':uid' => $ctx['user_id'], ':reason' => $reason, ':id' => $transferId]);
            } else {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', "Cannot reject transfer from status {$tr['status']}.");
            }

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                null,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'TRANSFER_REJECTED',
                'transfer_request',
                (string)$transferId,
                ['status' => $tr['status']],
                ['status' => 'REJECTED', 'reason' => $reason]
            );
            $nIns = $pdo->prepare("INSERT INTO notifications (organization_id, user_id, category, title, body, link_route) VALUES (:org_id, :uid, 'TRANSFER_REJECTED', :title, :body, '/transfers')");
            foreach (array_unique([(int)$tr['requesting_user_id'], (int)$tr['receiving_user_id']]) as $uid) {
                if ($uid === (int)$ctx['user_id']) continue;
                $nIns->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':uid' => $uid,
                    ':title' => "Transfer #{$transferId} Rejected",
                    ':body' => "Transfer #{$transferId} rejected. Reason: {$reason}",
                ]);
            }

            $pdo->commit();
            Http::success(['id' => $transferId, 'status' => 'REJECTED']);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function cancel(PDO $pdo, int $transferId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT * FROM transfer_requests WHERE id = :id AND organization_id = :org_id LIMIT 1 FOR UPDATE');
            $stmt->execute([':id' => $transferId, ':org_id' => $ctx['organization_id']]);
            $tr = $stmt->fetch();
            if (!$tr) {
                $pdo->rollBack();
                Http::error(404, 'TRANSFER_NOT_FOUND', 'Transfer request not found.');
            }
            if ((int)$tr['requesting_user_id'] !== (int)$ctx['user_id']) {
                $pdo->rollBack();
                Http::error(403, 'FORBIDDEN_ROLE', 'Only the requesting employee may cancel this transfer.');
            }
            if (!in_array($tr['status'], ['PENDING_RECIPIENT', 'PENDING_MANAGEMENT'], true)) {
                $pdo->rollBack();
                Http::error(409, 'INVALID_STATE_TRANSITION', "Cannot cancel transfer from status {$tr['status']}.");
            }

            $pdo->prepare("UPDATE transfer_requests SET status = 'CANCELLED' WHERE id = :id")->execute([':id' => $transferId]);
            $pdo->prepare("UPDATE transfer_request_items SET item_status = 'CANCELLED' WHERE transfer_request_id = :id")->execute([':id' => $transferId]);

            AuditService::log(
                $pdo,
                (int)$ctx['organization_id'],
                null,
                (int)$ctx['user_id'],
                (string)$ctx['role_code'],
                'TRANSFER_CANCELLED',
                'transfer_request',
                (string)$transferId,
                ['status' => $tr['status']],
                ['status' => 'CANCELLED']
            );
            $pdo->prepare("INSERT INTO notifications (organization_id, user_id, category, title, body, link_route) VALUES (:org_id, :uid, 'TRANSFER_CANCELLED', :title, :body, '/transfers')")
                ->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':uid' => $tr['receiving_user_id'],
                    ':title' => "Transfer #{$transferId} Cancelled",
                    ':body' => "Sender withdrew Transfer #{$transferId}.",
                ]);

            $pdo->commit();
            Http::success(['id' => $transferId, 'status' => 'CANCELLED']);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }

    public static function directReassign(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $idemKey = Http::checkIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/transfers/direct-reassign', $body);

        $targetUserId = (int)($body['target_user_id'] ?? 0);
        $reason = trim((string)($body['reason'] ?? ''));
        $caseIds = [];
        if (isset($body['case_ids']) && is_array($body['case_ids'])) {
            foreach ($body['case_ids'] as $cid) {
                $v = (int)$cid;
                if ($v > 0) $caseIds[$v] = $v;
            }
        }
        $caseIds = array_values($caseIds);

        if ($targetUserId <= 0 || $caseIds === [] || $reason === '') {
            Http::error(422, 'VALIDATION_ERROR', 'Target executive, case_ids, and reason are required.');
        }

        $uStmt = $pdo->prepare(
            "SELECT u.id, u.status, r.code AS role_code FROM users u INNER JOIN roles r ON r.id = u.role_id WHERE u.id = :id AND u.organization_id = :org_id LIMIT 1"
        );
        $uStmt->execute([':id' => $targetUserId, ':org_id' => $ctx['organization_id']]);
        $target = $uStmt->fetch();
        if (!$target || $target['status'] !== 'ACTIVE' || !in_array($target['role_code'], ['EMPLOYEE', 'MANAGEMENT'], true)) {
            Http::error(422, 'INVALID_TARGET_EXECUTIVE', 'Target owner must be an active EMPLOYEE or MANAGEMENT user.');
        }

        $permStmt = $pdo->prepare('SELECT client_id FROM user_client_permissions WHERE organization_id = :org_id AND user_id = :uid AND can_view = 1');
        $permStmt->execute([':org_id' => $ctx['organization_id'], ':uid' => $targetUserId]);
        $targetClients = array_map('intval', $permStmt->fetchAll(\PDO::FETCH_COLUMN));

        sort($caseIds);
        $ph = implode(',', array_fill(0, count($caseIds), '?'));
        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare("SELECT * FROM cases WHERE organization_id = ? AND id IN ({$ph}) ORDER BY id ASC FOR UPDATE");
            $cStmt->execute(array_merge([(int)$ctx['organization_id']], $caseIds));
            $cases = $cStmt->fetchAll();

            if (count($cases) !== count($caseIds)) {
                $pdo->rollBack();
                Http::error(404, 'CASE_NOT_FOUND', 'One or more cases were not found.');
            }

            $insTr = $pdo->prepare(
                "INSERT INTO transfer_requests (organization_id, requesting_user_id, receiving_user_id, request_kind, reason, status, requires_management_approval, management_decision_by, management_decision_reason, management_decided_at, final_ownership_at)
                 VALUES (:org_id, :req_by, :rec_by, 'MANAGEMENT_DIRECT_REASSIGN', :reason, 'APPROVED', 0, :mgr_id, :mreason, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))"
            );
            $insTr->execute([
                ':org_id' => $ctx['organization_id'],
                ':req_by' => $ctx['user_id'],
                ':rec_by' => $targetUserId,
                ':reason' => $reason,
                ':mgr_id' => $ctx['user_id'],
                ':mreason' => $reason,
            ]);
            $trId = (int)$pdo->lastInsertId();

            $insItem = $pdo->prepare(
                "INSERT INTO transfer_request_items (transfer_request_id, organization_id, client_id, case_id, agreement_id, case_row_version, item_status)
                 VALUES (:tr_id, :org_id, :cid, :case_id, :aid, :rv, 'TRANSFERRED')"
            );
            $closeOh = $pdo->prepare('UPDATE case_ownership_history SET released_at = UTC_TIMESTAMP(6) WHERE case_id = :cid AND released_at IS NULL');
            $openOh = $pdo->prepare(
                "INSERT INTO case_ownership_history (organization_id, client_id, case_id, owner_id, assigned_at, released_at, assignment_type, assigned_by, transfer_reference)
                 VALUES (:org_id, :client_id, :case_id, :owner_id, UTC_TIMESTAMP(6), NULL, 'MANAGEMENT_REASSIGN', :assigned_by, :tr_ref)"
            );
            $updCase = $pdo->prepare("UPDATE cases SET current_owner_id = :owner_id, case_status = 'ACTIVE', row_version = row_version + 1, updated_at = UTC_TIMESTAMP(6) WHERE id = :cid");

            foreach ($cases as $c) {
                if (!in_array((int)$c['client_id'], $targetClients, true)) {
                    $pdo->rollBack();
                    Http::error(403, 'RECIPIENT_CLIENT_UNAUTHORIZED', "Target executive lacks permission for client on agreement {$c['agreement_id']}.");
                }
                if ((bool)$c['is_locked'] || $c['settlement_status'] === 'CONFIRMED_SETTLED' || $c['case_status'] === 'RELEASE_REQUESTED') {
                    $pdo->rollBack();
                    Http::error(409, 'CASE_INELIGIBLE', "Agreement {$c['agreement_id']} is locked, settled, or pending release.");
                }
                $closeOh->execute([':cid' => $c['id']]);
                $openOh->execute([
                    ':org_id' => $ctx['organization_id'],
                    ':client_id' => $c['client_id'],
                    ':case_id' => $c['id'],
                    ':owner_id' => $targetUserId,
                    ':assigned_by' => $ctx['user_id'],
                    ':tr_ref' => $trId,
                ]);
                $updCase->execute([':owner_id' => $targetUserId, ':cid' => $c['id']]);
                $insItem->execute([
                    ':tr_id' => $trId,
                    ':org_id' => $ctx['organization_id'],
                    ':cid' => $c['client_id'],
                    ':case_id' => $c['id'],
                    ':aid' => $c['agreement_id'],
                    ':rv' => $c['row_version'],
                ]);

                AuditService::log(
                    $pdo,
                    (int)$ctx['organization_id'],
                    (int)$c['client_id'],
                    (int)$ctx['user_id'],
                    (string)$ctx['role_code'],
                    'CASE_MANAGEMENT_DIRECT_REASSIGN',
                    'case',
                    (string)$c['id'],
                    ['owner_id' => $c['current_owner_id'], 'case_status' => $c['case_status']],
                    ['owner_id' => $targetUserId, 'case_status' => 'ACTIVE', 'reason' => $reason, 'transfer_request_id' => $trId]
                );
            }

            $pdo->prepare(
                "INSERT INTO notifications (organization_id, user_id, category, title, body, link_route)
                 VALUES (:org_id, :uid, 'TRANSFER_DIRECT_REASSIGN', :title, :body, '/transfers')"
            )->execute([
                ':org_id' => $ctx['organization_id'],
                ':uid' => $targetUserId,
                ':title' => count($cases) . ' Case(s) Directly Assigned to You',
                ':body' => "Management directly reassigned " . count($cases) . " case(s) to you. Reason: {$reason}",
            ]);

            $pdo->commit();
            $payload = ['reassigned_count' => count($cases), 'target_user_id' => $targetUserId, 'transfer_request_id' => $trId];
            Http::storeIdempotency($pdo, (int)$ctx['organization_id'], (int)$ctx['user_id'], 'POST /api/v1/transfers/direct-reassign', $idemKey, $body, 200, ['ok' => true, 'data' => $payload]);
            Http::success($payload);
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    }
}
