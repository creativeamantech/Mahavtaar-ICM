import { useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { SelectInput, TextInput } from '../components/ui/FormFields';
import { KpiCard } from '../components/ui/KpiCard';
import { StatusBadge, type DomainStatus } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/Toast';
import { formatINR, formatINRCompact, formatISTDateTime } from '../lib/format';

interface SampleRow {
  id: number;
  agreement: string;
  customer: string;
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
  'ROLLBACK_ASSIGNED',
  'ROLLBACK_CLOSED',
  'RESTRICTED',
  'DAC',
  'ECS',
  'SPECIAL',
];

const SAMPLE_ROWS: SampleRow[] = [
  { id: 1, agreement: '187329802', customer: 'Ravi Kumar', pos: '482000.00', status: 'ACTIVE' },
  { id: 2, agreement: '178868190', customer: 'Sunita Devi', pos: '1234567.00', status: 'PAID' },
  { id: 3, agreement: '184963696', customer: 'Mohan Lal', pos: '95400.50', status: 'READY_TO_ASSIGN' },
];

export function DesignSystemPage() {
  const { pushToast } = useToast();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState('overview');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Array<string | number>>([]);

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
      header: 'Customer',
      render: (r) => <span>{r.customer}</span>,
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
    <div className="flex flex-col gap-8 max-w-[1200px]">
      <div>
        <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
          Section 20 Design System Reference
        </h1>
        <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
          Hidden QA showcase (Demo mode only) rendering shared tokens, Indian formatting, and
          every core component state.
        </p>
      </div>

      {/* 1. Buttons */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-3">
        <h2 className="text-[15px] font-semibold m-0">Buttons</h2>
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
          <Button variant="secondary" size="sm">
            Small
          </Button>
          <Button variant="link">Link button</Button>
        </div>
      </section>

      {/* 2. Status Badges */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-3">
        <h2 className="text-[15px] font-semibold m-0">Status &amp; Payment Type Badges</h2>
        <div className="flex flex-wrap gap-2">
          {ALL_STATUSES.map((s) => (
            <StatusBadge key={s} status={s} />
          ))}
        </div>
      </section>

      {/* 3. KPI Cards & Formatting */}
      <section className="flex flex-col gap-3">
        <h2 className="text-[15px] font-semibold m-0">KPI Cards (Populated, Loading, Error)</h2>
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
            label="IST Timestamp Format"
            value="Indian Std"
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

      {/* 4. Overlays & Toasts */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-3">
        <h2 className="text-[15px] font-semibold m-0">Overlays, Dialogs &amp; Toasts</h2>
        <div className="flex flex-wrap gap-2.5">
          <Button variant="secondary" onClick={() => setDrawerOpen(true)}>
            Open Case-Style Drawer
          </Button>
          <Button variant="danger" onClick={() => setConfirmOpen(true)}>
            Open Confirm Dialog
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

      {/* 5. Form Fields */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-5 flex flex-col gap-3">
        <h2 className="text-[15px] font-semibold m-0">Form Controls</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <TextInput id="ds-ok" label="Standard Input" required placeholder="Enter value" />
          <TextInput
            id="ds-err"
            label="With Validation Error"
            required
            defaultValue="bad-email"
            error="Enter a valid work email address."
          />
          <SelectInput id="ds-sel" label="Role Select" required>
            <option value="EMPLOYEE">Employee</option>
            <option value="MANAGEMENT">Management</option>
          </SelectInput>
        </div>
      </section>

      {/* 6. Enterprise DataTable */}
      <section className="flex flex-col gap-2">
        <h2 className="text-[15px] font-semibold m-0">Enterprise DataTable</h2>
        <DataTable
          columns={columns}
          rows={SAMPLE_ROWS}
          rowKey={(r) => r.id}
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
        title="Sample 360° Drawer"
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
          Active drawer tab: <strong>{drawerTab}</strong>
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
