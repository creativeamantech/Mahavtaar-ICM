import { useEffect, useState, type FormEvent } from 'react';
import { Clock, Edit3, Eye, MessageSquarePlus, Phone, Save, Send, X } from 'lucide-react';
import { ApiRequestError, apiRequest } from '../../lib/api';
import {
  buildTelHref,
  buildWhatsAppHref,
  canSendWhatsAppReminder,
  toIstYmd,
} from '../../lib/contactActions';
import {
  AVAILABILITY_OPTIONS,
  FEEDBACK_TYPE_OPTIONS,
  NON_CONTACTABLE_REASONS,
  STANDARD_FEEDBACK_OPTIONS,
  requiresNonContactableReason,
  requiresRefFeedback,
} from '../../lib/feedbackTaxonomy';
import type { CaseFeedbackRecord, CaseRecord } from '../../types/domain';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';

function isPhoneMaskedVal(val: string | null | undefined): boolean {
  return Boolean(val && (val.includes('X') || val.includes('*')));
}

function formatCallElapsed(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}m ${String(r).padStart(2, '0')}s`;
}

function suggestTomorrowFollowUpLocal(): string {
  const tomorrow = new Date(Date.now() + 86400000);
  const ymd = toIstYmd(tomorrow);
  return ymd ? `${ymd}T10:30` : '';
}

export interface FeedbackSubmitResult {
  feedback: CaseFeedbackRecord & {
    auto_release_status?: 'OPENED' | 'SKIPPED' | null;
    auto_release_note?: string | null;
  };
  saveAndNext?: boolean;
}

export interface StructuredFeedbackFormProps {
  caseRecord: CaseRecord;
  canEditContacts?: boolean;
  showContactDirectory?: boolean;
  allowSaveAndNext?: boolean;
  onContactsUpdated?: (updated: CaseRecord) => void;
  onSaved?: (result: FeedbackSubmitResult) => void | Promise<void>;
}

export function StructuredFeedbackForm({
  caseRecord,
  canEditContacts = true,
  showContactDirectory = true,
  allowSaveAndNext = false,
  onContactsUpdated,
  onSaved,
}: StructuredFeedbackFormProps) {
  const { pushToast } = useToast();

  // Inline REF 1 / REF 2 contact editing
  const [editingContacts, setEditingContacts] = useState(false);
  const [ref1Name, setRef1Name] = useState(caseRecord.ref1_name ?? '');
  const [ref1Mobile, setRef1Mobile] = useState(caseRecord.ref1_mobile ?? '');
  const [ref2Name, setRef2Name] = useState(caseRecord.ref2_name ?? '');
  const [ref2Mobile, setRef2Mobile] = useState(caseRecord.ref2_mobile ?? '');
  const [savingContacts, setSavingContacts] = useState(false);

  // Reveal-to-Dial call timer state
  const [revealedPhones, setRevealedPhones] = useState<Record<string, string>>({});
  const [revealingSlot, setRevealingSlot] = useState<string | null>(null);
  const [activeCallStartedAt, setActiveCallStartedAt] = useState<string | null>(null);
  const [callElapsedSec, setCallElapsedSec] = useState(0);

  // Main disposition
  const [availability, setAvailability] = useState<string>('Yes');
  const [standardFeedback, setStandardFeedback] = useState<string>('CB');
  const [nonContactableReason, setNonContactableReason] = useState<string>('');
  const [detailedFeedback, setDetailedFeedback] = useState<string>('');
  const [feedbackType, setFeedbackType] = useState<string>('Hold');
  const [releaseReasons, setReleaseReasons] = useState<Array<{ id: number; label: string }>>([]);
  const [releaseReasonId, setReleaseReasonId] = useState<string>('');
  const [followUp, setFollowUp] = useState<string>('');

  // REF 1 disposition
  const [ref1Availability, setRef1Availability] = useState<string>('');
  const [ref1StandardFeedback, setRef1StandardFeedback] = useState<string>('');
  const [ref1NcReason, setRef1NcReason] = useState<string>('');
  const [ref1DetailedFeedback, setRef1DetailedFeedback] = useState<string>('');

  // REF 2 disposition
  const [ref2Availability, setRef2Availability] = useState<string>('');
  const [ref2StandardFeedback, setRef2StandardFeedback] = useState<string>('');
  const [ref2NcReason, setRef2NcReason] = useState<string>('');
  const [ref2DetailedFeedback, setRef2DetailedFeedback] = useState<string>('');

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    apiRequest<Array<{ id: number; label: string }>>('/release-reasons')
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res.data) ? res.data : [];
        setReleaseReasons(list);
        if (list.length > 0) setReleaseReasonId((prev) => prev || String(list[0].id));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Sync REF inputs whenever selected case changes
  useEffect(() => {
    setEditingContacts(false);
    setRevealedPhones({});
    setActiveCallStartedAt(null);
    setCallElapsedSec(0);
    setRef1Name(caseRecord.ref1_name ?? '');
    setRef1Mobile(caseRecord.ref1_mobile ?? '');
    setRef2Name(caseRecord.ref2_name ?? '');
    setRef2Mobile(caseRecord.ref2_mobile ?? '');
    setAvailability('Yes');
    setStandardFeedback('CB');
    setNonContactableReason('');
    setDetailedFeedback('');
    setFeedbackType('Hold');
    setFollowUp('');
    setRef1Availability('');
    setRef1StandardFeedback('');
    setRef1NcReason('');
    setRef1DetailedFeedback('');
    setRef2Availability('');
    setRef2StandardFeedback('');
    setRef2NcReason('');
    setRef2DetailedFeedback('');
    setFieldErrors({});
  }, [caseRecord.id, caseRecord.ref1_name, caseRecord.ref1_mobile, caseRecord.ref2_name, caseRecord.ref2_mobile]);

  useEffect(() => {
    if (!activeCallStartedAt) {
      setCallElapsedSec(0);
      return;
    }
    const tick = () => {
      setCallElapsedSec(Math.max(0, Math.floor((Date.now() - Date.parse(activeCallStartedAt)) / 1000)));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [activeCallStartedAt]);

  const handleRevealPhone = async (slot: 'MAIN' | 'REF1' | 'REF2') => {
    setRevealingSlot(slot);
    try {
      const res = await apiRequest<{ phone_number: string; started_at: string }>(
        `/cases/${caseRecord.id}/reveal-phone`,
        { method: 'POST', body: { slot } }
      );
      setRevealedPhones((prev) => ({ ...prev, [slot]: res.data.phone_number }));
      setActiveCallStartedAt(res.data.started_at);
      window.dispatchEvent(new CustomEvent('mahavtaar:work-mode-refresh'));
      pushToast({
        kind: 'info',
        title: `Number revealed (${slot}) · Call timer started`,
        message: 'Submit feedback once the call completes to record exact call duration.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Could not reveal number',
        message: err instanceof Error ? err.message : 'Unable to reveal number.',
      });
    } finally {
      setRevealingSlot(null);
    }
  };

  const mustProvideRefs = requiresRefFeedback(standardFeedback);
  const mustProvideMainNcReason = requiresNonContactableReason(standardFeedback);
  const mustProvideRef1NcReason = requiresNonContactableReason(ref1StandardFeedback);
  const mustProvideRef2NcReason = requiresNonContactableReason(ref2StandardFeedback);

  const mainMobileDisplay = revealedPhones.MAIN ?? caseRecord.mobile_number;
  const ref1MobileDisplay = revealedPhones.REF1 ?? caseRecord.ref1_mobile;
  const ref2MobileDisplay = revealedPhones.REF2 ?? caseRecord.ref2_mobile;
  const mainMasked = isPhoneMaskedVal(mainMobileDisplay);
  const ref1Masked = isPhoneMaskedVal(ref1MobileDisplay);
  const ref2Masked = isPhoneMaskedVal(ref2MobileDisplay);

  const mainTelHref = mainMasked ? null : buildTelHref(mainMobileDisplay);
  const waCase = { ...caseRecord, mobile_number: mainMobileDisplay };
  const mainWaHref = mainMasked ? null : buildWhatsAppHref(waCase);
  const mainWaCheck = canSendWhatsAppReminder(waCase);
  const ref1TelHref = ref1Masked ? null : buildTelHref(ref1MobileDisplay);
  const ref2TelHref = ref2Masked ? null : buildTelHref(ref2MobileDisplay);

  const handleSaveContacts = async () => {
    const clean1 = ref1Mobile.replace(/\D+/g, '');
    const clean2 = ref2Mobile.replace(/\D+/g, '');
    if (clean1 && clean1.length !== 10) {
      pushToast({ kind: 'error', title: 'REF 1 mobile must be 10 digits' });
      return;
    }
    if (clean2 && clean2.length !== 10) {
      pushToast({ kind: 'error', title: 'REF 2 mobile must be 10 digits' });
      return;
    }
    setSavingContacts(true);
    try {
      const res = await apiRequest<CaseRecord>(`/cases/${caseRecord.id}/contacts`, {
        method: 'PATCH',
        body: {
          ref1_name: ref1Name.trim() || null,
          ref1_mobile: clean1 || null,
          ref2_name: ref2Name.trim() || null,
          ref2_mobile: clean2 || null,
        },
      });
      setEditingContacts(false);
      pushToast({ kind: 'success', title: 'Reference contacts updated', requestId: res.requestId });
      onContactsUpdated?.(res.data);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        pushToast({ kind: 'error', title: 'Could not update contacts', message: err.message, requestId: err.requestId });
      }
    } finally {
      setSavingContacts(false);
    }
  };

  const validateClientSide = (): Record<string, string> => {
    const errs: Record<string, string> = {};
    if (!availability) errs.availability = 'Select Main Availability.';
    if (!standardFeedback) errs.standard_feedback = 'Select Main Standard Feedback.';
    if (mustProvideMainNcReason && !nonContactableReason) {
      errs.non_contactable_reason = 'Select Non Contactable reason.';
    }
    if (!detailedFeedback.trim()) errs.detailed_feedback = 'Detailed Feedback is required.';
    if (!feedbackType) errs.feedback_type = 'Select Type (Paid, Hold, or Release).';

    const ref1Started = Boolean(ref1Availability || ref1StandardFeedback || ref1DetailedFeedback.trim());
    if (mustProvideRefs || ref1Started) {
      if (!ref1Availability) errs.ref1_availability = 'REF 1 Availability is required.';
      if (!ref1StandardFeedback) errs.ref1_standard_feedback = 'REF 1 Standard Feedback is required.';
      if (mustProvideRef1NcReason && !ref1NcReason) {
        errs.ref1_non_contactable_reason = 'Select REF 1 Non Contactable reason.';
      }
      if (!ref1DetailedFeedback.trim()) errs.ref1_detailed_feedback = 'REF 1 Detailed Feedback is required.';
    }

    const ref2Started = Boolean(ref2Availability || ref2StandardFeedback || ref2DetailedFeedback.trim());
    if (mustProvideRefs || ref2Started) {
      if (!ref2Availability) errs.ref2_availability = 'REF 2 Availability is required.';
      if (!ref2StandardFeedback) errs.ref2_standard_feedback = 'REF 2 Standard Feedback is required.';
      if (mustProvideRef2NcReason && !ref2NcReason) {
        errs.ref2_non_contactable_reason = 'Select REF 2 Non Contactable reason.';
      }
      if (!ref2DetailedFeedback.trim()) errs.ref2_detailed_feedback = 'REF 2 Detailed Feedback is required.';
    }

    return errs;
  };

  const submitDisposition = async (saveAndNext = false) => {
    const errs = validateClientSide();
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      pushToast({
        kind: 'error',
        title: 'Complete required telecalling fields',
        message: Object.values(errs)[0],
      });
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const ref1Included = Boolean(mustProvideRefs || ref1Availability || ref1StandardFeedback || ref1DetailedFeedback.trim());
      const ref2Included = Boolean(mustProvideRefs || ref2Availability || ref2StandardFeedback || ref2DetailedFeedback.trim());

      const body: Record<string, unknown> = {
        availability,
        standard_feedback: standardFeedback,
        non_contactable_reason: mustProvideMainNcReason ? nonContactableReason : null,
        detailed_feedback: detailedFeedback.trim(),
        feedback_type: feedbackType,
        release_reason_id: feedbackType === 'Release' && releaseReasonId ? Number(releaseReasonId) : undefined,
        next_follow_up_at: followUp ? new Date(followUp).toISOString() : null,
        ref1_availability: ref1Included ? ref1Availability : null,
        ref1_standard_feedback: ref1Included ? ref1StandardFeedback : null,
        ref1_non_contactable_reason: ref1Included && mustProvideRef1NcReason ? ref1NcReason : null,
        ref1_detailed_feedback: ref1Included ? ref1DetailedFeedback.trim() : null,
        ref2_availability: ref2Included ? ref2Availability : null,
        ref2_standard_feedback: ref2Included ? ref2StandardFeedback : null,
        ref2_non_contactable_reason: ref2Included && mustProvideRef2NcReason ? ref2NcReason : null,
        ref2_detailed_feedback: ref2Included ? ref2DetailedFeedback.trim() : null,
      };

      const res = await apiRequest<FeedbackSubmitResult['feedback']>(
        `/cases/${caseRecord.id}/feedback`,
        {
          method: 'POST',
          body,
        }
      );

      if (res.data.auto_release_status === 'OPENED') {
        pushToast({
          kind: 'success',
          title: 'Feedback saved & Release Request opened',
          message: res.data.auto_release_note ?? 'Case moved to RELEASE_REQUESTED.',
          requestId: res.requestId,
        });
      } else if (res.data.auto_release_status === 'SKIPPED' && res.data.auto_release_note) {
        pushToast({
          kind: 'info',
          title: 'Feedback recorded (Release skipped)',
          message: res.data.auto_release_note,
          requestId: res.requestId,
        });
      } else {
        pushToast({
          kind: 'success',
          title: '3-Contact feedback saved',
          requestId: res.requestId,
        });
      }

      setActiveCallStartedAt(null);
      setCallElapsedSec(0);
      window.dispatchEvent(new CustomEvent('mahavtaar:work-mode-refresh'));
      setDetailedFeedback('');
      setFollowUp('');
      setRef1DetailedFeedback('');
      setRef2DetailedFeedback('');
      await onSaved?.({ feedback: res.data, saveAndNext });
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.fields) setFieldErrors(err.fields);
        pushToast({
          kind: 'error',
          title: 'Could not save feedback',
          message: err.message,
          requestId: err.requestId,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitDisposition(false);
  };

  return (
    <div className="flex flex-col gap-4">
      {/* 3-Contact Directory */}
      {showContactDirectory && (
        <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-muted)] flex items-center gap-2">
              <span>3-Number Contact Directory (Main · REF 1 · REF 2)</span>
              {activeCallStartedAt && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[11px] font-mono">
                  <Clock className="w-3 h-3 animate-pulse" />
                  Live Call {formatCallElapsed(callElapsedSec)}
                </span>
              )}
            </span>
            {canEditContacts && !editingContacts && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setEditingContacts(true)}
                iconLeft={<Edit3 className="w-3.5 h-3.5" />}
              >
                Edit REF Contacts
              </Button>
            )}
          </div>

          {!editingContacts ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[12px]">
              {/* Main */}
              <div className="p-2.5 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] flex flex-col justify-between gap-1.5">
                <div>
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">MAIN CUSTOMER</div>
                  <div className="font-semibold text-[var(--text-primary)] truncate">{caseRecord.customer_name}</div>
                  <div className="font-mono tabular-nums text-[var(--text-secondary)]">+91 {mainMobileDisplay}</div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {mainMasked ? (
                    <button
                      type="button"
                      disabled={revealingSlot === 'MAIN'}
                      onClick={() => void handleRevealPhone('MAIN')}
                      className="focus-ring inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-[11px] font-medium cursor-pointer"
                    >
                      <Eye className="w-3 h-3" aria-hidden="true" />
                      {revealingSlot === 'MAIN' ? 'Revealing…' : 'Reveal & Dial'}
                    </button>
                  ) : (
                    <>
                      {mainTelHref && (
                        <a
                          href={mainTelHref}
                          onClick={() => {
                            if (!activeCallStartedAt) void handleRevealPhone('MAIN');
                          }}
                          className="focus-ring inline-flex items-center gap-1 px-2 py-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] no-underline"
                        >
                          <Phone className="w-3 h-3" aria-hidden="true" /> Call
                        </a>
                      )}
                      {mainWaHref ? (
                        <a
                          href={mainWaHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open pre-filled WhatsApp payment reminder"
                          className="focus-ring inline-flex items-center gap-1 px-2 py-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] no-underline"
                        >
                          <Send className="w-3 h-3" aria-hidden="true" /> WA Reminder
                        </a>
                      ) : (
                        <span
                          title={mainWaCheck.reason ?? 'WhatsApp unavailable'}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-subtle)] text-[11px] text-[var(--text-muted)] opacity-60 cursor-not-allowed"
                        >
                          <Send className="w-3 h-3" aria-hidden="true" /> WA Off
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* REF 1 */}
              <div className="p-2.5 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] flex flex-col justify-between gap-1.5">
                <div>
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">REF 1 CONTACT</div>
                  <div className="font-semibold text-[var(--text-primary)] truncate">
                    {caseRecord.ref1_name || 'Not recorded'}
                  </div>
                  <div className="font-mono tabular-nums text-[var(--text-secondary)]">
                    {ref1MobileDisplay ? `+91 ${ref1MobileDisplay}` : 'No mobile'}
                  </div>
                </div>
                {ref1MobileDisplay ? (
                  ref1Masked ? (
                    <button
                      type="button"
                      disabled={revealingSlot === 'REF1'}
                      onClick={() => void handleRevealPhone('REF1')}
                      className="focus-ring self-start inline-flex items-center gap-1 px-2 py-1 rounded-[5px] border border-[var(--brand-primary)] text-[var(--brand-primary)] text-[11px] font-medium cursor-pointer"
                    >
                      <Eye className="w-3 h-3" /> {revealingSlot === 'REF1' ? '…' : 'Reveal & Dial'}
                    </button>
                  ) : ref1TelHref ? (
                    <div className="flex items-center gap-1.5">
                      <a
                        href={ref1TelHref}
                        className="focus-ring inline-flex items-center gap-1 px-2 py-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] no-underline"
                      >
                        <Phone className="w-3 h-3" aria-hidden="true" /> Call
                      </a>
                    </div>
                  ) : null
                ) : (
                  <span className="text-[11px] text-[var(--text-muted)]">Use Edit REF to add</span>
                )}
              </div>

              {/* REF 2 */}
              <div className="p-2.5 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-default)] flex flex-col justify-between gap-1.5">
                <div>
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">REF 2 CONTACT</div>
                  <div className="font-semibold text-[var(--text-primary)] truncate">
                    {caseRecord.ref2_name || 'Not recorded'}
                  </div>
                  <div className="font-mono tabular-nums text-[var(--text-secondary)]">
                    {ref2MobileDisplay ? `+91 ${ref2MobileDisplay}` : 'No mobile'}
                  </div>
                </div>
                {ref2MobileDisplay ? (
                  ref2Masked ? (
                    <button
                      type="button"
                      disabled={revealingSlot === 'REF2'}
                      onClick={() => void handleRevealPhone('REF2')}
                      className="focus-ring self-start inline-flex items-center gap-1 px-2 py-1 rounded-[5px] border border-[var(--brand-primary)] text-[var(--brand-primary)] text-[11px] font-medium cursor-pointer"
                    >
                      <Eye className="w-3 h-3" /> {revealingSlot === 'REF2' ? '…' : 'Reveal & Dial'}
                    </button>
                  ) : ref2TelHref ? (
                    <div className="flex items-center gap-1.5">
                      <a
                        href={ref2TelHref}
                        className="focus-ring inline-flex items-center gap-1 px-2 py-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] no-underline"
                      >
                        <Phone className="w-3 h-3" aria-hidden="true" /> Call
                      </a>
                    </div>
                  ) : null
                ) : (
                  <span className="text-[11px] text-[var(--text-muted)]">Use Edit REF to add</span>
                )}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px] bg-[var(--bg-canvas)] p-3 rounded-[6px] border border-[var(--border-default)]">
              <div className="flex flex-col gap-1">
                <label htmlFor={`ref1-name-${caseRecord.id}`} className="font-medium text-[var(--text-secondary)]">
                  REF 1 Name
                </label>
                <input
                  id={`ref1-name-${caseRecord.id}`}
                  value={ref1Name}
                  onChange={(e) => setRef1Name(e.target.value)}
                  placeholder="Reference 1 name"
                  className="focus-ring min-h-[36px] px-2.5 py-1 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={`ref1-mob-${caseRecord.id}`} className="font-medium text-[var(--text-secondary)]">
                  REF 1 Mobile (10 digits)
                </label>
                <input
                  id={`ref1-mob-${caseRecord.id}`}
                  value={ref1Mobile}
                  onChange={(e) => setRef1Mobile(e.target.value)}
                  placeholder="10-digit mobile"
                  className="focus-ring min-h-[36px] px-2.5 py-1 font-mono rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={`ref2-name-${caseRecord.id}`} className="font-medium text-[var(--text-secondary)]">
                  REF 2 Name
                </label>
                <input
                  id={`ref2-name-${caseRecord.id}`}
                  value={ref2Name}
                  onChange={(e) => setRef2Name(e.target.value)}
                  placeholder="Reference 2 name"
                  className="focus-ring min-h-[36px] px-2.5 py-1 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={`ref2-mob-${caseRecord.id}`} className="font-medium text-[var(--text-secondary)]">
                  REF 2 Mobile (10 digits)
                </label>
                <input
                  id={`ref2-mob-${caseRecord.id}`}
                  value={ref2Mobile}
                  onChange={(e) => setRef2Mobile(e.target.value)}
                  placeholder="10-digit mobile"
                  className="focus-ring min-h-[36px] px-2.5 py-1 font-mono rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
              </div>
              <div className="sm:col-span-2 flex items-center justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setEditingContacts(false)}
                  iconLeft={<X className="w-3.5 h-3.5" />}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={savingContacts}
                  onClick={handleSaveContacts}
                  iconLeft={<Save className="w-3.5 h-3.5" />}
                >
                  Save Contacts
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Structured 3-Contact Feedback Form */}
      <form
        onSubmit={handleSubmit}
        className="p-4 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)] flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
            <MessageSquarePlus className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
            Log Structured 3-Contact Feedback
          </div>
          <span className="text-[11px] text-[var(--text-muted)]">
            Main: {caseRecord.customer_name} · +91 {caseRecord.mobile_number}
          </span>
        </div>

        {/* Main Customer Section */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={`fb-avail-${caseRecord.id}`} className="text-[12px] font-medium text-[var(--text-secondary)]">
              Main Availability *
            </label>
            <select
              id={`fb-avail-${caseRecord.id}`}
              value={availability}
              onChange={(e) => setAvailability(e.target.value)}
              className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            >
              {AVAILABILITY_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
            {fieldErrors.availability && <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.availability}</span>}
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`fb-std-${caseRecord.id}`} className="text-[12px] font-medium text-[var(--text-secondary)]">
              Main Standard Feedback *
            </label>
            <select
              id={`fb-std-${caseRecord.id}`}
              value={standardFeedback}
              onChange={(e) => {
                const next = e.target.value;
                setStandardFeedback(next);
                if (next !== 'Non Contactable') setNonContactableReason('');
                if ((next === 'PTP' || next === 'Multiple PTP' || next === 'CB') && !followUp) {
                  setFollowUp(suggestTomorrowFollowUpLocal());
                }
              }}
              className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            >
              {STANDARD_FEEDBACK_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
            {fieldErrors.standard_feedback && <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.standard_feedback}</span>}
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`fb-nc-${caseRecord.id}`} className="text-[12px] font-medium text-[var(--text-secondary)]">
              Non Contactable Reason {mustProvideMainNcReason ? '*' : '(If NC)'}
            </label>
            <select
              id={`fb-nc-${caseRecord.id}`}
              disabled={!mustProvideMainNcReason}
              value={nonContactableReason}
              onChange={(e) => setNonContactableReason(e.target.value)}
              className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)] disabled:opacity-50"
            >
              <option value="">{mustProvideMainNcReason ? 'Select reason…' : 'N/A'}</option>
              {NON_CONTACTABLE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            {fieldErrors.non_contactable_reason && (
              <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.non_contactable_reason}</span>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`fb-type-${caseRecord.id}`} className="text-[12px] font-medium text-[var(--text-secondary)]">
              Type (Action Tag) *
            </label>
            <select
              id={`fb-type-${caseRecord.id}`}
              value={feedbackType}
              onChange={(e) => setFeedbackType(e.target.value)}
              className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            >
              {FEEDBACK_TYPE_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            {fieldErrors.feedback_type && <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.feedback_type}</span>}
          </div>
        </div>

        {feedbackType === 'Release' && (
          <div className="p-3 rounded-[8px] border border-[var(--status-warn-fg)]/30 bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px] flex flex-col gap-2">
            <div className="font-semibold">
              Release to Company Pool · केस को कंपनी पूल में वापस भेजें
            </div>
            <div>
              <strong>Type = Release</strong> चुनने से यह case Company Pool में वापस जाएगा (जब आप इस पर आगे काम नहीं कर सकते)। Management approval के बाद यह आपकी list से हटेगा। कृपया सही <strong>Release Reason</strong> चुनें:
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor={`fb-rel-reason-${caseRecord.id}`} className="font-medium shrink-0">
                Release Reason:
              </label>
              <select
                id={`fb-rel-reason-${caseRecord.id}`}
                value={releaseReasonId}
                onChange={(e) => setReleaseReasonId(e.target.value)}
                className="focus-ring min-h-[34px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-strong)] flex-1 min-w-[220px]"
              >
                {releaseReasons.length === 0 ? (
                  <option value="">Standard Telecalling Release</option>
                ) : (
                  releaseReasons.map((r) => (
                    <option key={r.id} value={String(r.id)}>
                      {r.label}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>
        )}
        {feedbackType === 'Paid' && (
          <div className="px-3 py-2 rounded-[6px] bg-[var(--bg-subtle)] text-[var(--text-muted)] text-[12px]">
            <strong>Type = Paid</strong> tags customer-reported payment for follow-up only; official settlement and POS clearance require verified bank payment import.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2 flex flex-col gap-1">
            <label htmlFor={`fb-detail-${caseRecord.id}`} className="text-[12px] font-medium text-[var(--text-secondary)]">
              Main Detailed Feedback *
            </label>
            <textarea
              id={`fb-detail-${caseRecord.id}`}
              rows={2}
              value={detailedFeedback}
              onChange={(e) => setDetailedFeedback(e.target.value)}
              placeholder="Summarize call outcome, commitment date, or visit remark…"
              className="focus-ring px-3 py-2 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
            {fieldErrors.detailed_feedback && <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.detailed_feedback}</span>}
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`fb-followup-${caseRecord.id}`} className="text-[12px] font-medium text-[var(--text-secondary)]">
              Next Follow-up {standardFeedback === 'PTP' || standardFeedback === 'Multiple PTP' || standardFeedback === 'CB' ? '(Suggested)' : '(Optional)'}
            </label>
            <input
              id={`fb-followup-${caseRecord.id}`}
              type="datetime-local"
              value={followUp}
              onChange={(e) => setFollowUp(e.target.value)}
              className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[13px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
            />
          </div>
        </div>

        {/* REF 1 & REF 2 Disposition Section */}
        <div className="pt-3 border-t border-[var(--border-default)] flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[var(--text-primary)]">
              REF 1 &amp; REF 2 Structured Feedback{' '}
              {mustProvideRefs ? (
                <span className="text-[var(--status-warn-fg)]">
                  (Required because Main is {standardFeedback})
                </span>
              ) : (
                <span className="font-normal text-[var(--text-muted)]">(Optional unless Main is RNR or Non Contactable)</span>
              )}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* REF 1 */}
            <div className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="font-semibold text-[var(--text-primary)]">
                  REF 1 {caseRecord.ref1_name ? `· ${caseRecord.ref1_name}` : ''}
                </span>
                <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                  {caseRecord.ref1_mobile ? `+91 ${caseRecord.ref1_mobile}` : 'No mobile'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="flex flex-col gap-1">
                  <label htmlFor={`ref1-avail-${caseRecord.id}`} className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Availability {mustProvideRefs ? '*' : ''}
                  </label>
                  <select
                    id={`ref1-avail-${caseRecord.id}`}
                    value={ref1Availability}
                    onChange={(e) => setRef1Availability(e.target.value)}
                    className="focus-ring min-h-[36px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  >
                    <option value="">Select…</option>
                    {AVAILABILITY_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.ref1_availability && <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.ref1_availability}</span>}
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor={`ref1-std-${caseRecord.id}`} className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Standard Feedback {mustProvideRefs ? '*' : ''}
                  </label>
                  <select
                    id={`ref1-std-${caseRecord.id}`}
                    value={ref1StandardFeedback}
                    onChange={(e) => {
                      const next = e.target.value;
                      setRef1StandardFeedback(next);
                      if (next !== 'Non Contactable') setRef1NcReason('');
                    }}
                    className="focus-ring min-h-[36px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  >
                    <option value="">Select…</option>
                    {STANDARD_FEEDBACK_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.ref1_standard_feedback && (
                    <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.ref1_standard_feedback}</span>
                  )}
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor={`ref1-nc-${caseRecord.id}`} className="text-[11px] font-medium text-[var(--text-secondary)]">
                    NC Reason {mustProvideRef1NcReason ? '*' : ''}
                  </label>
                  <select
                    id={`ref1-nc-${caseRecord.id}`}
                    disabled={!mustProvideRef1NcReason}
                    value={ref1NcReason}
                    onChange={(e) => setRef1NcReason(e.target.value)}
                    className="focus-ring min-h-[36px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)] disabled:opacity-50"
                  >
                    <option value="">{mustProvideRef1NcReason ? 'Select…' : 'N/A'}</option>
                    {NON_CONTACTABLE_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.ref1_non_contactable_reason && (
                    <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.ref1_non_contactable_reason}</span>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor={`ref1-det-${caseRecord.id}`} className="text-[11px] font-medium text-[var(--text-secondary)]">
                  REF 1 Detailed Feedback {mustProvideRefs ? '*' : ''}
                </label>
                <input
                  id={`ref1-det-${caseRecord.id}`}
                  value={ref1DetailedFeedback}
                  onChange={(e) => setRef1DetailedFeedback(e.target.value)}
                  placeholder="Call outcome on REF 1 number (or note if mobile missing)…"
                  className="focus-ring min-h-[36px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
                {fieldErrors.ref1_detailed_feedback && (
                  <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.ref1_detailed_feedback}</span>
                )}
              </div>
            </div>

            {/* REF 2 */}
            <div className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="font-semibold text-[var(--text-primary)]">
                  REF 2 {caseRecord.ref2_name ? `· ${caseRecord.ref2_name}` : ''}
                </span>
                <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                  {caseRecord.ref2_mobile ? `+91 ${caseRecord.ref2_mobile}` : 'No mobile'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="flex flex-col gap-1">
                  <label htmlFor={`ref2-avail-${caseRecord.id}`} className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Availability {mustProvideRefs ? '*' : ''}
                  </label>
                  <select
                    id={`ref2-avail-${caseRecord.id}`}
                    value={ref2Availability}
                    onChange={(e) => setRef2Availability(e.target.value)}
                    className="focus-ring min-h-[36px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  >
                    <option value="">Select…</option>
                    {AVAILABILITY_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.ref2_availability && <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.ref2_availability}</span>}
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor={`ref2-std-${caseRecord.id}`} className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Standard Feedback {mustProvideRefs ? '*' : ''}
                  </label>
                  <select
                    id={`ref2-std-${caseRecord.id}`}
                    value={ref2StandardFeedback}
                    onChange={(e) => {
                      const next = e.target.value;
                      setRef2StandardFeedback(next);
                      if (next !== 'Non Contactable') setRef2NcReason('');
                    }}
                    className="focus-ring min-h-[36px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                  >
                    <option value="">Select…</option>
                    {STANDARD_FEEDBACK_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.ref2_standard_feedback && (
                    <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.ref2_standard_feedback}</span>
                  )}
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor={`ref2-nc-${caseRecord.id}`} className="text-[11px] font-medium text-[var(--text-secondary)]">
                    NC Reason {mustProvideRef2NcReason ? '*' : ''}
                  </label>
                  <select
                    id={`ref2-nc-${caseRecord.id}`}
                    disabled={!mustProvideRef2NcReason}
                    value={ref2NcReason}
                    onChange={(e) => setRef2NcReason(e.target.value)}
                    className="focus-ring min-h-[36px] px-2 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)] disabled:opacity-50"
                  >
                    <option value="">{mustProvideRef2NcReason ? 'Select…' : 'N/A'}</option>
                    {NON_CONTACTABLE_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.ref2_non_contactable_reason && (
                    <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.ref2_non_contactable_reason}</span>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor={`ref2-det-${caseRecord.id}`} className="text-[11px] font-medium text-[var(--text-secondary)]">
                  REF 2 Detailed Feedback {mustProvideRefs ? '*' : ''}
                </label>
                <input
                  id={`ref2-det-${caseRecord.id}`}
                  value={ref2DetailedFeedback}
                  onChange={(e) => setRef2DetailedFeedback(e.target.value)}
                  placeholder="Call outcome on REF 2 number (or note if mobile missing)…"
                  className="focus-ring min-h-[36px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                />
                {fieldErrors.ref2_detailed_feedback && (
                  <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.ref2_detailed_feedback}</span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="submit" variant={allowSaveAndNext ? 'secondary' : 'primary'} size="sm" loading={submitting}>
            Save Feedback
          </Button>
          {allowSaveAndNext && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={submitting}
              onClick={() => void submitDisposition(true)}
            >
              Save &amp; Next Account
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
