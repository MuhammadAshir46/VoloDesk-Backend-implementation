import { useNavigate } from 'react-router-dom';
import { Construction } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useSetBreadcrumbs } from '@/components/layout/Breadcrumbs';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

export interface ComingSoonProps {
  title: string;
  description?: string;
  badgeLabel?: string;
  badgeTone?: 'info' | 'warning' | 'muted';
}

export function ComingSoon({
  title,
  description,
  badgeLabel,
  badgeTone = 'muted',
}: ComingSoonProps) {
  const navigate = useNavigate();

  useSetBreadcrumbs([
    { label: 'Workspace', to: '/overview' },
    { label: title },
  ]);

  return (
    <div className="flex min-h-[420px] items-center justify-center py-8">
      <Card padding="lg" className="w-full max-w-md text-center">
        <div className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary-soft text-primary">
          <Construction className="h-6 w-6" aria-hidden="true" />
        </div>

        <h1 className="text-[20px] font-semibold text-text">{title}</h1>

        {badgeLabel && (
          <div className="mt-2 flex justify-center">
            <span
              className={cn(
                'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium',
                badgeTone === 'info' && 'bg-info/10 text-info',
                badgeTone === 'warning' && 'bg-warning/10 text-warning',
                badgeTone === 'muted' &&
                  'border border-border bg-surface text-muted',
              )}
            >
              {badgeLabel}
            </span>
          </div>
        )}

        <p className="mt-2 text-sm text-muted">
          {description ?? 'This feature is coming in a later phase.'}
        </p>

        <div className="my-5 h-px w-full bg-border" aria-hidden="true" />

        <p className="text-xs text-muted">
          Coming soon — this feature is in development.
        </p>

        <Button
          variant="primary"
          size="md"
          onClick={() => navigate('/overview')}
          className="mt-5"
        >
          Back to Overview
        </Button>
      </Card>
    </div>
  );
}
