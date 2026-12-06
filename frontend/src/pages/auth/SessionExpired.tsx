import { useNavigate } from 'react-router-dom';
import { Clock } from 'lucide-react';
import { clearTokens } from '@/lib/tokenStore';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

export function SessionExpired() {
  const navigate = useNavigate();

  const handleLoginAgain = () => {
    clearTokens();
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="mb-6 flex flex-col items-center">
        <img src="/logo.svg" alt="VoloDesk" className="h-12 w-12" />
        <span className="mt-2.5 text-[24px] font-bold leading-tight tracking-tight text-text">
          VoloDesk
        </span>
      </div>

      <Card padding="none" className="w-full max-w-[420px] rounded-[14px] p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary-soft text-primary">
          <Clock className="h-6 w-6" aria-hidden="true" />
        </div>

        <h1 className="text-[20px] font-semibold leading-snug text-text">
          Your session has expired
        </h1>

        <p className="mt-2 text-sm leading-relaxed text-muted">
          For your security, please log in again.
        </p>

        <Button
          variant="primary"
          size="md"
          onClick={handleLoginAgain}
          className="mt-6 w-full"
        >
          Log in again
        </Button>
      </Card>
    </div>
  );
}
