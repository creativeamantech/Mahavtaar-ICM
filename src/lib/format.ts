const inrExactFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const intFormatter = new Intl.NumberFormat('en-IN', {
  maximumFractionDigits: 0,
});

const istDateTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

/**
 * Formats decimal money string or number using Indian grouping with exact 2 decimals.
 * Negative values use a leading minus sign (never parentheses) per Section 20.2.
 */
export function formatINR(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '₹0.00';
  const raw = String(value).trim();
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const num = Number(unsigned);
  if (!Number.isFinite(num)) return '₹0.00';
  const formatted = inrExactFormatter.format(num);
  return negative ? `-₹${formatted}` : `₹${formatted}`;
}

/**
 * Compact Indian currency format (Cr / L) for KPI cards per Section 20.2.
 */
export function formatINRCompact(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '₹0';
  const num = Number(value);
  if (!Number.isFinite(num)) return '₹0';
  const neg = num < 0;
  const abs = Math.abs(num);
  let text: string;
  if (abs >= 1e7) {
    text = `₹${(abs / 1e7).toFixed(2)} Cr`;
  } else if (abs >= 1e5) {
    text = `₹${(abs / 1e5).toFixed(2)} L`;
  } else {
    text = `₹${intFormatter.format(abs)}`;
  }
  return neg ? `-${text}` : text;
}

export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '0';
  return intFormatter.format(value);
}

export function formatISTDateTime(isoUtc: string | null | undefined): string {
  if (!isoUtc) return 'Never';
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return 'Invalid date';
  return `${istDateTimeFormatter.format(date)} IST`;
}

export function formatRelativeTime(isoUtc: string | null | undefined): string {
  if (!isoUtc) return 'Never';
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
