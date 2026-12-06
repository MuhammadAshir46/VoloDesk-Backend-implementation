import * as React from 'react';
import { cn } from '@/lib/cn';
import { Tooltip } from '@/components/ui/Tooltip';

export type SocketConnectionStatus = 'connected' | 'reconnecting' | 'disconnected';

export interface SocketStatusContextValue {
  status: SocketConnectionStatus;
  setStatus: React.Dispatch<React.SetStateAction<SocketConnectionStatus>>;
}

const SocketStatusContext = React.createContext<SocketStatusContextValue | null>(null);

export function SocketStatusProvider({ children }: { children: React.ReactNode }) {
  // Phase 1 default: state-only placeholder. Real Socket.IO lifecycle wiring arrives in Phase 7.
  const [status, setStatus] = React.useState<SocketConnectionStatus>('connected');

  const value = React.useMemo<SocketStatusContextValue>(
    () => ({ status, setStatus }),
    [status],
  );

  return (
    <SocketStatusContext.Provider value={value}>{children}</SocketStatusContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSocketStatus(): SocketStatusContextValue {
  const ctx = React.useContext(SocketStatusContext);
  if (!ctx) {
    throw new Error('useSocketStatus must be used within a SocketStatusProvider');
  }
  return ctx;
}

const STATUS_CONFIG: Record<
  SocketConnectionStatus,
  {
    label: string;
    description: string;
    dotClass: string;
  }
> = {
  connected: {
    label: 'Live',
    description: 'Real-time workspace channel active',
    dotClass: 'bg-success',
  },
  reconnecting: {
    label: 'Reconnecting',
    description: 'Restoring real-time connection...',
    dotClass: 'bg-warning animate-pulse',
  },
  disconnected: {
    label: 'Offline',
    description: 'Real-time updates paused',
    dotClass: 'bg-danger',
  },
};

export function SocketStatusChip({ className }: { className?: string }) {
  const { status } = useSocketStatus();
  const cfg = STATUS_CONFIG[status];

  return (
    <Tooltip content={cfg.description} side="bottom">
      <div
        role="status"
        aria-live="polite"
        aria-label={`Connection status: ${cfg.label}`}
        className={cn(
          'inline-flex h-8 items-center gap-2 rounded-button border border-border bg-surface px-2.5',
          'text-xs font-medium text-text whitespace-nowrap shrink-0 select-none',
          className,
        )}
      >
        <span
          className={cn('h-2 w-2 rounded-full shrink-0', cfg.dotClass)}
          aria-hidden="true"
        />
        <span>{cfg.label}</span>
      </div>
    </Tooltip>
  );
}
