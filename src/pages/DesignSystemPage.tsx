import { useState } from 'react';
import { Briefcase, Check, PhoneCall, Plus, Trash2 } from 'lucide-react';
import {
  BrandSpectrumBar,
  MAHAVTAAR_SPECTRUM_COLORS,
  MahavtaarLogo,
} from '../components/brand/MahavtaarLogo';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/ErrorState';
import { SelectInput, TextInput, TextareaInput } from '../components/ui/FormFields';
import { KpiCard } from '../components/ui/KpiCard';
import { LoadingState } from '../components/ui/LoadingState';
import { StatusBadge, type DomainStatus } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { formatINR, formatINRCompact, formatISTDateTime } from '../lib/format';

interface SampleRow {
  id: number;
  agreement: string;
  customer: string;
  bucket: string;
  pos: string;
  status: DomainStatus;
}

const ALL_STATUSES: DomainStatus[] = [
  'ACTIVE',
  'INACTIVE',
  'MANAGEMENT',
  'EMPLOYEE',
  'PAID',
  'UNPAID',
  'PENDING_REVIEW',
  'UNASSIGNED',
  'RELEASE_REQUESTED',
  'READY_TO_ASSIGN',
  'ALREADY_PAID',
  'CONFIRMED_SETTLED',
  'ATTRIBUTED',
  'RESTRICTED',
  'DAC',
  'ECS',
  'SPECIAL',
];

const SAMPLE_ROWS: SampleRow[] = [
  {
    id: 1,
    agreement: '187329802',
    customer: 'रवि कुमार / Ravi Kumar',
    bucket: 'BKT 1',
    pos: '482000.00',
    status: 'ACTIVE',
  },
  {
    id: 2,
    agreement: '178868190',
    customer: 'सुनीता देवी / Sunita Devi',
    bucket: 'BKT 2',
    pos: '1234567.00',
    status: 'PAID',
  },
  {
    id: 3,
    agreement: '184963696',
    customer: 'मोहन लाल / Mohan Lal',
    bucket: 'BKT 3',
    pos: '95400.50',
    status: 'READY_TO_ASSIGN',
  },
];

export function DesignSystemPage() {
  const { pushToast } = useToast();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState('overview');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Array<string | number>>([]);
  const [presetKey, setPresetKey] = useState('all');

  const columns: DataTableColumn<SampleRow>[] = [
    {
      key: 'agreement',
      header: 'Agreement ID',
      hideable: false,
      render: (r) => <span className="font-mono font-medium">{r.agreement}</span>,
      footerRender: () => <span>Total</span>,
    },
    {
      key: 'customer',
      header: 'Customer (EN / HI)',
      render: (r) => <span>{r.customer}</span>,
    },
    {
      key: 'bucket',
      header: 'Bucket',
      render: (r) => <span className="tabular-nums">{r.bucket}</span>,
    },
    {
      key: 'pos',
      header: 'POS',
      align: 'right',
      render: (r) => <span>{formatINR(r.pos)}</span>,
      footerRender: () => <span>{formatINR('1811967.50')}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
  ];

  return (
    <div className="flex flex-col gap-6 max-w-[1280px]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            Mahavtaar Design System
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Private banking operations tokens, self-hosted IBM Plex Sans + Devanagari, Indian
            formatting, and all ten canonical UI components.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)] tabular-nums">
          <span className="px-2.5 py-1 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-surface)]">
            Radii: 4px · 8px · 12px
          </span>
          <span className="px-2.5 py-1 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-surface)]">
            Grid: 4/8px
          </span>
        </div>
      </div>

      {/* 0. Official Mahavtaar Brand Identity */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[12px] overflow-hidden">
        <BrandSpectrumBar heightClass="h-[3px]" />
        <div className="p-4 sm:p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
              0. Official Mahavtaar Brand Identity &amp; Full Spectrum
            </h2>
            <span className="text-[12px] text-[var(--text-muted)]">
              Original multicolour emblem preserved in white rounded tile across light &amp; dark surfaces
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-4 rounded-[8px] border border-[#E5EAF1] bg-[#FFFFFF] flex items-center justify-between gap-3">
              <MahavtaarLogo
                size="lg"
                titleClassName="text-[#172033]"
                subtitleClassName="text-[#5A677A]"
              />
              <span className="text-[11px] font-medium text-[#5A677A]">Light Sidebar Lockup</span>
            </div>
            <div className="p-4 rounded-[8px] border border-[#1F2937] bg-[#111827] flex items-center justify-between gap-3">
              <MahavtaarLogo
                size="lg"
                titleClassName="text-[#FFFFFF]"
                subtitleClassName="text-[#94A3B8]"
              />
              <span className="text-[11px] font-medium text-[#94A3B8]">Dark Sidebar Lockup</span>
            </div>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2">
            {MAHAVTAAR_SPECTRUM_COLORS.map((c) => (
              <div
                key={c.name}
                className="border border-[var(--border-default)] rounded-[8px] p-2 flex flex-col gap-1.5 bg-[var(--bg-canvas)]"
              >
                <span
                  style={{ backgroundColor: `var(${c.cssVar})` }}
                  className="w-full h-5 rounded-[4px] border border-[var(--border-default)]"
                />
                <div className="text-[11px] font-semibold text-[var(--text-primary)] leading-none">
                  {c.name}
                </div>
                <div className="text-[10px] font-mono text-[var(--text-muted)]">{c.hex}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 1. Tokens, Brand & Accent Rules */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
            1. Color Discipline &amp; Typography
          </h2>
          <span className="text-[12px] text-[var(--text-muted)]">
            Restrained spectrum accents · Target Runway fill strictly non-text
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="border border-[var(--border-default)] rounded-[8px] p-3 flex items-center gap-3">
            <span
              style={{ backgroundColor: '#3730A3' }}
              className="w-9 h-9 rounded-[4px] shrink-0 border border-[var(--border-default)]"
            />
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-[var(--text-primary)]">Primary Indigo</div>
              <div className="text-[12px] font-mono text-[var(--text-muted)]">#3730A3</div>
            </div>
          </div>

          <div className="border border-[var(--border-default)] rounded-[8px] p-3 flex flex-col gap-2">
            <div className="flex items-center gap-3">
              <span
                style={{ backgroundColor: 'var(--brand-accent)' }}
                className="w-9 h-9 rounded-[4px] shrink-0 border border-[var(--border-default)]"
              />
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                  Target Progress Only
                </div>
                <div className="text-[12px] font-mono text-[var(--text-muted)]">#F59E0B</div>
              </div>
            </div>
            <div className="h-2 w-full rounded-[4px] bg-[var(--brand-accent-track)] overflow-hidden">
              <div className="h-full w-2/3 bg-[var(--brand-accent)]" />
            </div>
          </div>

          <div className="border border-[var(--border-default)] rounded-[8px] p-3 flex flex-col justify-center">
            <div className="text-[12px] text-[var(--text-muted)]">Tabular INR &amp; IST</div>
            <div className="text-[15px] font-semibold text-[var(--text-primary)] tabular-nums mt-0.5">
              {formatINR('1234567.00')}
            </div>
            <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">
              {formatISTDateTime('2026-12-21T10:15:00Z')}
            </div>
          </div>

          <div className="border border-[var(--border-default)] rounded-[8px] p-3 flex flex-col justify-center">
            <div className="text-[12px] text-[var(--text-muted)]">Devanagari + Latin</div>
            <div className="text-[14px] font-semibold text-[var(--text-primary)] mt-0.5 truncate">
              महावतार केस मैनेजर
            </div>
            <div className="text-[12px] text-[var(--text-secondary)] mt-0.5 truncate">
              IBM Plex Sans + Devanagari
            </div>
          </div>
        </div>
      </section>

      {/* 2. Button */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 sm:p-5 flex flex-col gap-3">
        <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">2. Button</h2>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="primary" iconLeft={<Plus className="w-4 h-4" />}>
            Primary Action
          </Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger" iconLeft={<Trash2 className="w-4 h-4" />}>
            Danger
          </Button>
          <Button variant="primary" loading>
            Saving…
          </Button>
          <Button variant="secondary" size="touch" iconLeft={<PhoneCall className="w-4 h-4" />}>
            44px Mobile Touch
          </Button>
          <Button variant="secondary" size="sm">
            Small
          </Button>
          <Button variant="link">Link button</Button>
        </div>
      </section>

      {/* 3. Input */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 sm:p-5 flex flex-col gap-3">
        <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
          3. Input (Text, Select, Textarea)
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <TextInput
            id="ds-ok"
            label="Agreement ID"
            required
            placeholder="e.g. 187329802"
            hint="44px touch height on mobile"
          />
          <TextInput
            id="ds-err"
            label="With Validation Error"
            required
            defaultValue="invalid-utr"
            error="Enter a valid 12-character bank UTR reference."
          />
          <SelectInput id="ds-sel" label="Role Scope" required>
            <option value="EMPLOYEE">Employee</option>
            <option value="MANAGEMENT">Management</option>
          </SelectInput>
        </div>
        <TextareaInput
          id="ds-note"
          label="Executive Field Note"
          placeholder="Borrower requested follow-up at 5:30 PM IST / ग्राहक ने शाम को कॉल करने को कहा"
          rows={2}
        />
      </section>

      {/* 4. Badge */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 sm:p-5 flex flex-col gap-3">
        <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
          4. Badge (Icon + Text + AA Contrast)
        </h2>
        <div className="flex flex-wrap gap-2">
          {ALL_STATUSES.map((s) => (
            <StatusBadge key={s} status={s} />
          ))}
        </div>
      </section>

      {/* 5. KPI */}
      <section className="flex flex-col gap-3">
        <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
          5. KPI (Populated, Loading, Error)
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiCard
            label="DAC Collection"
            value={formatINRCompact('48235678.50')}
            exactValueTooltip={formatINR('48235678.50')}
            secondaryValue={`Exact: ${formatINR('48235678.50')}`}
            accentColorVar="var(--pay-dac)"
            definitionTooltip="DAC is tracked separately from ECS and Special."
          />
          <KpiCard
            label="ECS Collection"
            value={formatINRCompact('14820000.00')}
            exactValueTooltip={formatINR('14820000.00')}
            secondaryValue={formatISTDateTime('2026-12-21T10:15:00Z')}
            accentColorVar="var(--pay-ecs)"
          />
          <KpiCard label="Loading State" value="" loading />
          <KpiCard
            label="Error State"
            value=""
            error="Failed to fetch metric."
            onRetry={() => pushToast({ kind: 'info', title: 'Retry clicked' })}
          />
        </div>
      </section>

      {/* 6. Drawer & 7. Toast (+ ConfirmDialog) */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 sm:p-5 flex flex-col gap-3">
        <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
          6. Drawer &amp; 7. Toast
        </h2>
        <div className="flex flex-wrap gap-2.5">
          <Button variant="secondary" onClick={() => setDrawerOpen(true)}>
            Open Drawer / Mobile Sheet
          </Button>
          <Button variant="danger" onClick={() => setConfirmOpen(true)}>
            Open Impact Confirm Dialog
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              pushToast({
                kind: 'success',
                title: 'Batch committed',
                message: '120 cases assigned atomically.',
                requestId: 'req_demo_001',
              })
            }
          >
            Trigger Success Toast
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              pushToast({
                kind: 'error',
                title: 'Validation conflict',
                message: 'Agreement ID 187329802 is already owned by Rahul Verma.',
                requestId: 'req_demo_err_409',
              })
            }
          >
            Trigger Persistent Error Toast
          </Button>
        </div>
      </section>

      {/* 8. Empty, 9. Loading, 10. Error States */}
      <section className="flex flex-col gap-3">
        <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
          8. EmptyState, 9. LoadingState &amp; 10. ErrorState
        </h2>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <EmptyState
            icon={<Briefcase className="w-5 h-5" />}
            title="No unassigned cases in BKT 2"
            description="Every unpaid case in this bucket is currently assigned to an executive."
            action={
              <Button variant="secondary" size="sm">
                View All Buckets
              </Button>
            }
          />
          <ErrorState
            title="Could not sync collection ledger"
            message="The server timed out while loading recent payment entries. Your local edits are safe."
            onRetry={() => pushToast({ kind: 'info', title: 'Retrying request…' })}
          />
        </div>
        <LoadingState variant="runway" />
      </section>

      {/* Table with Mobile Cards & Presets */}
      <section className="flex flex-col gap-2">
        <h2 className="text-[15px] font-semibold text-[var(--text-primary)] m-0">
          Table (Column Presets, Bulk Bar &amp; 360px Mobile Cards)
        </h2>
        <DataTable
          columns={columns}
          rows={SAMPLE_ROWS}
          rowKey={(r) => r.id}
          columnPresets={[
            { key: 'all', label: 'All Columns', hiddenColumns: [] },
            { key: 'compact', label: 'Ops Core', hiddenColumns: ['bucket'] },
          ]}
          activePresetKey={presetKey}
          onPresetChange={setPresetKey}
          selectable
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          bulkActionsRender={(count, clear) => (
            <Button
              size="sm"
              variant="primary"
              iconLeft={<Check className="w-3.5 h-3.5" />}
              onClick={() => {
                pushToast({ kind: 'success', title: `Action applied to ${count} rows` });
                clear();
              }}
            >
              Confirm Action
            </Button>
          )}
          renderMobileCard={(r) => (
            <div className="flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                    {r.customer}
                  </div>
                  <div className="text-[12px] font-mono text-[var(--text-muted)]">
                    {r.agreement} · {r.bucket}
                  </div>
                </div>
                <StatusBadge status={r.status} />
              </div>
              <div className="text-[14px] font-semibold text-[var(--text-primary)] tabular-nums">
                POS {formatINR(r.pos)}
              </div>
            </div>
          )}
          showFooterTotals
          page={1}
          perPage={25}
          total={3}
          onPageChange={() => {}}
        />
      </section>

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Sample Case Drawer"
        subtitle="Agreement ID 187329802"
        tabs={[
          { key: 'overview', label: 'Overview' },
          { key: 'ownership', label: 'Ownership Timeline' },
        ]}
        activeTab={drawerTab}
        onTabChange={setDrawerTab}
        footer={
          <Button variant="secondary" onClick={() => setDrawerOpen(false)}>
            Close
          </Button>
        }
      >
        <p className="text-[13px] text-[var(--text-secondary)] m-0">
          On 360px screens this opens as a bottom sheet; on desktop it slides from the right. Active
          tab: <strong>{drawerTab}</strong>.
        </p>
      </Drawer>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          pushToast({ kind: 'success', title: 'Confirmed via impact dialog' });
        }}
        title="Confirm Financial / Bulk Action"
        description="High-impact actions display an exact summary and require typing the confirmation keyword."
        requireConfirmWord="CONFIRM"
        impactSummary={[
          { label: 'Selected Cases', value: '120' },
          { label: 'Total POS', value: formatINR('48200000.00') },
        ]}
      />
    </div>
  );
}
