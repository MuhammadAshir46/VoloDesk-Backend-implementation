import { useNavigate } from 'react-router-dom';
import { FileQuestion } from 'lucide-react';
import { useSetBreadcrumbs } from '@/components/layout/Breadcrumbs';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

export function NotFound() {
  const navigate = useNavigate();

  useSetBreadcrumbs([
    { label: 'Workspace', to: '/overview' },
    { label: 'Not Found' },
  ]);

  return (
    <div className="flex min-h-[420px] items-center justify-center py-8">
      <Card padding="lg" className="w-full max-w-md text-center">
        <div className="mx-auto mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full bg-surface text-muted border border-border">
          <FileQuestion className="h-6 w-6" aria-hidden="true" />
        </div>

        <h1 className="text-[20px] font-semibold text-text">Page not found</h1>
        <p className="mt-2 text-sm text-muted">
          The page you are looking for does not exist in this workspace.
        </p>

        <Button
          variant="primary"
          size="md"
          onClick={() => navigate('/overview')}
          className="mt-6"
        >
          Back to Overview
        </Button>
      </Card>
    </div>
  );
}
