import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { useCreateTeam } from '@/hooks/useTeamMutations';
import { ApiClientError } from '@/types/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';

const createTeamSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Team name is required')
    .max(100, 'Team name cannot exceed 100 characters'),
  description: z
    .string()
    .max(500, 'Description cannot exceed 500 characters')
    .optional()
    .or(z.literal('')),
});

type CreateTeamFormValues = z.infer<typeof createTeamSchema>;

export function CreateTeam() {
  const navigate = useNavigate();
  const createTeamMutation = useCreateTeam();

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateTeamFormValues>({
    resolver: zodResolver(createTeamSchema),
    defaultValues: {
      name: '',
      description: '',
    },
  });

  const onSubmit = async (values: CreateTeamFormValues) => {
    try {
      const team = await createTeamMutation.mutateAsync({
        name: values.name.trim(),
        description: values.description?.trim() || null,
      });

      navigate(`/teams/${team.id}`, { replace: true });
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        if (err.status === 409 && err.code === 'TEAM_ALREADY_EXISTS') {
          setError('name', {
            type: 'server',
            message: 'A team with this name already exists',
          });
          return;
        }

        if (err.status === 422) {
          let mappedField = false;
          if (err.details && err.details.length > 0) {
            for (const detail of err.details) {
              if (detail.field === 'name' || detail.field === 'description') {
                setError(detail.field, {
                  type: 'server',
                  message: detail.message,
                });
                mappedField = true;
              }
            }
          }
          if (!mappedField) {
            setError('root', { type: 'server', message: err.message });
          }
        }
      }
    }
  };

  const isBusy = isSubmitting || createTeamMutation.isPending;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/teams"
          className="mb-3 inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Teams</span>
        </Link>

        <PageHeader
          title="Create Team"
          description="Create a new team to organize people and collaborate on projects."
          breadcrumbs={[
            { label: 'Workspace', to: '/overview' },
            { label: 'Teams', to: '/teams' },
            { label: 'Create Team' },
          ]}
        />
      </div>

      <Card padding="md" className="max-w-[640px] p-6 space-y-6">
        {errors.root?.message && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-input border border-danger/30 bg-danger/5 px-3 py-2.5 text-[13px] text-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errors.root.message}</span>
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
          <Input
            label="Team Name"
            type="text"
            autoComplete="off"
            maxLength={100}
            error={errors.name?.message}
            {...register('name')}
          />

          <Input
            label="Description"
            type="text"
            autoComplete="off"
            maxLength={500}
            hint="Optional — up to 500 characters"
            error={errors.description?.message}
            {...register('description')}
          />

          <div className="flex items-center justify-end gap-3 border-t border-border pt-4">
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={isBusy}
              onClick={() => navigate('/teams')}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="md"
              loading={isBusy}
              disabled={isBusy}
            >
              Create Team
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
