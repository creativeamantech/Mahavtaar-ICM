<?php
declare(strict_types=1);

namespace Mahavtaar\Controllers;

use Mahavtaar\Middleware\AuthMiddleware;
use Mahavtaar\Services\AuditService;
use Mahavtaar\Services\FeedbackTaxonomy;
use Mahavtaar\Support\Http;
use PDO;

final class FeedbackOptionsController
{
    private const VALID_CATEGORIES = [
        'STANDARD_FEEDBACK',
        'NON_CONTACTABLE_REASON',
        'FEEDBACK_TYPE',
    ];

    public static function index(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, false);
        $orgId = (int)$ctx['organization_id'];
        $merged = FeedbackTaxonomy::getMergedOptions($pdo, $orgId);

        $customItems = [];
        try {
            $stmt = $pdo->prepare(
                'SELECT cfo.*, u.full_name AS created_by_name
                 FROM custom_feedback_options cfo
                 LEFT JOIN users u ON u.id = cfo.created_by
                 WHERE cfo.organization_id = :org_id
                 ORDER BY cfo.category ASC, cfo.label ASC, cfo.id ASC'
            );
            $stmt->execute([':org_id' => $orgId]);
            foreach ($stmt->fetchAll() as $row) {
                $customItems[] = [
                    'id' => (int)$row['id'],
                    'organization_id' => (int)$row['organization_id'],
                    'category' => (string)$row['category'],
                    'label' => (string)$row['label'],
                    'is_active' => (bool)$row['is_active'],
                    'created_by' => (int)$row['created_by'],
                    'created_by_name' => (string)($row['created_by_name'] ?? 'Management'),
                    'created_at' => (string)$row['created_at'],
                    'updated_at' => (string)$row['updated_at'],
                ];
            }
        } catch (\Throwable) {
            $customItems = [];
        }

        Http::success([
            'availability_options' => $merged['availability_options'],
            'standard_feedback_options' => $merged['standard_feedback_options'],
            'non_contactable_reasons' => $merged['non_contactable_reasons'],
            'feedback_type_options' => $merged['feedback_type_options'],
            'defaults' => [
                'availability_options' => FeedbackTaxonomy::AVAILABILITY_OPTIONS,
                'standard_feedback_options' => FeedbackTaxonomy::STANDARD_FEEDBACK_OPTIONS,
                'non_contactable_reasons' => FeedbackTaxonomy::NON_CONTACTABLE_REASONS,
                'feedback_type_options' => FeedbackTaxonomy::FEEDBACK_TYPE_OPTIONS,
            ],
            'custom_options' => $customItems,
            'can_manage' => $ctx['role_code'] === 'MANAGEMENT',
        ]);
    }

    public static function create(PDO $pdo): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();

        $orgId = (int)$ctx['organization_id'];
        $category = strtoupper(trim((string)($body['category'] ?? '')));
        $label = trim((string)($body['label'] ?? ''));

        if (!in_array($category, self::VALID_CATEGORIES, true)) {
            Http::error(422, 'VALIDATION_ERROR', 'Select a valid feedback option category.');
        }
        $len = mb_strlen($label);
        if ($len < 2 || $len > 80) {
            Http::error(422, 'VALIDATION_ERROR', 'Option label must be between 2 and 80 characters.');
        }

        $defaultsForCat = match ($category) {
            'STANDARD_FEEDBACK' => FeedbackTaxonomy::STANDARD_FEEDBACK_OPTIONS,
            'NON_CONTACTABLE_REASON' => FeedbackTaxonomy::NON_CONTACTABLE_REASONS,
            default => FeedbackTaxonomy::FEEDBACK_TYPE_OPTIONS,
        };
        foreach ($defaultsForCat as $def) {
            if (mb_strtolower($def) === mb_strtolower($label)) {
                Http::error(409, 'DUPLICATE_OPTION', "\"{$label}\" is already part of the official format.");
            }
        }

        $dupStmt = $pdo->prepare(
            'SELECT id, label FROM custom_feedback_options WHERE organization_id = :org_id AND category = :cat'
        );
        $dupStmt->execute([':org_id' => $orgId, ':cat' => $category]);
        foreach ($dupStmt->fetchAll() as $existing) {
            if (mb_strtolower((string)$existing['label']) === mb_strtolower($label)) {
                Http::error(409, 'DUPLICATE_OPTION', "Custom option \"{$existing['label']}\" already exists.");
            }
        }

        $ins = $pdo->prepare(
            'INSERT INTO custom_feedback_options (organization_id, category, label, is_active, created_by)
             VALUES (:org_id, :cat, :lbl, 1, :uid)'
        );
        $ins->execute([
            ':org_id' => $orgId,
            ':cat' => $category,
            ':lbl' => $label,
            ':uid' => (int)$ctx['user_id'],
        ]);
        $newId = (int)$pdo->lastInsertId();

        AuditService::log(
            $pdo,
            $orgId,
            null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'CUSTOM_FEEDBACK_OPTION_CREATED',
            'custom_feedback_option',
            (string)$newId,
            null,
            ['category' => $category, 'label' => $label]
        );

        $rowStmt = $pdo->prepare(
            'SELECT cfo.*, u.full_name AS created_by_name
             FROM custom_feedback_options cfo
             LEFT JOIN users u ON u.id = cfo.created_by
             WHERE cfo.id = :id LIMIT 1'
        );
        $rowStmt->execute([':id' => $newId]);
        $row = $rowStmt->fetch() ?: [];

        Http::success([
            'id' => $newId,
            'organization_id' => $orgId,
            'category' => $category,
            'label' => $label,
            'is_active' => true,
            'created_by' => (int)$ctx['user_id'],
            'created_by_name' => (string)($row['created_by_name'] ?? $ctx['full_name'] ?? 'Management'),
            'created_at' => (string)($row['created_at'] ?? gmdate('Y-m-d\TH:i:s.000\Z')),
            'updated_at' => (string)($row['updated_at'] ?? gmdate('Y-m-d\TH:i:s.000\Z')),
        ], null, 201);
    }

    public static function update(PDO $pdo, int $optId): never
    {
        $ctx = AuthMiddleware::requireAuth($pdo, true);
        AuthMiddleware::requireManagement($ctx);
        $body = Http::jsonBody();
        $orgId = (int)$ctx['organization_id'];

        $stmt = $pdo->prepare(
            'SELECT * FROM custom_feedback_options WHERE id = :id AND organization_id = :org_id LIMIT 1'
        );
        $stmt->execute([':id' => $optId, ':org_id' => $orgId]);
        $item = $stmt->fetch();
        if (!$item) {
            Http::error(404, 'FEEDBACK_OPTION_NOT_FOUND', 'Custom feedback option not found.');
        }

        $before = ['label' => (string)$item['label'], 'is_active' => (bool)$item['is_active']];
        $nextActive = array_key_exists('is_active', $body) ? (!empty($body['is_active']) ? 1 : 0) : (int)$item['is_active'];
        $nextLabel = (string)$item['label'];

        if (array_key_exists('label', $body)) {
            $nextLabel = trim((string)($body['label'] ?? ''));
            $len = mb_strlen($nextLabel);
            if ($len < 2 || $len > 80) {
                Http::error(422, 'VALIDATION_ERROR', 'Option label must be between 2 and 80 characters.');
            }
        }

        $pdo->prepare(
            'UPDATE custom_feedback_options
             SET label = :lbl, is_active = :act, updated_at = UTC_TIMESTAMP(6)
             WHERE id = :id AND organization_id = :org_id'
        )->execute([
            ':lbl' => $nextLabel,
            ':act' => $nextActive,
            ':id' => $optId,
            ':org_id' => $orgId,
        ]);

        AuditService::log(
            $pdo,
            $orgId,
            null,
            (int)$ctx['user_id'],
            (string)$ctx['role_code'],
            'CUSTOM_FEEDBACK_OPTION_UPDATED',
            'custom_feedback_option',
            (string)$optId,
            $before,
            ['label' => $nextLabel, 'is_active' => (bool)$nextActive]
        );

        $rowStmt = $pdo->prepare(
            'SELECT cfo.*, u.full_name AS created_by_name
             FROM custom_feedback_options cfo
             LEFT JOIN users u ON u.id = cfo.created_by
             WHERE cfo.id = :id LIMIT 1'
        );
        $rowStmt->execute([':id' => $optId]);
        $row = $rowStmt->fetch() ?: $item;

        Http::success([
            'id' => (int)$row['id'],
            'organization_id' => (int)$row['organization_id'],
            'category' => (string)$row['category'],
            'label' => (string)$row['label'],
            'is_active' => (bool)$row['is_active'],
            'created_by' => (int)$row['created_by'],
            'created_by_name' => (string)($row['created_by_name'] ?? 'Management'),
            'created_at' => (string)$row['created_at'],
            'updated_at' => (string)$row['updated_at'],
        ]);
    }
}
