import * as React from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  GitBranch,
  History,
  MessageSquare,
  Pencil,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { PriorityBadge } from '@/components/common/PriorityBadge';
import { TaskStatusBadge } from '@/components/common/TaskStatusBadge';
import { useRightDrawer } from '@/components/layout/RightDrawer';
import { DependencyList } from '@/components/tasks/DependencyList';
import { EditTaskDialog } from '@/components/tasks/EditTaskDialog';
import { TaskAssigneeAvatarGroup } from '@/components/tasks/TaskAssigneeAvatarGroup';
import { TaskAssigneePicker } from '@/components/tasks/TaskAssigneePicker';
import { TaskSubtaskList } from '@/components/tasks/TaskSubtaskList';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Select } from '@/components/ui/Select';
import { SkeletonLine } from '@/components/ui/Skeleton';
import { Tooltip } from '@/components/ui/Tooltip';
import { useAuth } from '@/hooks/useAuth';
import { useDependencies } from '@/hooks/useDependencies';
import { useProjectPermissions } from '@/hooks/useProjectContext';
import { useProjectMembers } from '@/hooks/useProjects';
import { taskKeys, useTask, useTaskMutations } from '@/hooks/useTasks';
import { cn } from '@/lib/cn';
import { can, type AuthzContext } from '@/lib/permissions';
import { ApiClientError } from '@/types/api';
import type { TaskStatus } from '@/types/task';

export interface TaskDetailDrawerProps {
  taskId: string;
  projectId: string;
  initialSection?: string;
}

const STATUS_OPTIONS = [
  { value: 'TODO', label: 'To Do' },
  { value: 'IN_PROGRESS', label: 'In Progress' },
  { value: 'DONE', label: 'Done' },
];

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-PK', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

interface CollapsibleSectionProps {
  title: string;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  sectionRef?: React.RefObject<HTMLElement>;
  children: React.ReactNode;
}

function CollapsibleSection({
  title,
  icon,
  badge,
  defaultOpen = true,
  open: controlledOpen,
  onOpenChange,
  sectionRef,
  children,
}: CollapsibleSectionProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const contentId = React.useId();

  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const handleToggle = () => {
    const nextOpen = !open;
    if (!isControlled) {
      setUncontrolledOpen(nextOpen);
    }
    onOpenChange?.(nextOpen);
  };

  return (
    <section ref={sectionRef} className="border-t border-border pt-4">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={handleToggle}
        className="flex w-full items-center justify-between gap-2 py-1 text-left text-sm font-semibold text-text hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
      >
        <span className="inline-flex items-center gap-2">
          {icon}
          <span>{title}</span>
          {badge}
        </span>
        {open ? (
          <ChevronDown className="h-4 w-4 text-muted" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-4 w-4 text-muted" aria-hidden="true" />
        )}
      </button>
      {open && (
        <div id={contentId} className="mt-3">
          {children}
        </div>
      )}
    </section>
  );
}

export function TaskDetailDrawer({
  taskId,
  projectId,
  initialSection,
}: TaskDetailDrawerProps) {
  const queryClient = useQueryClient();
  const { open: openDrawer, close: closeDrawer } = useRightDrawer();
  const { user } = useAuth();
  const { project, myRole } = useProjectPermissions(projectId);
  const membersQuery = useProjectMembers(projectId);
  const taskQuery = useTask(taskId);
  const dependenciesQuery = useDependencies(taskId);
  const { updateTaskStatus, deleteTask } = useTaskMutations(projectId);

  const [editOpen, setEditOpen] = React.useState(false);
  const [assigneePickerOpen, setAssigneePickerOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [dependenciesOpen, setDependenciesOpen] = React.useState(
    initialSection === 'dependencies',
  );

  const dependenciesSectionRef = React.useRef<HTMLElement | null>(null);
  const scrolledSectionRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    setDependenciesOpen(initialSection === 'dependencies');
    scrolledSectionRef.current = null;
  }, [taskId, initialSection]);

  React.useEffect(() => {
    if (initialSection !== 'dependencies') return;
    if (!taskQuery.data) return;
    const scrollKey = `${taskId}:${initialSection}`;
    if (scrolledSectionRef.current === scrollKey) return;
    scrolledSectionRef.current = scrollKey;

    const frameId = window.requestAnimationFrame(() => {
      dependenciesSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });

    return () => window.cancelAnimationFrame(frameId);
  }, [initialSection, taskId, taskQuery.data]);

  const authCtx: AuthzContext | null = user
    ? { globalRole: user.globalRole, projectRole: myRole }
    : null;

  const canEditTask = can(authCtx, 'edit:task');
  const canDeleteTask = can(authCtx, 'delete:task');
  const canChangeStatus = can(authCtx, 'change:task-status');
  const canAssignTask = can(authCtx, 'assign:task');
  const canManageSubtasks = can(authCtx, 'manage:subtasks');
  const canManageDependencies = can(authCtx, 'manage:dependencies');

  const isArchived = project?.status === 'Archived';

  if (taskQuery.isLoading && !taskQuery.data) {
    return (
      <div
        className="space-y-5"
        aria-busy="true"
        aria-label="Loading task details"
      >
        <div className="space-y-2.5">
          <SkeletonLine width="w-3/4" height="h-6" />
          <div className="flex items-center gap-2">
            <SkeletonLine width="w-20" height="h-6" />
            <SkeletonLine width="w-20" height="h-6" />
          </div>
        </div>
        <SkeletonLine width="w-full" height="h-10" />
        <SkeletonLine width="w-full" height="h-24" />
        <SkeletonLine width="w-full" height="h-24" />
      </div>
    );
  }

  if (taskQuery.isError || !taskQuery.data) {
    const apiErr =
      taskQuery.error instanceof ApiClientError ? taskQuery.error : null;
    const isNotFound =
      apiErr?.status === 404 || apiErr?.code === 'TASK_NOT_FOUND';

    return (
      <div
        role="alert"
        className="space-y-3 rounded-input border border-danger/30 bg-danger/5 p-4 text-sm text-danger"
      >
        <div className="flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {isNotFound
              ? 'This task could not be found. It may have been deleted.'
              : taskQuery.error instanceof Error
                ? taskQuery.error.message
                : 'Failed to load task details.'}
          </span>
        </div>
        {!isNotFound && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              void queryClient.invalidateQueries({
                queryKey: taskKeys.detail(taskId),
              });
            }}
          >
            Retry
          </Button>
        )}
      </div>
    );
  }

  const task = taskQuery.data;
  const members = membersQuery.data ?? [];
  const memberNameMap = new Map(
    members.map((m) => [m.userId, m.user.fullName]),
  );

  const handleStatusChange = (nextStatus: TaskStatus) => {
    if (!canChangeStatus || isArchived || nextStatus === task.status) return;
    updateTaskStatus.mutate({ taskId: task.id, status: nextStatus });
  };

  const handleConfirmDelete = async () => {
    await deleteTask.mutateAsync({ taskId: task.id });
    setDeleteOpen(false);
    closeDrawer();
  };

  return (
    <div className="space-y-5">
      {isArchived && (
        <div
          role="status"
          className="rounded-input border border-warning/30 bg-warning/10 px-3 py-2 text-xs font-medium text-warning"
        >
          This project is archived. Tasks are read-only.
        </div>
      )}

      {/* Header */}
      <div className="space-y-3">
        <h2 className="break-words text-lg font-semibold leading-6 text-text">
          {task.title}
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          <TaskStatusBadge status={task.status} size="md" />
          <PriorityBadge priority={task.priority} size="md" />
        </div>

        <div className="flex flex-wrap items-end gap-2 pt-1">
          {canChangeStatus && (
            <Tooltip content="This project is archived." disabled={!isArchived}>
              <div className="w-40">
                <Select
                  aria-label="Task status"
                  value={task.status}
                  disabled={isArchived || updateTaskStatus.isPending}
                  onChange={(e) =>
                    handleStatusChange(e.target.value as TaskStatus)
                  }
                  options={STATUS_OPTIONS}
                  className="h-9 text-[13px]"
                />
              </div>
            </Tooltip>
          )}

          {canEditTask && (
            <Tooltip content="This project is archived." disabled={!isArchived}>
              <span className="inline-flex">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isArchived}
                  leftIcon={<Pencil className="h-3.5 w-3.5" />}
                  onClick={() => setEditOpen(true)}
                  className="h-9"
                >
                  Edit
                </Button>
              </span>
            </Tooltip>
          )}

          {canDeleteTask && (
            <Tooltip content="This project is archived." disabled={!isArchived}>
              <span className="inline-flex">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isArchived}
                  leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => setDeleteOpen(true)}
                  className="h-9 border-danger/30 text-danger hover:bg-danger/10 hover:text-danger"
                >
                  Delete
                </Button>
              </span>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Details section */}
      <CollapsibleSection title="Details" defaultOpen={true}>
        <div className="space-y-4">
          <div className="space-y-1">
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted">
              Description
            </h3>
            {task.description ? (
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-text">
                {task.description}
              </p>
            ) : (
              <p className="text-sm italic text-muted">
                No description provided
              </p>
            )}
          </div>

          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="space-y-0.5">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                Start date
              </dt>
              <dd className="font-medium text-text tabular-nums">
                {formatDate(task.startDate)}
              </dd>
            </div>
            <div className="space-y-0.5">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                Due date
              </dt>
              <dd className="font-medium text-text tabular-nums">
                {formatDate(task.dueDate)}
              </dd>
            </div>
            <div className="space-y-0.5">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                Estimated effort
              </dt>
              <dd className="font-medium text-text tabular-nums">
                {task.estimatedEffort} hrs
              </dd>
            </div>
            <div className="space-y-0.5">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                Completed at
              </dt>
              <dd className="font-medium text-text tabular-nums">
                {formatDate(task.completedAt)}
              </dd>
            </div>
            <div className="space-y-0.5">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                Created
              </dt>
              <dd className="font-medium text-text tabular-nums">
                {formatDate(task.createdAt)}
              </dd>
            </div>
            <div className="space-y-0.5">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                Updated
              </dt>
              <dd className="font-medium text-text tabular-nums">
                {formatDate(task.updatedAt)}
              </dd>
            </div>
          </dl>

          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium uppercase tracking-wide text-muted">
                Assignees
              </span>
              {canAssignTask && (
                <Tooltip
                  content="This project is archived."
                  disabled={!isArchived}
                >
                  <span className="inline-flex">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isArchived}
                      leftIcon={<UserPlus className="h-3.5 w-3.5" />}
                      onClick={() => setAssigneePickerOpen(true)}
                      className="h-7 px-2 text-xs"
                    >
                      Manage
                    </Button>
                  </span>
                </Tooltip>
              )}
            </div>

            <div className="space-y-1.5">
              <TaskAssigneeAvatarGroup
                assigneeIds={task.assigneeIds}
                projectId={projectId}
                members={members}
                maxVisible={5}
                size="sm"
              />
              {task.assigneeIds.length > 0 && members.length > 0 && (
                <p className="text-xs text-muted">
                  {task.assigneeIds
                    .map((id) => memberNameMap.get(id) ?? 'Unknown member')
                    .join(', ')}
                </p>
              )}
            </div>
          </div>
        </div>
      </CollapsibleSection>

      {/* Subtasks section */}
      <CollapsibleSection
        title={`Subtasks (${task.subtasks.length})`}
        defaultOpen={true}
      >
        <TaskSubtaskList
          taskId={task.id}
          projectId={projectId}
          subtasks={task.subtasks}
          canManageSubtasks={canManageSubtasks}
          isArchived={isArchived}
        />
      </CollapsibleSection>

      {/* Dependencies section (Chunk 5.3) */}
      <CollapsibleSection
        title="Dependencies"
        icon={<GitBranch className="h-4 w-4 text-muted" aria-hidden="true" />}
        badge={
          dependenciesQuery.data ? (
            <span
              className={cn(
                'inline-flex min-w-[24px] items-center justify-center rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums',
                dependenciesQuery.data.blockedBy.some(
                  (dep) => dep.blockingTask.status !== 'DONE',
                ) && task.status !== 'DONE'
                  ? 'border-danger/25 bg-danger/10 text-danger'
                  : 'border-border bg-surface text-muted',
              )}
            >
              (
              {dependenciesQuery.data.blockedBy.length +
                dependenciesQuery.data.blocks.length}
              )
            </span>
          ) : null
        }
        open={dependenciesOpen}
        onOpenChange={setDependenciesOpen}
        sectionRef={dependenciesSectionRef}
      >
        <DependencyList
          taskId={task.id}
          taskTitle={task.title}
          projectId={projectId}
          canManageDependencies={canManageDependencies}
          isArchived={isArchived}
          onSelectTask={(nextTaskId, nextTitle) => {
            openDrawer(
              nextTaskId,
              <TaskDetailDrawer
                key={nextTaskId}
                taskId={nextTaskId}
                projectId={projectId}
              />,
              nextTitle,
            );
          }}
        />
      </CollapsibleSection>

      {/* Comments placeholder (Phase 6) */}
      <CollapsibleSection title="Comments" defaultOpen={false}>
        <div className="flex items-start gap-2 rounded-input border border-border bg-surface p-3 text-xs text-muted">
          <MessageSquare
            className="mt-0.5 h-3.5 w-3.5 shrink-0"
            aria-hidden="true"
          />
          <span>Comments arrive in Phase 6.</span>
        </div>
      </CollapsibleSection>

      {/* Activity placeholder (Phase 6+ / TASK-09) */}
      <CollapsibleSection title="Activity" defaultOpen={false}>
        <div className="flex items-start gap-2 rounded-input border border-border bg-surface p-3 text-xs text-muted">
          <History className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Task history arrives in Phase 6+.</span>
        </div>
      </CollapsibleSection>

      {canEditTask && !isArchived && (
        <EditTaskDialog open={editOpen} onOpenChange={setEditOpen} task={task} />
      )}

      {canAssignTask && !isArchived && (
        <TaskAssigneePicker
          open={assigneePickerOpen}
          onOpenChange={setAssigneePickerOpen}
          projectId={projectId}
          taskId={task.id}
          currentAssigneeIds={task.assigneeIds}
          isArchived={isArchived}
        />
      )}

      {canDeleteTask && !isArchived && (
        <ConfirmDialog
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          title="Delete task?"
          description={
            <span>
              This will permanently delete <strong>{task.title}</strong> and its
              subtasks. This action cannot be undone.
            </span>
          }
          confirmLabel="Delete Task"
          cancelLabel="Cancel"
          variant="destructive"
          loading={deleteTask.isPending}
          onConfirm={handleConfirmDelete}
        />
      )}
    </div>
  );
}
