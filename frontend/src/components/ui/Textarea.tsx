import * as React from 'react';
import { cn } from '@/lib/cn';

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  hint?: string;
  error?: string;
  containerClassName?: string;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    {
      id,
      label,
      hint,
      error,
      disabled = false,
      rows = 3,
      className,
      containerClassName,
      ...props
    },
    ref,
  ) => {
    const generatedId = React.useId();
    const textareaId = id ?? generatedId;
    const errorId = `${textareaId}-error`;
    const hintId = `${textareaId}-hint`;

    const describedByParts: string[] = [];
    if (error) describedByParts.push(errorId);
    else if (hint) describedByParts.push(hintId);

    return (
      <div className={cn('w-full space-y-1.5', containerClassName)}>
        {label && (
          <label
            htmlFor={textareaId}
            className="block text-[13px] font-medium leading-5 text-text"
          >
            {label}
          </label>
        )}

        <textarea
          ref={ref}
          id={textareaId}
          rows={rows}
          disabled={disabled}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={
            describedByParts.length > 0 ? describedByParts.join(' ') : undefined
          }
          className={cn(
            'w-full rounded-input border bg-white px-3 py-2 text-sm text-text',
            'placeholder:text-muted/75 transition-colors duration-150 ease-out',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
            'disabled:cursor-not-allowed disabled:bg-surface disabled:text-muted disabled:opacity-75',
            error
              ? 'border-danger focus:border-danger focus-visible:ring-danger'
              : 'border-border focus:border-primary focus-visible:ring-primary',
            className,
          )}
          {...props}
        />

        {error ? (
          <p
            id={errorId}
            role="alert"
            className="text-xs font-medium leading-4 text-danger"
          >
            {error}
          </p>
        ) : (
          hint && (
            <p id={hintId} className="text-xs leading-4 text-muted">
              {hint}
            </p>
          )
        )}
      </div>
    );
  },
);

Textarea.displayName = 'Textarea';
