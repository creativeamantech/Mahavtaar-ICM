import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { AlertCircle } from 'lucide-react';

interface FieldWrapperProps {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  children: ReactNode;
}

export function FieldWrapper({ id, label, required, error, hint, children }: FieldWrapperProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium text-[var(--text-secondary)]">
        {label}
        {required && (
          <span className="text-[var(--status-danger-fg)] ml-1" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {error ? (
        <p
          id={`${id}-err`}
          className="text-[12px] text-[var(--status-danger-fg)] m-0 inline-flex items-center gap-1"
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-[12px] text-[var(--text-muted)] m-0">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
}

export function TextInput({
  id,
  label,
  required,
  error,
  hint,
  className = '',
  ...rest
}: TextInputProps) {
  return (
    <FieldWrapper id={id} label={label} required={required} error={error} hint={hint}>
      <input
        id={id}
        required={required}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
        className={`focus-ring w-full min-h-[44px] sm:min-h-[40px] px-3 py-2 text-[14px] rounded-[8px] bg-[var(--bg-surface)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] border transition-colors ${
          error
            ? 'border-[var(--status-danger-fg)]'
            : 'border-[var(--border-strong)] focus:border-[var(--brand-primary)]'
        } ${className}`}
        {...rest}
      />
    </FieldWrapper>
  );
}

export interface SelectInputProps extends SelectHTMLAttributes<HTMLSelectElement> {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  children: ReactNode;
}

export function SelectInput({
  id,
  label,
  required,
  error,
  hint,
  children,
  className = '',
  ...rest
}: SelectInputProps) {
  return (
    <FieldWrapper id={id} label={label} required={required} error={error} hint={hint}>
      <select
        id={id}
        required={required}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
        className={`focus-ring w-full min-h-[44px] sm:min-h-[40px] px-3 py-2 text-[14px] rounded-[8px] bg-[var(--bg-surface)] text-[var(--text-primary)] border transition-colors ${
          error
            ? 'border-[var(--status-danger-fg)]'
            : 'border-[var(--border-strong)] focus:border-[var(--brand-primary)]'
        } ${className}`}
        {...rest}
      >
        {children}
      </select>
    </FieldWrapper>
  );
}

export interface TextareaInputProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
}

export function TextareaInput({
  id,
  label,
  required,
  error,
  hint,
  className = '',
  rows = 3,
  ...rest
}: TextareaInputProps) {
  return (
    <FieldWrapper id={id} label={label} required={required} error={error} hint={hint}>
      <textarea
        id={id}
        rows={rows}
        required={required}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
        className={`focus-ring w-full px-3 py-2 text-[14px] rounded-[8px] bg-[var(--bg-surface)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] border transition-colors resize-y ${
          error
            ? 'border-[var(--status-danger-fg)]'
            : 'border-[var(--border-strong)] focus:border-[var(--brand-primary)]'
        } ${className}`}
        {...rest}
      />
    </FieldWrapper>
  );
}
