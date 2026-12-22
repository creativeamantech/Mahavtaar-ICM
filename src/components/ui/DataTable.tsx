import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Inbox,
  RefreshCw,
  Rows3,
  X,
} from 'lucide-react';
import { formatCount } from '../../lib/format';
import { Button } from './Button';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  sortable?: boolean;
  hideable?: boolean;
  widthClass?: string;
  render: (row: T) => ReactNode;
  footerRender?: () => ReactNode;
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string | number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  hasActiveFilters?: boolean;
  onResetFilters?: () => void;
  onRowClick?: (row: T) => void;
  renderMobileCard?: (row: T) => ReactNode;
  // Pagination
  page: number;
  perPage: number;
  total: number;
  onPageChange: (page: number) => void;
  onPerPageChange?: (perPage: number) => void;
  // Sorting
  sortKey?: string;
  sortOrder?: 'asc' | 'desc';
  onSortChange?: (key: string) => void;
  // Selection & bulk bar
  selectable?: boolean;
  selectedIds?: Array<string | number>;
  onSelectionChange?: (ids: Array<string | number>) => void;
  bulkActionsRender?: (selectedCount: number, clearSelection: () => void) => ReactNode;
  // Totals row
  showFooterTotals?: boolean;
  toolbarExtra?: ReactNode;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading = false,
  error = null,
  onRetry,
  emptyTitle = 'No records found',
  emptyDescription = 'There are no items to display yet.',
  emptyAction,
  hasActiveFilters = false,
  onResetFilters,
  onRowClick,
  renderMobileCard,
  page,
  perPage,
  total,
  onPageChange,
  onPerPageChange,
  sortKey,
  sortOrder,
  onSortChange,
  selectable = false,
  selectedIds = [],
  onSelectionChange,
  bulkActionsRender,
  showFooterTotals = false,
  toolbarExtra,
}: DataTableProps<T>) {
  const [density, setDensity] = useState<'compact' | 'comfortable'>('comfortable');
  const [hiddenCols, setHiddenCols] = useState<string[]>([]);
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const lastSelectedIndexRef = useRef<number | null>(null);

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenCols.includes(c.key)),
    [columns, hiddenCols]
  );

  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const rowKeysOnPage = useMemo(() => rows.map((row, idx) => rowKey(row, idx)), [rows, rowKey]);
  const allOnPageSelected =
    rowKeysOnPage.length > 0 && rowKeysOnPage.every((id) => selectedIds.includes(id));

  const toggleAllOnPage = () => {
    if (!onSelectionChange) return;
    if (allOnPageSelected) {
      onSelectionChange(selectedIds.filter((id) => !rowKeysOnPage.includes(id)));
    } else {
      onSelectionChange(Array.from(new Set([...selectedIds, ...rowKeysOnPage])));
    }
  };

  const toggleRowSelection = (index: number, id: string | number, shiftKey: boolean) => {
    if (!onSelectionChange) return;
    if (shiftKey && lastSelectedIndexRef.current !== null) {
      const start = Math.min(lastSelectedIndexRef.current, index);
      const end = Math.max(lastSelectedIndexRef.current, index);
      const rangeIds = rowKeysOnPage.slice(start, end + 1);
      onSelectionChange(Array.from(new Set([...selectedIds, ...rangeIds])));
    } else if (selectedIds.includes(id)) {
      onSelectionChange(selectedIds.filter((x) => x !== id));
    } else {
      onSelectionChange([...selectedIds, id]);
    }
    lastSelectedIndexRef.current = index;
  };

  const handleRowKeyDown = (e: KeyboardEvent<HTMLTableRowElement>, row: T) => {
    if (e.key === 'Enter' && onRowClick) {
      e.preventDefault();
      onRowClick(row);
    }
  };

  const cellPad = density === 'compact' ? 'py-1.5 px-3 text-[13px]' : 'py-2.5 px-3.5 text-[13px]';

  if (error) {
    return (
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-10 text-center flex flex-col items-center gap-3">
        <span
          style={{ color: 'var(--status-danger-fg)', backgroundColor: 'var(--status-danger-bg)' }}
          className="w-10 h-10 rounded-[8px] inline-flex items-center justify-center"
        >
          <AlertTriangle className="w-5 h-5" aria-hidden="true" />
        </span>
        <div>
          <div className="text-[15px] font-semibold text-[var(--text-primary)]">
            Unable to load records
          </div>
          <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">{error}</p>
        </div>
        {onRetry && (
          <Button variant="secondary" size="sm" iconLeft={<RefreshCw className="w-3.5 h-3.5" />} onClick={onRetry}>
            Retry
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {/* Table toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
          {total > 0 ? (
            <span>
              Showing{' '}
              <strong className="font-medium text-[var(--text-primary)]">
                {formatCount((page - 1) * perPage + 1)}–{formatCount(Math.min(page * perPage, total))}
              </strong>{' '}
              of <strong className="font-medium text-[var(--text-primary)]">{formatCount(total)}</strong>
            </span>
          ) : (
            <span>0 records</span>
          )}
        </div>

        <div className="flex items-center gap-2 relative">
          {toolbarExtra}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setDensity((d) => (d === 'compact' ? 'comfortable' : 'compact'))}
            iconLeft={<Rows3 className="w-3.5 h-3.5" />}
            title="Toggle row density"
          >
            {density === 'compact' ? 'Compact' : 'Comfortable'}
          </Button>

          <div className="relative">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setColMenuOpen((o) => !o)}
              iconLeft={<Columns3 className="w-3.5 h-3.5" />}
            >
              Columns
            </Button>
            {colMenuOpen && (
              <div
                style={{ boxShadow: 'var(--shadow-overlay)' }}
                className="absolute right-0 mt-1.5 w-52 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-2 z-20"
              >
                <div className="flex items-center justify-between px-2 py-1 text-[12px] font-medium text-[var(--text-muted)]">
                  <span>Visible columns</span>
                  <button
                    type="button"
                    onClick={() => setColMenuOpen(false)}
                    className="p-0.5 hover:text-[var(--text-primary)] cursor-pointer"
                    aria-label="Close columns menu"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex flex-col gap-0.5 mt-1">
                  {columns
                    .filter((c) => c.hideable !== false)
                    .map((c) => {
                      const checked = !hiddenCols.includes(c.key);
                      return (
                        <label
                          key={c.key}
                          className="flex items-center gap-2 px-2 py-1.5 rounded-[6px] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setHiddenCols((prev) =>
                                checked ? [...prev, c.key] : prev.filter((k) => k !== c.key)
                              )
                            }
                          />
                          <span>{c.header}</span>
                        </label>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Floating bulk selection bar */}
      {selectable && selectedIds.length > 0 && bulkActionsRender && (
        <div className="bg-[var(--brand-tint)] border border-[var(--brand-primary)] rounded-[8px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="text-[13px] font-medium text-[var(--brand-primary)] tabular-nums">
            {formatCount(selectedIds.length)} selected
          </div>
          <div className="flex items-center gap-2">
            {bulkActionsRender(selectedIds.length, () => onSelectionChange?.([]))}
            <Button variant="ghost" size="sm" onClick={() => onSelectionChange?.([])}>
              Clear
            </Button>
          </div>
        </div>
      )}

      {/* Mobile card list below md when renderMobileCard is supplied */}
      {renderMobileCard && (
        <div className="md:hidden flex flex-col gap-2.5">
          {loading
            ? Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-4 animate-pulse"
                >
                  <div className="h-4 w-40 bg-[var(--bg-muted)] rounded mb-2" />
                  <div className="h-3 w-28 bg-[var(--bg-subtle)] rounded" />
                </div>
              ))
            : rows.length === 0
              ? null
              : rows.map((row, idx) => (
                  <div
                    key={rowKey(row, idx)}
                    onClick={() => onRowClick?.(row)}
                    className={`bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] p-3.5 ${
                      onRowClick ? 'cursor-pointer hover:border-[var(--brand-primary)]' : ''
                    }`}
                  >
                    {renderMobileCard(row)}
                  </div>
                ))}
        </div>
      )}

      {/* Desktop / Tablet Data Grid */}
      <div
        className={`${
          renderMobileCard ? 'hidden md:block' : 'block'
        } bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] overflow-hidden`}
      >
        <div className="overflow-x-auto max-w-full">
          <table className="w-full border-collapse text-left">
            <thead className="bg-[var(--bg-subtle)] border-b border-[var(--border-default)] sticky top-0 z-10">
              <tr>
                {selectable && (
                  <th className="w-10 px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="Select all on this page"
                      checked={allOnPageSelected}
                      onChange={toggleAllOnPage}
                    />
                  </th>
                )}
                {visibleColumns.map((col) => {
                  const isSorted = sortKey === col.key;
                  return (
                    <th
                      key={col.key}
                      className={`px-3.5 py-2.5 text-[12px] font-medium text-[var(--text-muted)] whitespace-nowrap ${
                        col.align === 'right' ? 'text-right' : 'text-left'
                      } ${col.widthClass ?? ''}`}
                    >
                      {col.sortable && onSortChange ? (
                        <button
                          type="button"
                          onClick={() => onSortChange(col.key)}
                          className={`focus-ring inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer ${
                            col.align === 'right' ? 'flex-row-reverse' : ''
                          }`}
                        >
                          <span>{col.header}</span>
                          {isSorted ? (
                            sortOrder === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3.5 h-3.5 opacity-50" aria-hidden="true" />
                          )}
                        </button>
                      ) : (
                        col.header
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)]">
              {loading &&
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={`skel-${idx}`} className="animate-pulse">
                    {selectable && (
                      <td className={cellPad}>
                        <div className="w-4 h-4 bg-[var(--bg-muted)] rounded" />
                      </td>
                    )}
                    {visibleColumns.map((col) => (
                      <td key={col.key} className={cellPad}>
                        <div className="h-4 w-24 bg-[var(--bg-muted)] rounded" />
                      </td>
                    ))}
                  </tr>
                ))}

              {!loading &&
                rows.map((row, idx) => {
                  const id = rowKey(row, idx);
                  const isSelected = selectedIds.includes(id);
                  return (
                    <tr
                      key={id}
                      tabIndex={onRowClick ? 0 : undefined}
                      onKeyDown={(e) => handleRowKeyDown(e, row)}
                      onClick={() => onRowClick?.(row)}
                      className={`transition-colors ${
                        isSelected ? 'bg-[var(--brand-tint)]' : 'hover:bg-[var(--bg-subtle)]'
                      } ${onRowClick ? 'cursor-pointer' : ''}`}
                    >
                      {selectable && (
                        <td
                          className="w-10 px-3"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleRowSelection(idx, id, e.shiftKey);
                          }}
                        >
                          <input
                            type="checkbox"
                            aria-label={`Select row ${id}`}
                            checked={isSelected}
                            onChange={() => {}}
                          />
                        </td>
                      )}
                      {visibleColumns.map((col) => (
                        <td
                          key={col.key}
                          className={`${cellPad} whitespace-nowrap ${
                            col.align === 'right' ? 'text-right tabular-nums' : 'text-left'
                          }`}
                        >
                          {col.render(row)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
            </tbody>

            {!loading && rows.length > 0 && showFooterTotals && (
              <tfoot className="bg-[var(--bg-subtle)] border-t border-[var(--border-strong)] font-semibold">
                <tr>
                  {selectable && <td className={cellPad} />}
                  {visibleColumns.map((col) => (
                    <td
                      key={col.key}
                      className={`${cellPad} whitespace-nowrap ${
                        col.align === 'right' ? 'text-right tabular-nums' : 'text-left'
                      }`}
                    >
                      {col.footerRender ? col.footerRender() : null}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Empty / No results state */}
      {!loading && rows.length === 0 && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[8px] py-12 px-6 text-center flex flex-col items-center gap-3">
          <span className="w-10 h-10 rounded-[8px] bg-[var(--bg-subtle)] text-[var(--text-muted)] inline-flex items-center justify-center">
            <Inbox className="w-5 h-5" aria-hidden="true" />
          </span>
          <div>
            <div className="text-[15px] font-semibold text-[var(--text-primary)]">
              {hasActiveFilters ? 'No records match these filters' : emptyTitle}
            </div>
            <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-0">
              {hasActiveFilters
                ? 'Try clearing or adjusting your active search and filters.'
                : emptyDescription}
            </p>
          </div>
          {hasActiveFilters && onResetFilters ? (
            <Button variant="secondary" size="sm" onClick={onResetFilters}>
              Reset filters
            </Button>
          ) : (
            emptyAction
          )}
        </div>
      )}

      {/* Pagination footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
          {onPerPageChange && (
            <>
              <span>Rows per page</span>
              <select
                aria-label="Rows per page"
                value={perPage}
                onChange={(e) => onPerPageChange(Number(e.target.value))}
                className="focus-ring px-2 py-1 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-primary)]"
              >
                {[25, 50, 100, 200].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)] tabular-nums">
          <span>
            Page {formatCount(page)} of {formatCount(totalPages)}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="Previous page"
            iconLeft={<ChevronLeft className="w-4 h-4" />}
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="Next page"
            iconLeft={<ChevronRight className="w-4 h-4" />}
          />
        </div>
      </div>
    </div>
  );
}
