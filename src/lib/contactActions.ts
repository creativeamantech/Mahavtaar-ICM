import type { CaseRecord } from '../types/domain';
import { formatINR } from './format';

export function isPhoneMasked(raw: string | null | undefined): boolean {
  const str = String(raw ?? '').trim();
  if (!str) return true;
  return /[xX*]/.test(str);
}

export function normalizeIndianMobile(raw: string | null | undefined): string {
  if (isPhoneMasked(raw)) return '';
  const digits = String(raw ?? '').replace(/\D+/g, '');
  if (digits.length === 10) return digits;
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return '';
}

export function buildTelHref(rawMobile: string | null | undefined): string | null {
  const clean = normalizeIndianMobile(rawMobile);
  if (!clean) return null;
  return `tel:+91${clean}`;
}

export function canSendWhatsAppReminder(caseRec: Pick<CaseRecord, 'mobile_number' | 'case_status' | 'settlement_status'>): {
  allowed: boolean;
  reason: string | null;
} {
  if (!normalizeIndianMobile(caseRec.mobile_number)) {
    return { allowed: false, reason: 'Reveal phone number first to dial or WhatsApp.' };
  }
  if (caseRec.case_status === 'ALREADY_PAID' || caseRec.settlement_status === 'CONFIRMED_SETTLED') {
    return { allowed: false, reason: 'Payment reminders are disabled on settled or paid accounts.' };
  }
  if (caseRec.case_status === 'RESTRICTED') {
    return { allowed: false, reason: 'WhatsApp reminder blocked on restricted/disputed accounts.' };
  }
  return { allowed: true, reason: null };
}

export function buildWhatsAppReminderMessage(
  caseRec: Pick<
    CaseRecord,
    'customer_name' | 'agreement_id' | 'emi_amount' | 'principal_outstanding' | 'client_name'
  >
): string {
  const emiFormatted = formatINR(caseRec.emi_amount);
  const posFormatted = formatINR(caseRec.principal_outstanding);
  return (
    `Hello ${caseRec.customer_name}, this is a payment reminder regarding your ${caseRec.client_name} loan Agreement ID ${caseRec.agreement_id}. ` +
    `Your EMI amount is ${emiFormatted} and current Principal Outstanding is ${posFormatted}. ` +
    `Please make your payment through official authorized channels and share the receipt with your assigned representative.`
  );
}

export function buildWhatsAppHref(
  caseRec: Pick<
    CaseRecord,
    'mobile_number' | 'customer_name' | 'agreement_id' | 'emi_amount' | 'principal_outstanding' | 'client_name' | 'case_status' | 'settlement_status'
  >
): string | null {
  const check = canSendWhatsAppReminder(caseRec);
  if (!check.allowed) return null;
  const clean = normalizeIndianMobile(caseRec.mobile_number);
  const message = buildWhatsAppReminderMessage(caseRec);
  return `https://wa.me/91${clean}?text=${encodeURIComponent(message)}`;
}

export function toIstYmd(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export type FollowUpBucket = 'OVERDUE' | 'TODAY' | 'UPCOMING' | 'NONE';

export function getFollowUpScheduleMeta(nextFollowUpAt: string | null | undefined): {
  bucket: FollowUpBucket;
  label: string;
  istDate: string | null;
} {
  if (!nextFollowUpAt) {
    return { bucket: 'NONE', label: 'No schedule', istDate: null };
  }
  const targetYmd = toIstYmd(nextFollowUpAt);
  const todayYmd = toIstYmd(new Date());
  if (!targetYmd) return { bucket: 'NONE', label: 'Invalid date', istDate: null };

  const targetMs = Date.parse(`${targetYmd}T00:00:00Z`);
  const todayMs = Date.parse(`${todayYmd}T00:00:00Z`);
  const diffDays = Math.round((targetMs - todayMs) / 86400000);

  if (diffDays < 0) {
    return {
      bucket: 'OVERDUE',
      label: `${Math.abs(diffDays)}d overdue`,
      istDate: targetYmd,
    };
  }
  if (diffDays === 0) {
    return {
      bucket: 'TODAY',
      label: 'Due Today',
      istDate: targetYmd,
    };
  }
  return {
    bucket: 'UPCOMING',
    label: diffDays === 1 ? 'Due Tomorrow' : `In ${diffDays}d`,
    istDate: targetYmd,
  };
}
