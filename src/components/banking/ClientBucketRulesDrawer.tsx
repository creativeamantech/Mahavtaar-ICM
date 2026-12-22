import { useCallback, useEffect, useMemo, useState } from 'react';
import { RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Drawer } from '../ui/Drawer';
import { useToast } from '../ui/Toast';
import { ApiRequestError, apiRequest, generateIdempotencyKey } from '../../lib/api';
import type { ClientBucketRuleRecord, ClientRecord } from '../../types/domain';

interface ClientBucketRulesDrawerProps {
  open: boolean;
  onClose: () => void;
  clientId: number | null;
  clients?: ClientRecord[];
  onSaved?: () => void;
}

const IDFC_DEFAULTS: Record<string, { display_label: string; required_emis: number }> = {
  B0: { display_label: 'Bucket 0 / X (1 EMI)', required_emis: 1 },
  B1: { display_label: 'Bucket 1 (2 EMIs)', required_emis: 2 },
  B2: { display_label: 'Bucket 2 (3 EMIs)', required_emis: 3 },
  B3: { display_label: 'Bucket 3 (4 EMIs)', required_emis: 4 },
  B4: { display_label: 'Bucket 4 (5 EMIs)', required_emis: 5 },
  B5: { display_label: 'Bucket 5 (6 EMIs)', required_emis: 6 },
  'B6+': { display_label: 'Bucket 6+ (6 EMIs)', required_emis: 6 },
  RECOVERY: { display_label: 'Recovery (1 EMI)', required_emis: 1 },
  CROSS_SELL: { display_label: 'Cross-Sell (1 EMI)', required_emis: 1 },
};

export function ClientBucketRulesDrawer({
  open,
  onClose,
  clientId,
  clients = [],
  onSaved,
}: ClientBucketRulesDrawerProps) {
  const { pushToast } = useToast();
  const [activeClientId, setActiveClientId] = useState<number | null>(clientId);
  const [clientName, setClientName] = useState<string>('');
  const [rules, setRules] = useState<ClientBucketRuleRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (clientId) {
      setActiveClientId(clientId);
    } else if (clients.length > 0) {
      setActiveClientId((prev) => prev ?? clients[0].id);
    }
  }, [open, clientId, clients]);

  const loadRules = useCallback(async () => {
    if (!open || !activeClientId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{
        client: { id: number; name: string; code: string };
        rules: ClientBucketRuleRecord[];
      }>(`/clients/${activeClientId}/bucket-rules`);
      setClientName(`${res.data.client.name} (${res.data.client.code})`);
      setRules(res.data.rules);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Unable to load bucket rules.');
    } finally {
      setLoading(false);
    }
  }, [open, activeClientId]);

  useEffect(() => {
    loadRules();
  }, [loadRules]);

  const updateRule = (idx: number, patch: Partial<ClientBucketRuleRecord>) => {
    setRules((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const handleResetIdfcDefaults = () => {
    setRules((prev) =>
      prev.map((r) => {
        const def = IDFC_DEFAULTS[r.bucket_code];
        return {
          ...r,
          display_label: def ? def.display_label : r.display_label,
          required_emis: def ? def.required_emis : r.required_emis,
          main_min_emis: 1,
          team_min_emis: 1,
          rollback_min_emis: 2,
          main_allows_pos_clear: true,
          team_allows_pos_clear: false,
          main_rollback_allows_pos_clear: true,
          team_rollback_allows_pos_clear: false,
          settlement_counts_for_main: true,
          settlement_counts_for_team: true,
          rollback_excludes_settlement: true,
          foreclosure_counts_for_main: true,
          foreclosure_counts_for_team: true,
        };
      })
    );
    pushToast({
      kind: 'info',
      title: 'IDFC defaults applied to draft',
      message: 'Review values and click Save Rules to persist.',
    });
  };

  const handleCommitSave = async () => {
    if (!activeClientId) return;
    setSaving(true);
    try {
      const res = await apiRequest<{
        client: { id: number; name: string; code: string };
        rules: ClientBucketRuleRecord[];
      }>(`/clients/${activeClientId}/bucket-rules`, {
        method: 'PUT',
        idempotencyKey: generateIdempotencyKey(),
        body: { rules },
      });
      setRules(res.data.rules);
      setConfirmOpen(false);
      pushToast({
        kind: 'success',
        title: 'Client bucket rules saved',
        message: `Updated ${res.data.rules.length} bucket rules for ${res.data.client.name}.`,
        requestId: res.requestId,
      });
      onSaved?.();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Failed to save bucket rules',
        message: err instanceof ApiRequestError ? err.message : 'Server error',
      });
    } finally {
      setSaving(false);
    }
  };

  const activeCount = useMemo(() => rules.filter((r) => r.is_active).length, [rules]);

  return (
    <>
      <Drawer
        open={open}
        onClose={onClose}
        title="Client & Bucket EMI Resolution Rules"
        subtitle={clientName || 'Configure IDFC / client-specific EMI thresholds and Main vs Team KPI logic'}
        widthClass="w-full sm:w-[780px] lg:w-[920px]"
        headerActions={
          <Button
            variant="secondary"
            size="sm"
            onClick={handleResetIdfcDefaults}
            disabled={loading || rules.length === 0}
            iconLeft={<RotateCcw className="w-3.5 h-3.5" />}
          >
            IDFC Defaults
          </Button>
        }
        footer={
          <>
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              Close
            </Button>
            <Button
              variant="primary"
              onClick={() => setConfirmOpen(true)}
              disabled={loading || rules.length === 0}
              loading={saving}
              iconLeft={<Save className="w-4 h-4" />}
            >
              Save Bucket Rules
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {clients.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-canvas)]">
              <div className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                <SlidersHorizontal className="w-4 h-4 text-[var(--brand-primary)]" />
                <span>Client Configuration Scope:</span>
              </div>
              <select
                aria-label="Select client for bucket rules"
                value={activeClientId ?? ''}
                onChange={(e) => setActiveClientId(Number(e.target.value))}
                className="focus-ring min-h-[34px] px-2.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] text-[var(--text-primary)]"
              >
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-subtle)]/50 text-[12px] text-[var(--text-secondary)] leading-relaxed">
            <strong>Banking Formula Rules:</strong> <strong>DAC</strong>, <strong>ECS</strong>, and{' '}
            <strong>SPECIAL</strong> remain categorized separately while{' '}
            <code className="font-mono">Total Paid = DAC + ECS + SPECIAL</code>.{' '}
            <code className="font-mono">Total EMI = Total Paid / EMI</code>; remaining balances subtract Total Paid from
            POS &amp; Approx. Foreclosure; and POS-capped full EMIs use{' '}
            <code className="font-mono">floor(min(Total Paid, POS) / EMI)</code>. <strong>Main</strong> counts
            POS-clear resolution even below 1 EMI, whereas <strong>Team</strong> requires full EMI threshold.{' '}
            <strong>Rollback KPI</strong> tracks 2+ EMIs / Foreclosure and always excludes Settlements.
          </div>

          {error && (
            <div className="p-3 rounded-[8px] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] text-[13px]">
              {error}
            </div>
          )}

          {loading ? (
            <div className="space-y-2 animate-pulse">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-10 rounded bg-[var(--bg-subtle)]" />
              ))}
            </div>
          ) : (
            <div className="border border-[var(--border-default)] rounded-[8px] overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
                    <th className="py-2.5 px-3">Bucket</th>
                    <th className="py-2.5 px-2 text-right">Req. EMIs</th>
                    <th className="py-2.5 px-2 text-right">Main Min</th>
                    <th className="py-2.5 px-2 text-right">Team Min</th>
                    <th className="py-2.5 px-2 text-right">RB Min</th>
                    <th className="py-2.5 px-2 text-center">Main POS Clr</th>
                    <th className="py-2.5 px-2 text-center">Team POS Clr</th>
                    <th className="py-2.5 px-2 text-center">Settle→Main</th>
                    <th className="py-2.5 px-2 text-center">Settle→Team</th>
                    <th className="py-2.5 px-2 text-center">RB Excl Settle</th>
                    <th className="py-2.5 px-2 text-center">FC→Both</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {rules.map((r, idx) => (
                    <tr key={r.bucket_code} className="hover:bg-[var(--bg-subtle)]/40">
                      <td className="py-2 px-3 whitespace-nowrap">
                        <div className="font-mono font-semibold text-[var(--text-primary)]">{r.bucket_code}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{r.display_label}</div>
                      </td>
                      <td className="py-2 px-2 text-right">
                        <input
                          type="number"
                          min={1}
                          max={24}
                          aria-label={`${r.bucket_code} required EMIs`}
                          value={r.required_emis}
                          onChange={(e) =>
                            updateRule(idx, { required_emis: Math.max(1, Number(e.target.value) || 1) })
                          }
                          className="focus-ring w-14 text-right tabular-nums px-1.5 py-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[12px]"
                        />
                      </td>
                      <td className="py-2 px-2 text-right">
                        <input
                          type="number"
                          min={1}
                          max={24}
                          aria-label={`${r.bucket_code} main min EMIs`}
                          value={r.main_min_emis}
                          onChange={(e) =>
                            updateRule(idx, { main_min_emis: Math.max(1, Number(e.target.value) || 1) })
                          }
                          className="focus-ring w-14 text-right tabular-nums px-1.5 py-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[12px]"
                        />
                      </td>
                      <td className="py-2 px-2 text-right">
                        <input
                          type="number"
                          min={1}
                          max={24}
                          aria-label={`${r.bucket_code} team min EMIs`}
                          value={r.team_min_emis}
                          onChange={(e) =>
                            updateRule(idx, { team_min_emis: Math.max(1, Number(e.target.value) || 1) })
                          }
                          className="focus-ring w-14 text-right tabular-nums px-1.5 py-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[12px]"
                        />
                      </td>
                      <td className="py-2 px-2 text-right">
                        <input
                          type="number"
                          min={1}
                          max={24}
                          aria-label={`${r.bucket_code} rollback min EMIs`}
                          value={r.rollback_min_emis}
                          onChange={(e) =>
                            updateRule(idx, { rollback_min_emis: Math.max(1, Number(e.target.value) || 2) })
                          }
                          className="focus-ring w-14 text-right tabular-nums px-1.5 py-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[12px]"
                        />
                      </td>
                      <td className="py-2 px-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${r.bucket_code} main allows POS clear`}
                          checked={r.main_allows_pos_clear}
                          onChange={(e) => updateRule(idx, { main_allows_pos_clear: e.target.checked })}
                        />
                      </td>
                      <td className="py-2 px-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${r.bucket_code} team allows POS clear`}
                          checked={r.team_allows_pos_clear}
                          onChange={(e) => updateRule(idx, { team_allows_pos_clear: e.target.checked })}
                        />
                      </td>
                      <td className="py-2 px-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${r.bucket_code} settlement counts for main`}
                          checked={r.settlement_counts_for_main}
                          onChange={(e) => updateRule(idx, { settlement_counts_for_main: e.target.checked })}
                        />
                      </td>
                      <td className="py-2 px-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${r.bucket_code} settlement counts for team`}
                          checked={r.settlement_counts_for_team}
                          onChange={(e) => updateRule(idx, { settlement_counts_for_team: e.target.checked })}
                        />
                      </td>
                      <td className="py-2 px-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${r.bucket_code} rollback excludes settlement`}
                          checked={r.rollback_excludes_settlement}
                          onChange={(e) => updateRule(idx, { rollback_excludes_settlement: e.target.checked })}
                        />
                      </td>
                      <td className="py-2 px-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${r.bucket_code} foreclosure counts for both`}
                          checked={r.foreclosure_counts_for_main && r.foreclosure_counts_for_team}
                          onChange={(e) =>
                            updateRule(idx, {
                              foreclosure_counts_for_main: e.target.checked,
                              foreclosure_counts_for_team: e.target.checked,
                            })
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Drawer>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={handleCommitSave}
        title="Confirm Client Bucket Rule Update"
        description="Saving these rules immediately recalculates Main Paid POS, Team Paid POS, Rollback KPIs, and EMI shortfall views for this client."
        impactSummary={[
          { label: 'Client Scope', value: clientName || `#${activeClientId ?? ''}` },
          { label: 'Active Bucket Rules', value: `${activeCount} of ${rules.length}` },
          { label: 'Audit Action', value: 'CLIENT_BUCKET_RULES_UPDATED' },
        ]}
        confirmLabel="Save & Recalculate KPIs"
        confirmVariant="primary"
      />
    </>
  );
}
