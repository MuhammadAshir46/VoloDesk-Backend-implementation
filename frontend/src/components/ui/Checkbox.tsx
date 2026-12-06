import * as React from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface CheckboxProps {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  label?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

export function Checkbox({
  checked,
  onCheckedChange,
  label,
  disabled = false,
  className,
  ariaLabel,
}: CheckboxProps) {
  const inputId = React.useId();

  return (
    <label
      htmlFor={inputId}
      className={cn(
        'inline-flex items-center gap-2 select-none',
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        className,
      )}
    >
      <span className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center">
        <input
          id={inputId}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-label={!label ? ariaLabel : undefined}
          onChange={(e) => onCheckedChange(e.target.checked)}
          className="sr-only peer"
        />
        <span
          aria-hidden="true"
          className={cn(
            'flex h-4 w-4 items-center justify-center rounded-sm border border-border bg-surface',
            'transition-colors duration-150 ease-out',
            'peer-checked:border-primary peer-checked:bg-primary peer-checked:text-white',
            'peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--v-primary)] peer-focus-visible:ring-offset-2',
            'peer-checked:[&>svg]:opacity-100',
          )}
        >
          <Check
            className="h-3 w-3 opacity-0 transition-opacity duration-100"
            strokeWidth={3}
            aria-hidden="true"
          />
        </span>
      </span>

      {label && (
        <span className="text-sm text-text leading-5">{label}</span>
      )}
    </label>
  );
}
