import * as React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

interface AccountLockedState {
  retryAfter?: number;
}

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function AccountLocked() {
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as AccountLockedState | null;
  const initialSeconds =
    typeof state?.retryAfter === 'number' && state.retryAfter > 0
      ? Math.floor(state.retryAfter)
      : 0;

  const [remainingSeconds, setRemainingSeconds] = React.useState<number>(initialSeconds);

  React.useEffect(() => {
    if (remainingSeconds <= 0) return;

    const intervalId = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(intervalId);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [remainingSeconds]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="mb-6 flex flex-col items-center">
        <img src="/logo.svg" alt="VoloDesk" className="h-12 w-12" />
        <span className="mt-2.5 text-[24px] font-bold leading-tight tracking-tight text-text">
          VoloDesk
        </span>
      </div>

      <Card padding="none" className="w-full max-w-[420px] rounded-[14px] p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-danger/10 text-danger">
          <Lock className="h-6 w-6" aria-hidden="true" />
        </div>

        <h1 className="text-[20px] font-semibold leading-snug text-text">
          Your account is temporarily locked
        </h1>

        <p className="mt-2 text-sm leading-relaxed text-muted">
          Too many failed sign-in attempts occurred (5 failed attempts within 15 minutes). Please
          wait before trying again or contact your administrator.
        </p>

        {initialSeconds > 0 && (
          <div className="mt-5 rounded-input border border-border bg-surface px-4 py-3">
            {remainingSeconds > 0 ? (
              <p className="text-[13px] text-muted">
                Try again in{' '}
                <span className="font-semibold tabular-nums text-text">
                  {formatCountdown(remainingSeconds)}
                </span>
              </p>
            ) : (
              <p className="text-[13px] font-medium text-success">
                Lockout window elapsed. You may return to login.
              </p>
            )}
          </div>
        )}

        <Button
          variant="primary"
          size="md"
          onClick={() => navigate('/login')}
          className="mt-6 w-full"
        >
          Back to login
        </Button>
      </Card>
    </div>
  );
}
