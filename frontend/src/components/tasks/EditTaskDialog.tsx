import * as React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { extractBlockedByItems, useTaskMutations } from '@/hooks/useTasks';
import { dateInputToIso, isoToDateInput } from '@/lib/date';
import { ApiClientError, type Priority } from '@/types/api';
import type {
  ProjectTask,
  TaskBlockedByItem,
  TaskStatus,
  UpdateTaskRequest,
} from '@/types/task';

export interface EditTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task: ProjectTask;
}

const editTaskFormSchema = z.object({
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

type EditTaskFormValues = z.infer<typeof editTaskFormSchema>;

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

type MappedEditField = keyof EditTaskFormValues;

const MAPPED_FIELDS = new Set<string>([
  'title',
  'description',
  'status',
  'priority',
  'startDate',
  'dueDate',
  'estimatedEffort',
]);

export function EditTaskDialog({
  open,
  onOpenChange,
  task,
}: EditTaskDialogProps) {
  const { updateTask } = useTaskMutations(task.projectId);
  const isPending = updateTask.isPending;

  const [blockedByItems, setBlockedByItems] = React.useState<
    TaskBlockedByItem[]
  >([]);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    watch,
    formState: { errors },
  } = useForm<EditTaskFormValues>({
    resolver: zodResolver(editTaskFormSchema),
    defaultValues: {
      title: task.title,
      description: task.description ?? '',
      status: task.status,
      priority: task.priority,
      startDate: isoToDateInput(task.startDate),
      dueDate: isoToDateInput(task.dueDate),
      estimatedEffort: task.estimatedEffort,
    },
  });

  React.useEffect(() => {
    if (open) {
      setBlockedByItems([]);
      reset({
        title: task.title,
        description: task.description ?? '',
        status: task.status,
        priority: task.priority,
        startDate: isoToDateInput(task.startDate),
        dueDate: isoToDateInput(task.dueDate),
        estimatedEffort: task.estimatedEffort,
      });
    }
  }, [open, task, reset]);

  const titleValue = watch('title') ?? '';
  const descriptionValue = watch('description') ?? '';

  const handleOpenChange = (nextOpen: boolean) => {
    if (isPending && !nextOpen) return;
    onOpenChange(nextOpen);
  };

  const onSubmit = async (values: EditTaskFormValues) => {
    clearErrors('root');
    setBlockedByItems([]);

    const body: UpdateTaskRequest = {};

    const trimmedTitle = values.title.trim();
    if (trimmedTitle !== task.title) {
      body.title = trimmedTitle;
    }

    const trimmedDesc = (values.description ?? '').trim();
    const initialDesc = (task.description ?? '').trim();
    if (trimmedDesc !== initialDesc) {
      body.description = trimmedDesc === '' ? null : trimmedDesc;
    }

    if (values.status !== task.status) {
      body.status = values.status;
    }

    if (values.priority !== task.priority) {
      body.priority = values.priority;
    }

    const initialStart = isoToDateInput(task.startDate);
    const nextStart = (values.startDate ?? '').trim();
    if (nextStart !== initialStart) {
      if (nextStart === '') {
        body.startDate = null;
      } else {
        const serialized = dateInputToIso(nextStart);
        if (serialized) body.startDate = serialized;
      }
    }

    const initialDue = isoToDateInput(task.dueDate);
    const nextDue = (values.dueDate ?? '').trim();
    if (nextDue !== initialDue) {
      if (nextDue === '') {
        body.dueDate = null;
      } else {
        const serialized = dateInputToIso(nextDue);
        if (serialized) body.dueDate = serialized;
      }
    }

    if (values.estimatedEffort !== task.estimatedEffort) {
      body.estimatedEffort = values.estimatedEffort;
    }

    // Backend PATCH /tasks/:taskId rejects empty {} with 422.
    if (Object.keys(body).length === 0) {
      onOpenChange(false);
      return;
    }

    try {
      await updateTask.mutateAsync({ taskId: task.id, body });
      onOpenChange(false);
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        if (
          err.status === 409 &&
          err.code === 'TASK_BLOCKED_BY_DEPENDENCIES'
        ) {
          const blockers = extractBlockedByItems(err);
          setBlockedByItems(blockers);
          setError('root', {
            type: 'server',
            message:
              'Cannot mark as Done because this task has incomplete dependencies.',
          });
          return;
        }

        if (err.status === 422) {
          let mapped = false;
          if (Array.isArray(err.details)) {
            for (const detail of err.details) {
              if (detail.field && MAPPED_FIELDS.has(detail.field)) {
                setError(detail.field as MappedEditField, {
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
                Edit Task
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-muted">
                Update task metadata, schedule, status, or priority.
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
                className="space-y-1.5 rounded-input border border-danger/30 bg-danger/5 px-3 py-2.5 text-[13px] text-danger"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="font-medium">{errors.root.message}</span>
                </div>
                {blockedByItems.length > 0 && (
                  <ul className="list-disc pl-6 text-xs">
                    {blockedByItems.map((blocker) => (
                      <li key={blocker.id}>
                        {blocker.title} ({blocker.status})
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="space-y-1">
              <Input
                label="Title"
                type="text"
                autoComplete="off"
                maxLength={200}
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
                {isPending ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
