import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface MultiSelectOption {
  value: string;
  label: string;
  sublabel?: string;
}

interface MultiSelectDropdownProps {
  options: MultiSelectOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  allLabel: string;
  ariaLabel: string;
  placeholder?: string;
  compact?: boolean;
  searchable?: boolean;
  className?: string;
}

export function MultiSelectDropdown({
  options,
  selected,
  onChange,
  allLabel,
  ariaLabel,
  placeholder,
  compact = false,
  searchable,
  className = '',
}: MultiSelectDropdownProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const showSearch = searchable ?? options.length > 6;

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.sublabel ?? '').toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q)
    );
  }, [options, search]);

  useEffect(() => {
    if (!open) {
      setSearch('');
      return;
    }
    if (showSearch) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, showSearch]);

  const summaryText = useMemo(() => {
    if (selected.length === 0) return allLabel;
    if (selected.length === 1) {
      const match = options.find((o) => o.value === selected[0]);
      return match ? match.label : selected[0];
    }
    return `${selected.length} ${placeholder ?? 'selected'}`;
  }, [selected, allLabel, options, placeholder]);

  const toggleOption = (val: string) => {
    if (selectedSet.has(val)) {
      onChange(selected.filter((v) => v !== val));
    } else {
      onChange([...selected, val]);
    }
  };

  const handleSelectAllVisible = () => {
    const next = new Set(selected);
    for (const opt of filteredOptions) next.add(opt.value);
    onChange(Array.from(next));
  };

  const handleClearAll = () => {
    onChange([]);
  };

  const triggerHeight = compact ? 'min-h-[34px] text-[12px]' : 'min-h-[38px] text-[13px]';

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`focus-ring w-full ${triggerHeight} px-2.5 py-1 rounded-[6px] border flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
          selected.length > 0
            ? 'bg-[var(--brand-tint)] border-[var(--brand-primary)] text-[var(--brand-primary)] font-medium'
            : 'bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
        }`}
      >
        <span className="truncate tabular-nums">{summaryText}</span>
        <span className="flex items-center gap-1 shrink-0">
          {selected.length > 0 && (
            <span
              role="button"
              tabIndex={0}
              aria-label={`Clear ${ariaLabel}`}
              onClick={(e) => {
                e.stopPropagation();
                onChange([]);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange([]);
                }
              }}
              className="p-0.5 rounded hover:bg-[var(--bg-surface)] text-[var(--brand-primary)]"
            >
              <X className="w-3 h-3" aria-hidden="true" />
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={ariaLabel}
          style={{ boxShadow: 'var(--shadow-overlay)' }}
          className="absolute left-0 mt-1.5 w-full min-w-[230px] max-w-[300px] z-40 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] overflow-hidden"
        >
          {showSearch && (
            <div className="p-2 border-b border-[var(--border-default)] bg-[var(--bg-canvas)]">
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter options…"
                  className="focus-ring w-full h-8 pl-8 pr-2 text-[12px] rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                />
              </div>
            </div>
          )}

          <div className="px-2.5 py-1.5 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] flex items-center justify-between text-[11px]">
            <button
              type="button"
              onClick={handleSelectAllVisible}
              disabled={filteredOptions.length === 0}
              className="font-medium text-[var(--brand-primary)] hover:underline disabled:opacity-40 cursor-pointer"
            >
              Select all ({filteredOptions.length})
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              disabled={selected.length === 0}
              className="font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
            >
              Clear ({selected.length})
            </button>
          </div>

          <ul role="listbox" aria-multiselectable="true" className="max-h-56 overflow-y-auto py-1 m-0 list-none">
            {filteredOptions.length === 0 ? (
              <li className="px-3 py-4 text-center text-[12px] text-[var(--text-muted)]">
                No matching options
              </li>
            ) : (
              filteredOptions.map((opt) => {
                const checked = selectedSet.has(opt.value);
                return (
                  <li key={opt.value}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={checked}
                      onClick={() => toggleOption(opt.value)}
                      className={`w-full px-2.5 py-1.5 text-left text-[12px] flex items-center gap-2 cursor-pointer transition-colors ${
                        checked
                          ? 'bg-[var(--brand-tint)]/60 text-[var(--text-primary)] font-medium'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded-[4px] border inline-flex items-center justify-center shrink-0 ${
                          checked
                            ? 'bg-[var(--brand-primary)] border-[var(--brand-primary)] text-white'
                            : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" strokeWidth={2.5} aria-hidden="true" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{opt.label}</span>
                        {opt.sublabel && (
                          <span className="block truncate text-[10px] font-mono text-[var(--text-muted)]">
                            {opt.sublabel}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>

          <div className="px-2.5 py-1.5 border-t border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {selected.length === 0 ? 'All included' : `${selected.length} active`}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-2.5 py-1 rounded-[4px] text-[11px] font-semibold bg-[var(--brand-primary)] text-white hover:opacity-90 cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
