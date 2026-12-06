import * as React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Lock, X } from 'lucide-react';
import { useCreateProject } from '@/hooks/useProjectMutations';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { cn } from '@/lib/cn';
import { dateInputToIso } from '@/lib/date';
import type { CreateProjectRequest, Priority, Team } from '@/types/api';

export interface CreateProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTeamId?: string;
  teams: Team[];
  isLoadingTeams: boolean;
}

const createProjectFormSchema = z.object({
  teamId: z.string().trim().min(1, 'Please select a team'),
  title: z
    .string()
    .trim()
    .min(1, 'Project title is required')
    .max(150, 'Title cannot exceed 150 characters'),
  description: z
    .string()
    .max(5000, 'Description cannot exceed 5000 characters')
    .optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  deadline: z.string().optional(),
});

type CreateProjectFormValues = z.infer<typeof createProjectFormSchema>;

const PRIORITY_OPTIONS: Array<{ value: Priority; label: string }> = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH', label: 'High' },
  { value: 'CRITICAL', label: 'Critical' },
];

export function CreateProjectDialog({
  open,
  onOpenChange,
  initialTeamId,
  teams,
  isLoadingTeams,
}: CreateProjectDialogProps) {
  const createProjectMutation = useCreateProject();
  const isPending = createProjectMutation.isPending;

  const [isTeamLocked, setIsTeamLocked] = React.useState(
    Boolean(initialTeamId),
  );

  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<CreateProjectFormValues>({
    resolver: zodResolver(createProjectFormSchema),
    defaultValues: {
      teamId: initialTeamId ?? '',
      title: '',
      description: '',
      priority: 'MEDIUM',
      startDate: '',
      endDate: '',
      deadline: '',
    },
  });

  React.useEffect(() => {
    if (open) {
      setIsTeamLocked(Boolean(initialTeamId));
      reset({
        teamId: initialTeamId ?? '',
        title: '',
        description: '',
        priority: 'MEDIUM',
        startDate: '',
        endDate: '',
        deadline: '',
      });
    } else {
      setIsTeamLocked(false);
      reset({
        teamId: '',
        title: '',
        description: '',
        priority: 'MEDIUM',
        startDate: '',
        endDate: '',
        deadline: '',
      });
    }
  }, [open, initialTeamId, reset]);

  const titleValue = watch('title') ?? '';
  const descriptionValue = watch('description') ?? '';
  const currentTeamId = watch('teamId');

  const lockedTeamName =
    teams.find((team) => team.id === currentTeamId)?.name ?? 'Selected team';

  const handleOpenChange = (nextOpen: boolean) => {
    if (isPending && !nextOpen) return;
    onOpenChange(nextOpen);
  };

  const onSubmit = (values: CreateProjectFormValues) => {
    const payload: CreateProjectRequest = {
      teamId: values.teamId.trim(),
      title: values.title.trim(),
      priority: values.priority,
    };

    const trimmedDescription = values.description?.trim();
    if (trimmedDescription) {
      payload.description = trimmedDescription;
    }

    const serializedStart = dateInputToIso(values.startDate);
    if (serializedStart) payload.startDate = serializedStart;

    const serializedEnd = dateInputToIso(values.endDate);
    if (serializedEnd) payload.endDate = serializedEnd;

    const serializedDeadline = dateInputToIso(values.deadline);
    if (serializedDeadline) payload.deadline = serializedDeadline;

    createProjectMutation.mutate(payload, {
      onSuccess: () => {
        reset({
          teamId: '',
          title: '',
          description: '',
          priority: 'MEDIUM',
          startDate: '',
          endDate: '',
          deadline: '',
        });
        setIsTeamLocked(false);
        onOpenChange(false);
      },
    });
  };

  const descriptionId = React.useId();
  const startDateId = React.useId();
  const endDateId = React.useId();
  const deadlineId = React.useId();

  return (
    <Dialog.Root modal={true} open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-text/30 backdrop-blur-[1px] transition-opacity duration-200 ease-out" />
        <Dialog.Content
          onEscapeKeyDown={(e) => {
            if (isPending) e.preventDefault();
          }}
          onPointerDownOutside={(e) => {
            if (isPending) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPending) e.preventDefault();
          }}
          className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-[540px] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-dialog border border-border bg-white p-6 shadow-xl focus:outline-none"
        >
          <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
            <div>
              <Dialog.Title className="text-lg font-semibold leading-6 text-text">
                Create Project
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-muted">
                Set up a new project for your team.
              </Dialog.Description>
            </div>
            <button
              type="button"
              disabled={isPending}
              aria-label="Close dialog"
              onClick={() => handleOpenChange(false)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-button text-muted transition-colors hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <form
            onSubmit={handleSubmit(onSubmit)}
            noValidate
            className="mt-5 space-y-4"
          >
            {isTeamLocked && initialTeamId ? (
              <div className="space-y-1.5">
                <span className="block text-[13px] font-medium leading-5 text-text">
                  Team
                </span>
                <div className="flex h-10 items-center justify-between gap-2 rounded-input border border-border bg-surface px-3 text-sm text-text">
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <Lock
                      className="h-3.5 w-3.5 shrink-0 text-muted"
                      aria-hidden="true"
                    />
                    <span className="truncate font-medium">
                      {isLoadingTeams ? 'Loading team...' : lockedTeamName}
                    </span>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isPending}
                    onClick={() => setIsTeamLocked(false)}
                  >
                    Change
                  </Button>
                </div>
                <input type="hidden" {...register('teamId')} />
                {errors.teamId?.message && (
                  <p
                    role="alert"
                    className="text-xs font-medium leading-4 text-danger"
                  >
                    {errors.teamId.message}
                  </p>
                )}
              </div>
            ) : (
              <Select
                label="Team"
                placeholder={
                  isLoadingTeams ? 'Loading teams...' : 'Select a team'
                }
                disabled={isPending || isLoadingTeams}
                options={teams.map((team) => ({
                  value: team.id,
                  label: team.name,
                }))}
                error={errors.teamId?.message}
                {...register('teamId')}
              />
            )}

            <div className="space-y-1">
              <Input
                label="Title"
                type="text"
                autoComplete="off"
                maxLength={150}
                placeholder="e.g. Q3 Platform Migration"
                disabled={isPending}
                error={errors.title?.message}
                {...register('title')}
              />
              {titleValue.length > 130 && (
                <p className="text-right text-xs text-muted tabular-nums">
                  {titleValue.length}/150
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={descriptionId}
                className="block text-[13px] font-medium leading-5 text-text"
              >
                Description
              </label>
              <textarea
                id={descriptionId}
                rows={3}
                maxLength={5000}
                disabled={isPending}
                placeholder="Optional project overview and scope..."
                aria-invalid={Boolean(errors.description) || undefined}
                className={cn(
                  'w-full rounded-input border bg-white px-3 py-2 text-sm text-text',
                  'placeholder:text-muted/75 transition-colors duration-150 ease-out',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
                  'disabled:cursor-not-allowed disabled:bg-surface disabled:text-muted disabled:opacity-75',
                  errors.description
                    ? 'border-danger focus:border-danger focus-visible:ring-danger'
                    : 'border-border focus:border-primary focus-visible:ring-primary',
                )}
                {...register('description')}
              />
              {errors.description?.message && (
                <p
                  role="alert"
                  className="text-xs font-medium leading-4 text-danger"
                >
                  {errors.description.message}
                </p>
              )}
              {descriptionValue.length > 4800 && (
                <p className="text-right text-xs text-muted tabular-nums">
                  {descriptionValue.length}/5000
                </p>
              )}
            </div>

            <Select
              label="Priority"
              disabled={isPending}
              options={PRIORITY_OPTIONS}
              error={errors.priority?.message}
              {...register('priority')}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor={startDateId}
                  className="block text-[13px] font-medium leading-5 text-text"
                >
                  Start Date
                </label>
                <input
                  id={startDateId}
                  type="date"
                  disabled={isPending}
                  className="h-10 w-full rounded-input border border-border bg-white px-3 text-sm text-text transition-colors duration-150 ease-out focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-surface disabled:text-muted disabled:opacity-75"
                  {...register('startDate')}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={endDateId}
                  className="block text-[13px] font-medium leading-5 text-text"
                >
                  End Date
                </label>
                <input
                  id={endDateId}
                  type="date"
                  disabled={isPending}
                  className="h-10 w-full rounded-input border border-border bg-white px-3 text-sm text-text transition-colors duration-150 ease-out focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-surface disabled:text-muted disabled:opacity-75"
                  {...register('endDate')}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={deadlineId}
                className="block text-[13px] font-medium leading-5 text-text"
              >
                Deadline
              </label>
              <input
                id={deadlineId}
                type="date"
                disabled={isPending}
                className="h-10 w-full rounded-input border border-border bg-white px-3 text-sm text-text transition-colors duration-150 ease-out focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-surface disabled:text-muted disabled:opacity-75"
                {...register('deadline')}
              />
              <p className="text-xs leading-4 text-muted">
                Deadline is separate from the project end date.
              </p>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                size="md"
                disabled={isPending}
                onClick={() => handleOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={isPending}
                disabled={isPending}
              >
                {isPending ? 'Creating...' : 'Create Project'}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
