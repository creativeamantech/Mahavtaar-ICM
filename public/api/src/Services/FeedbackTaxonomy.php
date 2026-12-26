<?php
declare(strict_types=1);

namespace Mahavtaar\Services;

final class FeedbackTaxonomy
{
    public const AVAILABILITY_OPTIONS = [
        'Yes',
        'No',
        'Third Party',
    ];

    public const STANDARD_FEEDBACK_OPTIONS = [
        'Paid',
        'RNR',
        'PTP',
        'CB',
        'RTP',
        'Non Contactable',
        'Multiple PTP',
        'Already settled',
        'Disputed Case',
        'Loan Closed',
        'Settlement',
        'Agent issue',
        'Dealer Issue',
        'Sensitive Case',
        'Customer Disconnected ( Between Call )',
    ];

    public const NON_CONTACTABLE_REASONS = [
        'Switch off',
        'Busy',
        'Not in Service',
        'Wrong No.',
        'Not Connected',
        'Incoming Not Available',
        'Not Exist',
        'Out of Reach',
        'Customer Disconnected ( Ringing )',
    ];

    public const FEEDBACK_TYPE_OPTIONS = [
        'Paid',
        'Hold',
        'Release',
    ];

    public static function getMergedOptions(\PDO $pdo, int $organizationId): array
    {
        $std = self::STANDARD_FEEDBACK_OPTIONS;
        $nc = self::NON_CONTACTABLE_REASONS;
        $ft = self::FEEDBACK_TYPE_OPTIONS;

        $seenStd = array_flip(array_map('mb_strtolower', $std));
        $seenNc = array_flip(array_map('mb_strtolower', $nc));
        $seenFt = array_flip(array_map('mb_strtolower', $ft));

        try {
            $stmt = $pdo->prepare(
                'SELECT category, label
                 FROM custom_feedback_options
                 WHERE organization_id = :org_id AND is_active = 1
                 ORDER BY label ASC, id ASC'
            );
            $stmt->execute([':org_id' => $organizationId]);
            foreach ($stmt->fetchAll() as $row) {
                $cat = (string)($row['category'] ?? '');
                $lbl = trim((string)($row['label'] ?? ''));
                if ($lbl === '') {
                    continue;
                }
                $low = mb_strtolower($lbl);
                if ($cat === 'STANDARD_FEEDBACK' && !isset($seenStd[$low])) {
                    $std[] = $lbl;
                    $seenStd[$low] = true;
                } elseif ($cat === 'NON_CONTACTABLE_REASON' && !isset($seenNc[$low])) {
                    $nc[] = $lbl;
                    $seenNc[$low] = true;
                } elseif ($cat === 'FEEDBACK_TYPE' && !isset($seenFt[$low])) {
                    $ft[] = $lbl;
                    $seenFt[$low] = true;
                }
            }
        } catch (\Throwable) {
            // Gracefully fall back to official defaults if migration 016 has not been applied yet.
        }

        return [
            'availability_options' => self::AVAILABILITY_OPTIONS,
            'standard_feedback_options' => $std,
            'non_contactable_reasons' => $nc,
            'feedback_type_options' => $ft,
        ];
    }

    public static function matchOption(mixed $raw, array $allowed): ?string
    {
        $s = trim((string)($raw ?? ''));
        if ($s === '') {
            return null;
        }
        $lower = mb_strtolower($s);
        foreach ($allowed as $opt) {
            if (mb_strtolower($opt) === $lower) {
                return $opt;
            }
        }
        return null;
    }

    public static function mapStandardFeedbackToLegacyStatus(string $standardFeedback): string
    {
        return match ($standardFeedback) {
            'PTP', 'Multiple PTP' => 'PROMISE_TO_PAY',
            'Non Contactable', 'RNR', 'Customer Disconnected ( Between Call )' => 'NOT_REACHABLE',
            'Disputed Case', 'Sensitive Case', 'Agent issue', 'Dealer Issue' => 'DISPUTE',
            'RTP' => 'REFUSED',
            'Paid', 'CB', 'Already settled', 'Loan Closed', 'Settlement' => 'CONTACTED',
            default => 'OTHER',
        };
    }

    public static function mapLegacyStatusToStructuredDefaults(string $contactStatus): array
    {
        return match (strtoupper(trim($contactStatus))) {
            'PROMISE_TO_PAY' => [
                'availability' => 'Yes',
                'standard_feedback' => 'PTP',
                'non_contactable_reason' => null,
                'feedback_type' => 'Hold',
            ],
            'WRONG_NUMBER' => [
                'availability' => 'No',
                'standard_feedback' => 'Non Contactable',
                'non_contactable_reason' => 'Wrong No.',
                'feedback_type' => 'Release',
            ],
            'NOT_REACHABLE' => [
                'availability' => 'No',
                'standard_feedback' => 'RNR',
                'non_contactable_reason' => null,
                'feedback_type' => 'Hold',
            ],
            'DISPUTE' => [
                'availability' => 'Yes',
                'standard_feedback' => 'Disputed Case',
                'non_contactable_reason' => null,
                'feedback_type' => 'Hold',
            ],
            'REFUSED' => [
                'availability' => 'Yes',
                'standard_feedback' => 'RTP',
                'non_contactable_reason' => null,
                'feedback_type' => 'Hold',
            ],
            default => [
                'availability' => 'Yes',
                'standard_feedback' => 'CB',
                'non_contactable_reason' => null,
                'feedback_type' => 'Hold',
            ],
        };
    }
}
