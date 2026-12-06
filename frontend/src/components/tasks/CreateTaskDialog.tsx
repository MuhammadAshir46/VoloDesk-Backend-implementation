import * as React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, X } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { useProjectMembers } from '@/hooks/useProjects';
import { useTaskMutations } from '@/hooks/useTasks';
import { dateInputToIso } from '@/lib/date';
import { ApiClientError, type Priority } from '@/types/api';
import type { CreateTaskRequest, TaskStatus } from '@/types/task';

export interface CreateTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
}

const createTaskFormSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Task title is required')
    .max(200, 'Title cannot exceed 200 characters'),
  description: z
    .string()
    .max(5000, 'Description cannot exceed 5000 characters')
    .optional(),
  status: z.enum(['TODO', 'IN_PROGRESS', 'DONE']),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  startDate: z.string().optional(),
  dueDate: z.string().optional(),
  estimatedEffort: z.preprocess(
    (val) => {
      if (val === '' || val === null || val === undefined) return 0;
      return val;
    },
    z.coerce
      .number({ invalid_type_error: 'Enter a valid number of hours' })
      .min(0, 'Estimated effort cannot be negative')
      .max(1000, 'Estimated effort cannot exceed 1000 hours'),
  ),
});

type CreateTaskFormValues = z.infer<typeof createTaskFormSchema>;

const STATUS_OPTIONS: Array<{ value: TaskStatus; label: string }> = [
  { value: 'TODO', label: 'To Do' },
  { value: 'IN_PROGRESS', label: 'In Progress' },
  { value: 'DONE', label: 'Done' },
];

const PRIORITY_OPTIONS: Array<{ value: Priority; label: string }> = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH', label: 'High' },
  { value: 'CRITICAL', label: 'Critical' },
];

type MappedCreateField = keyof CreateTaskFormValues;

const MAPPED_FIELDS = new Set<string>([
  'title',
  'description',
  'status',
  'priority',
  'startDate',
  'dueDate',
  'estimatedEffort',
]);

export function CreateTaskDialog({
  open,
  onOpenChange,
  projectId,
}: CreateTaskDialogProps) {
  const { createTask } = useTaskMutations(projectId);
  const isPending = createTask.isPending;

  const membersQuery = useProjectMembers(projectId, { enabled: open });
  const members = membersQuery.data ?? [];

  const [selectedAssigneeIds, setSelectedAssigneeIds] = React.useState<
    string[]
  >([]);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    watch,
    formState: { errors },
  } = useForm<CreateTaskFormValues>({
    resolver: zodResolver(createTaskFormSchema),
    defaultValues: {
      title: '',
      description: '',
      status: 'TODO',
      priority: 'MEDIUM',
      startDate: '',
      dueDate: '',
      estimatedEffort: 0,
    },
  });

  React.useEffect(() => {
    if (open) {
      setSelectedAssigneeIds([]);
      reset({
        title: '',
        description: '',
        status: 'TODO',
        priority: 'MEDIUM',
        startDate: '',
        dueDate: '',
        estimatedEffort: 0,
      });
    }
  }, [open, reset]);

  const titleValue = watch('title') ?? '';
  const descriptionValue = watch('description') ?? '';

  const handleOpenChange = (nextOpen: boolean) => {
    if (isPending && !nextOpen) return;
    onOpenChange(nextOpen);
  };

  const toggleAssignee = (userId: string, checked: boolean) => {
    setSelectedAssigneeIds((prev) => {
      if (checked) {
        if (prev.includes(userId) || prev.length >= 50) return prev;
        return [...prev, userId];
      }
      return prev.filter((id) => id !== userId);
    });
  };

  const onSubmit = async (values: CreateTaskFormValues) => {
    clearErrors('root');

    const payload: CreateTaskRequest = {
      title: values.title.trim(),
      status: values.status,
      priority: values.priority,
      estimatedEffort: values.estimatedEffort,
    };

    const trimmedDescription = values.description?.trim();
    if (trimmedDescription) {
      payload.description = trimmedDescription;
    }

    const serializedStart = dateInputToIso(values.startDate);
    if (serializedStart) {
      payload.startDate = serializedStart;
    }

    const serializedDue = dateInputToIso(values.dueDate);
    if (serializedDue) {
      payload.dueDate = serializedDue;
    }

    if (selectedAssigneeIds.length > 0) {
      payload.assigneeIds = selectedAssigneeIds;
    }

    try {
      await createTask.mutateAsync(payload);
      onOpenChange(false);
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.status === 422) {
        let mapped = false;
        if (Array.isArray(err.details)) {
          for (const detail of err.details) {
            if (detail.field && MAPPED_FIELDS.has(detail.field)) {
              setError(detail.field as MappedCreateField, {
                type: 'server',
                message: detail.message,
              });
              mapped = true;
            }
          }
        }
        if (!mapped) {
          setError('root', {
            type: 'server',
            message: err.message || 'Validation failed',
          });
        }
      }
    }
  };

  const startDateId = React.useId();
  const dueDateId = React.useId();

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
          className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-[560px] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-dialog border border-border bg-white p-6 shadow-xl focus:outline-none"
        >
          <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
            <div>
              <Dialog.Title className="text-lg font-semibold leading-6 text-text">
                Create Task
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-muted">
                Add a new task to this project.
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
            {errors.root?.message && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-input border border-danger/30 bg-danger/5 px-3 py-2.5 text-[13px] text-danger"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{errors.root.message}</span>
              </div>
            )}

            <div className="space-y-1">
              <Input
                label="Title"
                type="text"
                autoComplete="off"
                maxLength={200}
                placeholder="e.g. Implement OAuth callback handler"
                disabled={isPending}
                error={errors.title?.message}
                {...register('title')}
              />
              {titleValue.length > 170 && (
                <p className="text-right text-xs text-muted tabular-nums">
                  {titleValue.length}/200
                </p>
              )}
            </div>

            <div className="space-y-1">
              <Textarea
                label="Description"
                rows={3}
                maxLength={5000}
                placeholder="Optional task details and acceptance criteria..."
                disabled={isPending}
                error={errors.description?.message}
                {...register('description')}
              />
              {descriptionValue.length > 4800 && (
                <p className="text-right text-xs text-muted tabular-nums">
                  {descriptionValue.length}/5000
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Select
                label="Status"
                disabled={isPending}
                options={STATUS_OPTIONS}
                error={errors.status?.message}
                {...register('status')}
              />

              <Select
                label="Priority"
                disabled={isPending}
                options={PRIORITY_OPTIONS}
                error={errors.priority?.message}
                {...register('priority')}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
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
                {errors.startDate?.message && (
                  <p role="alert" className="text-xs font-medium text-danger">
                    {errors.startDate.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={dueDateId}
                  className="block text-[13px] font-medium leading-5 text-text"
                >
                  Due Date
                </label>
                <input
                  id={dueDateId}
                  type="date"
                  disabled={isPending}
                  className="h-10 w-full rounded-input border border-border bg-white px-3 text-sm text-text transition-colors duration-150 ease-out focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-surface disabled:text-muted disabled:opacity-75"
                  {...register('dueDate')}
                />
                {errors.dueDate?.message && (
                  <p role="alert" className="text-xs font-medium text-danger">
                    {errors.dueDate.message}
                  </p>
                )}
              </div>

              <Input
                label="Estimated Effort (hrs)"
                type="number"
                min={0}
                max={1000}
                step="0.5"
                disabled={isPending}
                error={errors.estimatedEffort?.message}
                {...register('estimatedEffort')}
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="block text-[13px] font-medium leading-5 text-text">
                  Assignees
                </span>
                <span className="text-xs text-muted tabular-nums">
                  {selectedAssigneeIds.length} selected
                </span>
              </div>

              {membersQuery.isLoading && !membersQuery.data ? (
                <p className="rounded-input border border-border px-3 py-3 text-xs text-muted">
                  Loading project members...
                </p>
              ) : members.length === 0 ? (
                <p className="rounded-input border border-border px-3 py-3 text-xs text-muted">
                  No project members available to assign.
                </p>
              ) : (
                <div className="max-h-40 divide-y divide-border overflow-y-auto rounded-input border border-border bg-white">
                  {members.map((member) => {
                    const isChecked = selectedAssigneeIds.includes(
                      member.userId,
                    );
                    return (
                      <div
                        key={member.userId}
                        className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-surface"
                      >
                        <Checkbox
                          checked={isChecked}
                          disabled={isPending}
                          onCheckedChange={(checked) =>
                            toggleAssignee(member.userId, checked)
                          }
                          ariaLabel={`Assign ${member.user.fullName}`}
                          label={member.user.fullName}
                          className="min-w-0 flex-1"
                        />
                        <Avatar fullName={member.user.fullName} size="sm" />
                      </div>
                    );
                  })}
                </div>
              )}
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
                {isPending ? 'Creating...' : 'Create Task'}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
