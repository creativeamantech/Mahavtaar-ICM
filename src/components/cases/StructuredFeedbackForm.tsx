import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Eye,
  MessageSquarePlus,
  Phone,
  Save,
  Send,
  Settings2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useFeedbackOptions } from '../../hooks/useFeedbackOptions';
import { ApiRequestError, apiRequest } from '../../lib/api';
import {
  buildTelHref,
  buildWhatsAppHref,
  canSendWhatsAppReminder,
  isPhoneMasked,
  toIstYmd,
} from '../../lib/contactActions';
import { requiresNonContactableReason } from '../../lib/feedbackTaxonomy';
import type { CaseFeedbackRecord, CaseRecord } from '../../types/domain';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';
import { CustomFeedbackOptionsModal } from './CustomFeedbackOptionsModal';

type ContactSlot = 'MAIN' | 'REF1' | 'REF2';

interface SlotDraftState {
  availability: string;
  standardFeedback: string;
  nonContactableReason: string;
  detailedFeedback: string;
  feedbackType: string;
  releaseReasonId: string;
  followUp: string;
}

function createInitialSlotDraft(slot: ContactSlot, defaultReleaseId = ''): SlotDraftState {
  return {
    availability: 'Yes',
    standardFeedback: slot === 'MAIN' ? 'CB' : 'CB',
    nonContactableReason: '',
    detailedFeedback: '',
    feedbackType: 'Hold',
    releaseReasonId: defaultReleaseId,
    followUp: '',
  };
}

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
  allowSaveAndNext = false,
  onContactsUpdated,
  onSaved,
}: StructuredFeedbackFormProps) {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const { options: feedbackOptions, setOptions: setFeedbackOptions } = useFeedbackOptions();
  const [manageOptionsOpen, setManageOptionsOpen] = useState(false);

  // Inline REF 1 / REF 2 contact editing (never pre-fill masked XXXXXX1234 strings)
  const [editingContacts, setEditingContacts] = useState(false);
  const [ref1Name, setRef1Name] = useState(caseRecord.ref1_name ?? '');
  const [ref1Mobile, setRef1Mobile] = useState(
    isPhoneMasked(caseRecord.ref1_mobile) ? '' : (caseRecord.ref1_mobile ?? '')
  );
  const [ref2Name, setRef2Name] = useState(caseRecord.ref2_name ?? '');
  const [ref2Mobile, setRef2Mobile] = useState(
    isPhoneMasked(caseRecord.ref2_mobile) ? '' : (caseRecord.ref2_mobile ?? '')
  );
  const [savingContacts, setSavingContacts] = useState(false);

  // Per-slot Reveal-to-Dial & live call timer state
  const [revealedPhones, setRevealedPhones] = useState<Record<string, string>>({});
  const [revealingSlot, setRevealingSlot] = useState<ContactSlot | null>(null);
  const [activeCallSlot, setActiveCallSlot] = useState<ContactSlot | null>(null);
  const [activeCallStartedAt, setActiveCallStartedAt] = useState<string | null>(null);
  const [callElapsedSec, setCallElapsedSec] = useState(0);

  // Which contact card currently has its inline feedback panel expanded
  const [openFeedbackSlot, setOpenFeedbackSlot] = useState<ContactSlot | null>('MAIN');

  const [releaseReasons, setReleaseReasons] = useState<Array<{ id: number; label: string }>>([]);
  const [drafts, setDrafts] = useState<Record<ContactSlot, SlotDraftState>>({
    MAIN: createInitialSlotDraft('MAIN'),
    REF1: createInitialSlotDraft('REF1'),
    REF2: createInitialSlotDraft('REF2'),
  });

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    apiRequest<Array<{ id: number; label: string }>>('/release-reasons')
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res.data) ? res.data : [];
        setReleaseReasons(list);
        const firstId = list.length > 0 ? String(list[0].id) : '';
        if (firstId) {
          setDrafts((prev) => ({
            MAIN: { ...prev.MAIN, releaseReasonId: prev.MAIN.releaseReasonId || firstId },
            REF1: { ...prev.REF1, releaseReasonId: prev.REF1.releaseReasonId || firstId },
            REF2: { ...prev.REF2, releaseReasonId: prev.REF2.releaseReasonId || firstId },
          }));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Reset per-case state when switching accounts
  useEffect(() => {
    const firstId = releaseReasons[0] ? String(releaseReasons[0].id) : '';
    setEditingContacts(false);
    setRevealedPhones({});
    setActiveCallSlot(null);
    setActiveCallStartedAt(null);
    setCallElapsedSec(0);
    setOpenFeedbackSlot('MAIN');
    setRef1Name(caseRecord.ref1_name ?? '');
    setRef1Mobile(isPhoneMasked(caseRecord.ref1_mobile) ? '' : (caseRecord.ref1_mobile ?? ''));
    setRef2Name(caseRecord.ref2_name ?? '');
    setRef2Mobile(isPhoneMasked(caseRecord.ref2_mobile) ? '' : (caseRecord.ref2_mobile ?? ''));
    setDrafts({
      MAIN: createInitialSlotDraft('MAIN', firstId),
      REF1: createInitialSlotDraft('REF1', firstId),
      REF2: createInitialSlotDraft('REF2', firstId),
    });
    setFieldErrors({});
  }, [caseRecord.id, caseRecord.ref1_name, caseRecord.ref1_mobile, caseRecord.ref2_name, caseRecord.ref2_mobile]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const updateSlotDraft = (slot: ContactSlot, patch: Partial<SlotDraftState>) => {
    setDrafts((prev) => ({
      ...prev,
      [slot]: { ...prev[slot], ...patch },
    }));
  };

  const handleRevealPhone = async (slot: ContactSlot, openFormAfter = true) => {
    setRevealingSlot(slot);
    try {
      const res = await apiRequest<{ phone_number: string; started_at: string }>(
        `/cases/${caseRecord.id}/reveal-phone`,
        { method: 'POST', body: { slot } }
      );
      setRevealedPhones((prev) => ({ ...prev, [slot]: res.data.phone_number }));
      setActiveCallSlot(slot);
      setActiveCallStartedAt(res.data.started_at);
      if (openFormAfter) {
        setOpenFeedbackSlot(slot);
        setFieldErrors({});
      }
      window.dispatchEvent(new CustomEvent('mahavtaar:work-mode-refresh'));
      pushToast({
        kind: 'info',
        title: `${slot} Revealed · Call Timer Started`,
        message: `Inline feedback for ${slot} opened directly below.`,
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

  const mainMobileDisplay = revealedPhones.MAIN ?? caseRecord.mobile_number;
  const ref1MobileDisplay = revealedPhones.REF1 ?? caseRecord.ref1_mobile;
  const ref2MobileDisplay = revealedPhones.REF2 ?? caseRecord.ref2_mobile;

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
      const payloadBody: Record<string, string | null> = {
        ref1_name: ref1Name.trim() || null,
        ref2_name: ref2Name.trim() || null,
      };
      if (clean1) payloadBody.ref1_mobile = clean1;
      else if (!caseRecord.ref1_mobile) payloadBody.ref1_mobile = null;
      if (clean2) payloadBody.ref2_mobile = clean2;
      else if (!caseRecord.ref2_mobile) payloadBody.ref2_mobile = null;

      const res = await apiRequest<CaseRecord>(`/cases/${caseRecord.id}/contacts`, {
        method: 'PATCH',
        body: payloadBody,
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

  const validateSlot = (slot: ContactSlot, draft: SlotDraftState): Record<string, string> => {
    const errs: Record<string, string> = {};
    const needNc = requiresNonContactableReason(draft.standardFeedback);

    if (slot === 'MAIN') {
      if (!draft.availability) errs.availability = 'Select Main Availability.';
      if (!draft.standardFeedback) errs.standard_feedback = 'Select Main Standard Feedback.';
      if (needNc && !draft.nonContactableReason) {
        errs.non_contactable_reason = 'Select Non Contactable reason.';
      }
      if (!draft.detailedFeedback.trim()) errs.detailed_feedback = 'Detailed Feedback is required.';
      if (!draft.feedbackType) errs.feedback_type = 'Select Type (Paid, Hold, or Release).';
    } else if (slot === 'REF1') {
      if (!draft.availability) errs.ref1_availability = 'Select REF 1 Availability.';
      if (!draft.standardFeedback) errs.ref1_standard_feedback = 'Select REF 1 Standard Feedback.';
      if (needNc && !draft.nonContactableReason) {
        errs.ref1_non_contactable_reason = 'Select REF 1 Non Contactable reason.';
      }
      if (!draft.detailedFeedback.trim()) errs.ref1_detailed_feedback = 'REF 1 Detailed Feedback is required.';
    } else {
      if (!draft.availability) errs.ref2_availability = 'Select REF 2 Availability.';
      if (!draft.standardFeedback) errs.ref2_standard_feedback = 'Select REF 2 Standard Feedback.';
      if (needNc && !draft.nonContactableReason) {
        errs.ref2_non_contactable_reason = 'Select REF 2 Non Contactable reason.';
      }
      if (!draft.detailedFeedback.trim()) errs.ref2_detailed_feedback = 'REF 2 Detailed Feedback is required.';
    }
    return errs;
  };

  const submitSlotDisposition = async (slot: ContactSlot, saveAndNext = false) => {
    const draft = drafts[slot];
    const errs = validateSlot(slot, draft);
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      pushToast({
        kind: 'error',
        title: `Complete required ${slot} feedback fields`,
        message: Object.values(errs)[0],
      });
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const needNc = requiresNonContactableReason(draft.standardFeedback);
      const body: Record<string, unknown> = {
        dialed_slot: slot,
        next_follow_up_at: draft.followUp ? new Date(draft.followUp).toISOString() : null,
      };

      if (slot === 'MAIN') {
        body.availability = draft.availability;
        body.standard_feedback = draft.standardFeedback;
        body.non_contactable_reason = needNc ? draft.nonContactableReason : null;
        body.detailed_feedback = draft.detailedFeedback.trim();
        body.feedback_type = draft.feedbackType;
        if (draft.feedbackType === 'Release' && draft.releaseReasonId) {
          body.release_reason_id = Number(draft.releaseReasonId);
        }
      } else if (slot === 'REF1') {
        body.ref1_availability = draft.availability;
        body.ref1_standard_feedback = draft.standardFeedback;
        body.ref1_non_contactable_reason = needNc ? draft.nonContactableReason : null;
        body.ref1_detailed_feedback = draft.detailedFeedback.trim();
        if (draft.feedbackType) {
          body.feedback_type = draft.feedbackType;
        }
        if (draft.feedbackType === 'Release' && draft.releaseReasonId) {
          body.release_reason_id = Number(draft.releaseReasonId);
        }
      } else {
        body.ref2_availability = draft.availability;
        body.ref2_standard_feedback = draft.standardFeedback;
        body.ref2_non_contactable_reason = needNc ? draft.nonContactableReason : null;
        body.ref2_detailed_feedback = draft.detailedFeedback.trim();
        if (draft.feedbackType) {
          body.feedback_type = draft.feedbackType;
        }
        if (draft.feedbackType === 'Release' && draft.releaseReasonId) {
          body.release_reason_id = Number(draft.releaseReasonId);
        }
      }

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
          title: `${slot} feedback saved & Release Request opened`,
          message: res.data.auto_release_note ?? 'Case moved to RELEASE_REQUESTED.',
          requestId: res.requestId,
        });
      } else if (res.data.auto_release_status === 'SKIPPED' && res.data.auto_release_note) {
        pushToast({
          kind: 'info',
          title: `${slot} feedback recorded (Release skipped)`,
          message: res.data.auto_release_note,
          requestId: res.requestId,
        });
      } else {
        pushToast({
          kind: 'success',
          title: `${slot} feedback saved`,
          message: `Updated only ${slot}. Other contact numbers were kept unchanged.`,
          requestId: res.requestId,
        });
      }

      setActiveCallSlot(null);
      setActiveCallStartedAt(null);
      setCallElapsedSec(0);
      setRevealedPhones((prev) => {
        const next = { ...prev };
        delete next[slot];
        return next;
      });
      updateSlotDraft(slot, { detailedFeedback: '', followUp: '' });
      window.dispatchEvent(new CustomEvent('mahavtaar:work-mode-refresh'));
      await onSaved?.({ feedback: res.data, saveAndNext });
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.fields) setFieldErrors(err.fields);
        pushToast({
          kind: 'error',
          title: `Could not save ${slot} feedback`,
          message: err.message,
          requestId: err.requestId,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const slotsMeta: Array<{
    slot: ContactSlot;
    title: string;
    name: string;
    mobile: string | null | undefined;
    lastStd: string | null | undefined;
    lastAvail: string | null | undefined;
    lastNc: string | null | undefined;
    lastText: string | null | undefined;
  }> = [
    {
      slot: 'MAIN',
      title: 'MAIN CUSTOMER',
      name: caseRecord.customer_name,
      mobile: mainMobileDisplay,
      lastStd: caseRecord.last_standard_feedback,
      lastAvail: caseRecord.last_availability,
      lastNc: caseRecord.last_non_contactable_reason,
      lastText: caseRecord.last_feedback_text,
    },
    {
      slot: 'REF1',
      title: 'REF 1 CONTACT',
      name: caseRecord.ref1_name || 'Not recorded',
      mobile: ref1MobileDisplay,
      lastStd: caseRecord.last_ref1_standard_feedback,
      lastAvail: caseRecord.last_ref1_availability,
      lastNc: caseRecord.last_ref1_non_contactable_reason,
      lastText: caseRecord.last_ref1_feedback,
    },
    {
      slot: 'REF2',
      title: 'REF 2 CONTACT',
      name: caseRecord.ref2_name || 'Not recorded',
      mobile: ref2MobileDisplay,
      lastStd: caseRecord.last_ref2_standard_feedback,
      lastAvail: caseRecord.last_ref2_availability,
      lastNc: caseRecord.last_ref2_non_contactable_reason,
      lastText: caseRecord.last_ref2_feedback,
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
            3-Number Independent Dialer &amp; Inline Feedback
          </span>
          <span className="text-[11px] text-[var(--text-muted)]">
            Tap Reveal &amp; Dial on any number to call &amp; log feedback directly inside that card
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {user?.role === 'MANAGEMENT' && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setManageOptionsOpen(true)}
              iconLeft={<Settings2 className="w-3.5 h-3.5" />}
            >
              Manage Format
            </Button>
          )}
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
      </div>

      {/* Inline REF Contact Editor */}
      {editingContacts && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px] bg-[var(--bg-canvas)] p-3.5 rounded-[8px] border border-[var(--border-strong)]">
          <div className="flex flex-col gap-1">
            <label htmlFor={`ref1-name-${caseRecord.id}`} className="font-medium text-[var(--text-secondary)]">
              REF 1 Name
            </label>
            <input
              id={`ref1-name-${caseRecord.id}`}
              value={ref1Name}
              onChange={(e) => setRef1Name(e.target.value)}
              placeholder="Reference 1 name"
              className="focus-ring min-h-[38px] px-2.5 py-1 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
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
              placeholder={caseRecord.ref1_mobile ? `Keep ${caseRecord.ref1_mobile} or enter new 10 digits` : '10-digit mobile'}
              className="focus-ring min-h-[38px] px-2.5 py-1 font-mono rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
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
              className="focus-ring min-h-[38px] px-2.5 py-1 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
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
              placeholder={caseRecord.ref2_mobile ? `Keep ${caseRecord.ref2_mobile} or enter new 10 digits` : '10-digit mobile'}
              className="focus-ring min-h-[38px] px-2.5 py-1 font-mono rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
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

      {/* 3 Independent Contact Slot Cards */}
      <div className="flex flex-col gap-2.5">
        {slotsMeta.map((info) => {
          const { slot } = info;
          const masked = isPhoneMaskedVal(info.mobile);
          const telHref = !masked && info.mobile ? buildTelHref(info.mobile) : null;
          const waCase = slot === 'MAIN' ? { ...caseRecord, mobile_number: info.mobile || '' } : null;
          const waHref = waCase && !masked ? buildWhatsAppHref(waCase) : null;
          const waCheck = waCase ? canSendWhatsAppReminder(waCase) : null;
          const isTimerActive = activeCallSlot === slot && Boolean(activeCallStartedAt);
          const isOpen = openFeedbackSlot === slot;
          const draft = drafts[slot];
          const needNc = requiresNonContactableReason(draft.standardFeedback);
          const worked = Boolean(info.lastStd);

          const availErr =
            slot === 'MAIN' ? fieldErrors.availability : slot === 'REF1' ? fieldErrors.ref1_availability : fieldErrors.ref2_availability;
          const stdErr =
            slot === 'MAIN' ? fieldErrors.standard_feedback : slot === 'REF1' ? fieldErrors.ref1_standard_feedback : fieldErrors.ref2_standard_feedback;
          const ncErr =
            slot === 'MAIN'
              ? fieldErrors.non_contactable_reason
              : slot === 'REF1'
                ? fieldErrors.ref1_non_contactable_reason
                : fieldErrors.ref2_non_contactable_reason;
          const detErr =
            slot === 'MAIN' ? fieldErrors.detailed_feedback : slot === 'REF1' ? fieldErrors.ref1_detailed_feedback : fieldErrors.ref2_detailed_feedback;

          return (
            <div
              key={slot}
              className={`rounded-[8px] border transition-colors ${
                isOpen
                  ? 'border-[var(--brand-primary)] bg-[var(--bg-surface)]'
                  : 'border-[var(--border-default)] bg-[var(--bg-canvas)]'
              }`}
            >
              {/* Contact Row Header */}
              <div className="p-3 flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0 flex flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      {info.title}
                    </span>
                    {worked ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)] text-[10.5px] font-semibold">
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        {info.lastAvail ?? '—'} · {info.lastStd}
                        {info.lastNc ? ` (${info.lastNc})` : ''}
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-[4px] bg-[var(--bg-subtle)] text-[var(--text-muted)] text-[10.5px] font-medium">
                        Not Worked Yet
                      </span>
                    )}
                    {isTimerActive && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[11px] font-mono font-semibold">
                        <Clock className="w-3 h-3 animate-pulse" aria-hidden="true" />
                        Live {formatCallElapsed(callElapsedSec)}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[13px]">
                    <span className="font-semibold text-[var(--text-primary)]">{info.name}</span>
                    <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                      {info.mobile ? `+91 ${info.mobile}` : 'No mobile recorded'}
                    </span>
                  </div>
                  {info.lastText && (
                    <div className="text-[11.5px] text-[var(--text-muted)] truncate max-w-[540px]">
                      Last {slot} note: {info.lastText}
                    </div>
                  )}
                </div>

                {/* Slot Actions: Reveal & Dial / Call / WhatsApp / Inline Feedback Toggle */}
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {info.mobile ? (
                    masked ? (
                      <button
                        type="button"
                        disabled={revealingSlot === slot}
                        onClick={() => void handleRevealPhone(slot, true)}
                        className="focus-ring min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-[12px] font-medium cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        {revealingSlot === slot ? 'Revealing…' : `Reveal & Dial ${slot}`}
                      </button>
                    ) : (
                      <>
                        {telHref && (
                          <a
                            href={telHref}
                            onClick={() => {
                              setOpenFeedbackSlot(slot);
                              if (!activeCallStartedAt || activeCallSlot !== slot) {
                                void handleRevealPhone(slot, true);
                              }
                            }}
                            className="focus-ring min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] no-underline"
                          >
                            <Phone className="w-3.5 h-3.5" aria-hidden="true" /> Call
                          </a>
                        )}
                        {slot === 'MAIN' && (
                          waHref ? (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open pre-filled WhatsApp payment reminder"
                              className="focus-ring min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] no-underline"
                            >
                              <Send className="w-3.5 h-3.5" aria-hidden="true" /> WA Reminder
                            </a>
                          ) : (
                            <span
                              title={waCheck?.reason ?? 'WhatsApp unavailable'}
                              className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-subtle)] text-[11.5px] text-[var(--text-muted)] opacity-60 cursor-not-allowed"
                            >
                              <Send className="w-3.5 h-3.5" aria-hidden="true" /> WA Off
                            </span>
                          )
                        )}
                      </>
                    )
                  ) : (
                    canEditContacts && (
                      <button
                        type="button"
                        onClick={() => setEditingContacts(true)}
                        className="focus-ring min-h-[36px] px-2.5 py-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[11.5px] text-[var(--brand-primary)] font-medium cursor-pointer"
                      >
                        + Add Mobile
                      </button>
                    )
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setFieldErrors({});
                      setOpenFeedbackSlot(isOpen ? null : slot);
                    }}
                    className={`focus-ring min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] text-[12px] font-medium cursor-pointer border ${
                      isOpen
                        ? 'bg-[var(--brand-tint)] border-[var(--brand-primary)] text-[var(--brand-primary)]'
                        : 'bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />
                    {isOpen ? 'Hide Form' : 'Log Feedback'}
                    {isOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Inline Slot Feedback Form (Directly inside dialed contact card) */}
              {isOpen && (
                <form
                  onSubmit={(e: FormEvent) => {
                    e.preventDefault();
                    void submitSlotDisposition(slot, false);
                  }}
                  className="p-3.5 pt-3 border-t border-[var(--border-default)] bg-[var(--bg-canvas)]/60 flex flex-col gap-3 rounded-b-[8px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                    <span className="font-semibold text-[var(--brand-primary)]">
                      Logging {slot} Outcome Only (does not overwrite {slot === 'MAIN' ? 'REF 1 / REF 2' : slot === 'REF1' ? 'MAIN / REF 2' : 'MAIN / REF 1'})
                    </span>
                    {isTimerActive && (
                      <span className="font-mono text-[var(--status-warn-fg)] font-semibold">
                        Call Timer: {formatCallElapsed(callElapsedSec)}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    <div className="flex flex-col gap-1">
                      <label htmlFor={`slot-${slot}-avail-${caseRecord.id}`} className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                        Availability *
                      </label>
                      <select
                        id={`slot-${slot}-avail-${caseRecord.id}`}
                        value={draft.availability}
                        onChange={(e) => updateSlotDraft(slot, { availability: e.target.value })}
                        className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[12.5px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                      >
                        {feedbackOptions.availability_options.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                      {availErr && <span className="text-[11px] text-[var(--status-danger-fg)]">{availErr}</span>}
                    </div>

                    <div className="flex flex-col gap-1">
                      <label htmlFor={`slot-${slot}-std-${caseRecord.id}`} className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                        Standard Feedback *
                      </label>
                      <select
                        id={`slot-${slot}-std-${caseRecord.id}`}
                        value={draft.standardFeedback}
                        onChange={(e) => {
                          const next = e.target.value;
                          const patch: Partial<SlotDraftState> = { standardFeedback: next };
                          if (next !== 'Non Contactable') patch.nonContactableReason = '';
                          if ((next === 'PTP' || next === 'Multiple PTP' || next === 'CB') && !draft.followUp) {
                            patch.followUp = suggestTomorrowFollowUpLocal();
                          }
                          updateSlotDraft(slot, patch);
                        }}
                        className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[12.5px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                      >
                        {feedbackOptions.standard_feedback_options.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                      {stdErr && <span className="text-[11px] text-[var(--status-danger-fg)]">{stdErr}</span>}
                    </div>

                    <div className="flex flex-col gap-1">
                      <label htmlFor={`slot-${slot}-nc-${caseRecord.id}`} className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                        NC Reason {needNc ? '*' : '(If NC)'}
                      </label>
                      <select
                        id={`slot-${slot}-nc-${caseRecord.id}`}
                        disabled={!needNc}
                        value={draft.nonContactableReason}
                        onChange={(e) => updateSlotDraft(slot, { nonContactableReason: e.target.value })}
                        className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[12.5px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)] disabled:opacity-50"
                      >
                        <option value="">{needNc ? 'Select reason…' : 'N/A'}</option>
                        {feedbackOptions.non_contactable_reasons.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                      {ncErr && <span className="text-[11px] text-[var(--status-danger-fg)]">{ncErr}</span>}
                    </div>

                    <div className="flex flex-col gap-1">
                      <label htmlFor={`slot-${slot}-type-${caseRecord.id}`} className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                        Case Action Tag *
                      </label>
                      <select
                        id={`slot-${slot}-type-${caseRecord.id}`}
                        value={draft.feedbackType}
                        onChange={(e) => updateSlotDraft(slot, { feedbackType: e.target.value })}
                        className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[12.5px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                      >
                        {feedbackOptions.feedback_type_options.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      {fieldErrors.feedback_type && (
                        <span className="text-[11px] text-[var(--status-danger-fg)]">{fieldErrors.feedback_type}</span>
                      )}
                    </div>
                  </div>

                  {draft.feedbackType === 'Release' && (
                    <div className="p-2.5 rounded-[6px] border border-[var(--status-warn-fg)]/30 bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] text-[12px] flex flex-wrap items-center gap-2">
                      <span className="font-semibold">Release to Pool Reason:</span>
                      <select
                        aria-label="Release Reason"
                        value={draft.releaseReasonId}
                        onChange={(e) => updateSlotDraft(slot, { releaseReasonId: e.target.value })}
                        className="focus-ring min-h-[34px] px-2.5 py-1 text-[12px] rounded-[6px] bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-strong)] flex-1 min-w-[200px]"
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
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2 flex flex-col gap-1">
                      <label htmlFor={`slot-${slot}-det-${caseRecord.id}`} className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                        {slot} Call Outcome Notes *
                      </label>
                      <textarea
                        id={`slot-${slot}-det-${caseRecord.id}`}
                        rows={2}
                        value={draft.detailedFeedback}
                        onChange={(e) => updateSlotDraft(slot, { detailedFeedback: e.target.value })}
                        placeholder={`Summarize conversation on ${slot} number…`}
                        className="focus-ring px-3 py-2 text-[12.5px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                      />
                      {detErr && <span className="text-[11px] text-[var(--status-danger-fg)]">{detErr}</span>}
                    </div>

                    <div className="flex flex-col gap-1">
                      <label htmlFor={`slot-${slot}-fu-${caseRecord.id}`} className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                        Next Follow-up {draft.standardFeedback === 'PTP' || draft.standardFeedback === 'CB' ? '(Suggested)' : '(Optional)'}
                      </label>
                      <input
                        id={`slot-${slot}-fu-${caseRecord.id}`}
                        type="datetime-local"
                        value={draft.followUp}
                        onChange={(e) => updateSlotDraft(slot, { followUp: e.target.value })}
                        className="focus-ring min-h-[38px] px-2.5 py-1.5 text-[12.5px] rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-strong)]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      type="submit"
                      variant={allowSaveAndNext ? 'secondary' : 'primary'}
                      size="sm"
                      loading={submitting}
                    >
                      Save {slot} Feedback
                    </Button>
                    {allowSaveAndNext && (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        loading={submitting}
                        onClick={() => void submitSlotDisposition(slot, true)}
                      >
                        Save {slot} &amp; Next Account
                      </Button>
                    )}
                  </div>
                </form>
              )}
            </div>
          );
        })}
      </div>

      {user?.role === 'MANAGEMENT' && (
        <CustomFeedbackOptionsModal
          open={manageOptionsOpen}
          onClose={() => setManageOptionsOpen(false)}
          onUpdated={(next) => setFeedbackOptions(next)}
        />
      )}
    </div>
  );
}
