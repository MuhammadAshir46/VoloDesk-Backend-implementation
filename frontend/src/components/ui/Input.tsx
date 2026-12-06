import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  containerClassName?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      id,
      type = 'text',
      label,
      hint,
      error,
      leftIcon,
      rightIcon,
      disabled = false,
      className,
      containerClassName,
      ...props
    },
    ref,
  ) => {
    const generatedId = React.useId();
    const inputId = id ?? generatedId;
    const errorId = `${inputId}-error`;
    const hintId = `${inputId}-hint`;

    const isPasswordType = type === 'password';
    const [showPassword, setShowPassword] = React.useState(false);
    const resolvedType = isPasswordType ? (showPassword ? 'text' : 'password') : type;

    const describedByParts: string[] = [];
    if (error) describedByParts.push(errorId);
    else if (hint) describedByParts.push(hintId);

    return (
      <div className={cn('w-full space-y-1.5', containerClassName)}>
        {label && (
          <label
            htmlFor={inputId}
            className="block text-[13px] font-medium text-text leading-5"
          >
            {label}
          </label>
        )}

        <div className="relative flex items-center">
          {leftIcon && (
            <span
              className="pointer-events-none absolute left-3 inline-flex items-center text-muted"
              aria-hidden="true"
            >
              {leftIcon}
            </span>
          )}

          <input
            ref={ref}
            id={inputId}
            type={resolvedType}
            disabled={disabled}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={describedByParts.length > 0 ? describedByParts.join(' ') : undefined}
            className={cn(
              'h-10 w-full rounded-input border bg-white px-3 text-sm text-text',
              'placeholder:text-muted/75 transition-colors duration-150 ease-out',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
              'disabled:cursor-not-allowed disabled:bg-surface disabled:text-muted disabled:opacity-75',
              leftIcon && 'pl-9',
              (rightIcon || isPasswordType) && 'pr-10',
              error
                ? 'border-danger focus:border-danger focus-visible:ring-danger'
                : 'border-border focus:border-primary focus-visible:ring-primary',
              className,
            )}
            {...props}
          />

          {isPasswordType ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              className={cn(
                'absolute right-2 inline-flex h-7 w-7 items-center justify-center rounded-md text-muted',
                'transition-colors duration-150 hover:text-text',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1',
                'disabled:pointer-events-none disabled:opacity-50',
              )}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          ) : (
            rightIcon && (
              <span className="absolute right-3 inline-flex items-center text-muted">
                {rightIcon}
              </span>
            )
          )}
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

Input.displayName = 'Input';
