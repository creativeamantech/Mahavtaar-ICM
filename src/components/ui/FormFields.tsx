import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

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
        <p id={`${id}-err`} className="text-[12px] text-[var(--status-danger-fg)] m-0">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[12px] text-[var(--text-muted)] m-0">{hint}</p>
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
        aria-describedby={error ? `${id}-err` : undefined}
        className={`focus-ring w-full min-h-[40px] px-3 py-2 text-[14px] rounded-[6px] bg-[var(--bg-surface)] text-[var(--text-primary)] border transition-colors ${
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
        aria-describedby={error ? `${id}-err` : undefined}
        className={`focus-ring w-full min-h-[40px] px-3 py-2 text-[14px] rounded-[6px] bg-[var(--bg-surface)] text-[var(--text-primary)] border transition-colors ${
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
