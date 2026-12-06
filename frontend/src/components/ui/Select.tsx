import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
  label?: string;
  hint?: string;
  error?: string;
  options: SelectOption[];
  placeholder?: string;
  containerClassName?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      id,
      label,
      hint,
      error,
      options,
      placeholder,
      disabled = false,
      className,
      containerClassName,
      ...props
    },
    ref,
  ) => {
    const generatedId = React.useId();
    const selectId = id ?? generatedId;
    const errorId = `${selectId}-error`;
    const hintId = `${selectId}-hint`;

    const describedByParts: string[] = [];
    if (error) describedByParts.push(errorId);
    else if (hint) describedByParts.push(hintId);

    return (
      <div className={cn('w-full space-y-1.5', containerClassName)}>
        {label && (
          <label
            htmlFor={selectId}
            className="block text-[13px] font-medium text-text leading-5"
          >
            {label}
          </label>
        )}

        <div className="relative flex items-center">
          <select
            ref={ref}
            id={selectId}
            disabled={disabled}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={describedByParts.length > 0 ? describedByParts.join(' ') : undefined}
            className={cn(
              'h-10 w-full appearance-none rounded-input border bg-white pl-3 pr-9 text-sm text-text',
              'transition-colors duration-150 ease-out',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
              'disabled:cursor-not-allowed disabled:bg-surface disabled:text-muted disabled:opacity-75',
              error
                ? 'border-danger focus:border-danger focus-visible:ring-danger'
                : 'border-border focus:border-primary focus-visible:ring-primary',
              className,
            )}
            {...props}
          >
            {placeholder !== undefined && (
              <option value="">{placeholder}</option>
            )}
            {options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <ChevronDown
            className="pointer-events-none absolute right-3 h-4 w-4 text-muted"
            aria-hidden="true"
          />
        </div>

        {error ? (
          <p id={errorId} role="alert" className="text-xs font-medium text-danger leading-4">
            {error}
          </p>
        ) : (
          hint && (
            <p id={hintId} className="text-xs text-muted leading-4">
              {hint}
            </p>
          )
        )}
      </div>
    );
  },
);

Select.displayName = 'Select';
