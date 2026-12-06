import * as React from 'react';
import { Search, X } from 'lucide-react';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/cn';

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}

const DEBOUNCE_MS = 300;

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search...',
  disabled = false,
  className,
  'aria-label': ariaLabel = 'Search',
}: SearchInputProps) {
  const [localValue, setLocalValue] = React.useState(value);
  const timerRef = React.useRef<number | null>(null);
  const onChangeRef = React.useRef(onChange);

  React.useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Keep internal input synced when parent resets or updates value externally
  React.useEffect(() => {
    setLocalValue(value);
  }, [value]);

  // 300ms idle debounce with cleanup
  React.useEffect(() => {
    if (localValue === value) {
      return undefined;
    }

    timerRef.current = window.setTimeout(() => {
      onChangeRef.current(localValue);
    }, DEBOUNCE_MS);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [localValue, value]);

  const handleClear = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setLocalValue('');
    onChangeRef.current('');
  };

  return (
    <Input
      type="search"
      value={localValue}
      onChange={(e) => setLocalValue(e.target.value)}
      placeholder={placeholder}
      disabled={disabled}
      aria-label={ariaLabel}
      containerClassName={cn('w-full', className)}
      className="[&::-webkit-search-cancel-button]:hidden"
      leftIcon={<Search className="h-4 w-4" />}
      rightIcon={
        localValue.length > 0 ? (
          <button
            type="button"
            disabled={disabled}
            onClick={handleClear}
            aria-label="Clear search"
            className={cn(
              'inline-flex h-6 w-6 items-center justify-center rounded text-muted',
              'transition-colors duration-150 hover:bg-surface hover:text-text',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1',
            )}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : undefined
      }
    />
  );
}
