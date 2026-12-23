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
