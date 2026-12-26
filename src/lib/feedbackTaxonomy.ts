export const AVAILABILITY_OPTIONS = ['Yes', 'No', 'Third Party'] as const;
export type AvailabilityOption = (typeof AVAILABILITY_OPTIONS)[number];

export const STANDARD_FEEDBACK_OPTIONS = [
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
] as const;
export type StandardFeedbackOption = (typeof STANDARD_FEEDBACK_OPTIONS)[number];

export const NON_CONTACTABLE_REASONS = [
  'Switch off',
  'Busy',
  'Not in Service',
  'Wrong No.',
  'Not Connected',
  'Incoming Not Available',
  'Not Exist',
  'Out of Reach',
  'Customer Disconnected ( Ringing )',
] as const;
export type NonContactableReason = (typeof NON_CONTACTABLE_REASONS)[number];

export const FEEDBACK_TYPE_OPTIONS = ['Paid', 'Hold', 'Release'] as const;
export type FeedbackActionType = (typeof FEEDBACK_TYPE_OPTIONS)[number];

export const DEFAULT_FEEDBACK_OPTIONS_BUNDLE = {
  availability_options: [...AVAILABILITY_OPTIONS] as string[],
  standard_feedback_options: [...STANDARD_FEEDBACK_OPTIONS] as string[],
  non_contactable_reasons: [...NON_CONTACTABLE_REASONS] as string[],
  feedback_type_options: [...FEEDBACK_TYPE_OPTIONS] as string[],
  defaults: {
    availability_options: [...AVAILABILITY_OPTIONS] as string[],
    standard_feedback_options: [...STANDARD_FEEDBACK_OPTIONS] as string[],
    non_contactable_reasons: [...NON_CONTACTABLE_REASONS] as string[],
    feedback_type_options: [...FEEDBACK_TYPE_OPTIONS] as string[],
  },
  custom_options: [] as Array<{
    id: number;
    organization_id: number;
    category: 'STANDARD_FEEDBACK' | 'NON_CONTACTABLE_REASON' | 'FEEDBACK_TYPE';
    label: string;
    is_active: boolean;
    created_by: number;
    created_at: string;
    updated_at: string;
  }>,
  can_manage: false,
};

export function requiresRefFeedback(standardFeedback: string): boolean {
  return standardFeedback === 'RNR' || standardFeedback === 'Non Contactable';
}

export function requiresNonContactableReason(standardFeedback: string): boolean {
  return standardFeedback === 'Non Contactable';
}

export function mapStandardFeedbackToLegacyStatus(standardFeedback: string): string {
  switch (standardFeedback) {
    case 'PTP':
    case 'Multiple PTP':
      return 'PROMISE_TO_PAY';
    case 'Non Contactable':
    case 'RNR':
    case 'Customer Disconnected ( Between Call )':
      return 'NOT_REACHABLE';
    case 'Disputed Case':
    case 'Sensitive Case':
    case 'Agent issue':
    case 'Dealer Issue':
      return 'DISPUTE';
    case 'RTP':
      return 'REFUSED';
    case 'Paid':
    case 'CB':
    case 'Already settled':
    case 'Loan Closed':
    case 'Settlement':
      return 'CONTACTED';
    default:
      return 'OTHER';
  }
}

export function mapLegacyStatusToStructuredDefaults(contactStatus: string): {
  availability: AvailabilityOption;
  standard_feedback: StandardFeedbackOption;
  non_contactable_reason: NonContactableReason | null;
  feedback_type: FeedbackActionType;
} {
  switch (contactStatus.toUpperCase()) {
    case 'PROMISE_TO_PAY':
      return {
        availability: 'Yes',
        standard_feedback: 'PTP',
        non_contactable_reason: null,
        feedback_type: 'Hold',
      };
    case 'WRONG_NUMBER':
      return {
        availability: 'No',
        standard_feedback: 'Non Contactable',
        non_contactable_reason: 'Wrong No.',
        feedback_type: 'Release',
      };
    case 'NOT_REACHABLE':
      return {
        availability: 'No',
        standard_feedback: 'RNR',
        non_contactable_reason: null,
        feedback_type: 'Hold',
      };
    case 'DISPUTE':
      return {
        availability: 'Yes',
        standard_feedback: 'Disputed Case',
        non_contactable_reason: null,
        feedback_type: 'Hold',
      };
    case 'REFUSED':
      return {
        availability: 'Yes',
        standard_feedback: 'RTP',
        non_contactable_reason: null,
        feedback_type: 'Hold',
      };
    case 'CONTACTED':
    default:
      return {
        availability: 'Yes',
        standard_feedback: 'CB',
        non_contactable_reason: null,
        feedback_type: 'Hold',
      };
  }
}
