import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { DataTable, type DataTableColumn } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatISTDateTime } from '../lib/format';
import type { AuditEntry } from '../types/domain';

export function AuditLogPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isManagement = user?.role === 'MANAGEMENT';

  const [rows, setRows] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedEntry, setSelectedEntry] = useState<AuditEntry | null>(null);

  const loadAudits = useCallback(async () => {
    if (!isManagement) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<AuditEntry[]>('/audit');
      setRows(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load audit trail.');
    } finally {
      setLoading(false);
    }
  }, [isManagement]);

  useEffect(() => {
    loadAudits();
  }, [loadAudits]);

  if (!isManagement) {
    return (
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-10 max-w-[560px] mx-auto text-center flex flex-col items-center gap-3 mt-8">
        <span
          style={{ color: 'var(--status-danger-fg)', backgroundColor: 'var(--status-danger-bg)' }}
          className="w-11 h-11 rounded-[8px] inline-flex items-center justify-center"
        >
          <ShieldAlert className="w-5 h-5" aria-hidden="true" />
        </span>
        <h1 className="text-[18px] font-semibold text-[var(--text-primary)] m-0">
          Management Access Required
        </h1>
        <p className="text-[13px] text-[var(--text-muted)] m-0">
          Audit logs are restricted to Management accounts.
        </p>
        <Button variant="primary" size="sm" onClick={() => navigate('/employee')}>
          Return to My Workspace
        </Button>
      </div>
    );
  }

  const columns: DataTableColumn<AuditEntry>[] = [
    {
      key: 'created_at',
      header: 'Timestamp (IST)',
      render: (r) => (
        <span className="tabular-nums text-[12px] text-[var(--text-muted)]">
          {formatISTDateTime(r.created_at)}
        </span>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      hideable: false,
      render: (r) => <span className="font-medium text-[var(--text-primary)]">{r.action}</span>,
    },
    {
      key: 'role',
      header: 'Actor Role',
      render: (r) => (
        <StatusBadge status={r.role_code === 'EMPLOYEE' ? 'EMPLOYEE' : 'MANAGEMENT'} />
      ),
    },
    {
      key: 'entity',
      header: 'Record',
      render: (r) => (
        <span className="font-mono text-[12px] text-[var(--text-secondary)]">
          {r.entity_type} #{r.entity_id ?? '—'}
        </span>
      ),
    },
    {
      key: 'request_id',
      header: 'Request ID',
      render: (r) => (
        <span className="font-mono text-[12px] text-[var(--text-muted)]">{r.request_id}</span>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)] m-0">
            Immutable Audit Log
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
            Append-only history of authentication, client setup, employee updates, and role changes.
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={loadAudits}
          loading={loading}
          iconLeft={<RefreshCw className="w-3.5 h-3.5" />}
        >
          Refresh
        </Button>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={loading}
        error={error}
        onRetry={loadAudits}
        emptyTitle="No audit events yet"
        emptyDescription="Actions performed in this session will appear here immediately."
        onRowClick={(r) => setSelectedEntry(r)}
        page={1}
        perPage={50}
        total={rows.length}
        onPageChange={() => {}}
      />

      <Drawer
        open={Boolean(selectedEntry)}
        onClose={() => setSelectedEntry(null)}
        title={selectedEntry?.action ?? 'Audit Event'}
        subtitle={
          selectedEntry
            ? `${formatISTDateTime(selectedEntry.created_at)} · Ref ${selectedEntry.request_id}`
            : ''
        }
      >
        {selectedEntry && (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 text-[13px]">
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">Entity</div>
                <div className="font-mono text-[var(--text-primary)]">
                  {selectedEntry.entity_type} #{selectedEntry.entity_id ?? '—'}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">Actor Role</div>
                <div className="mt-1">
                  <StatusBadge
                    status={selectedEntry.role_code === 'EMPLOYEE' ? 'EMPLOYEE' : 'MANAGEMENT'}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="bg-[var(--bg-canvas)] border border-[var(--border-default)] rounded-[8px] p-3">
                <div className="text-[12px] font-semibold text-[var(--text-muted)] mb-2">
                  Before Value
                </div>
                <pre className="m-0 text-[12px] font-mono text-[var(--text-secondary)] whitespace-pre-wrap break-all">
                  {selectedEntry.before_json
                    ? JSON.stringify(selectedEntry.before_json, null, 2)
                    : 'null (New record)'}
                </pre>
              </div>
              <div className="bg-[var(--bg-canvas)] border border-[var(--border-default)] rounded-[8px] p-3">
                <div className="text-[12px] font-semibold text-[var(--text-muted)] mb-2">
                  After Value
                </div>
                <pre className="m-0 text-[12px] font-mono text-[var(--text-primary)] whitespace-pre-wrap break-all">
                  {selectedEntry.after_json
                    ? JSON.stringify(selectedEntry.after_json, null, 2)
                    : 'null'}
                </pre>
              </div>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
