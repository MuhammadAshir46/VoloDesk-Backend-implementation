import * as React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { useUsersList } from '@/hooks/useUsers';
import {
  projectKeys,
  useAddProjectMember,
  useProjectMembers,
} from '@/hooks/useProjectMembers';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { SkeletonLine } from '@/components/ui/Skeleton';
import { cn } from '@/lib/cn';
import { ApiClientError } from '@/types/api';
import type { ProjectRole } from '@/types/projectMember';

export interface AddProjectMemberDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
}

const addProjectMemberSchema = z.object({
  userId: z.string().uuid({ message: 'Select a user' }),
  role: z.enum(['Manager', 'Contributor', 'Viewer']),
});

type AddProjectMemberFormValues = z.infer<typeof addProjectMemberSchema>;

const ROLE_OPTIONS: Array<{ value: ProjectRole; label: string }> = [
  { value: 'Manager', label: 'Manager' },
  { value: 'Contributor', label: 'Contributor' },
  { value: 'Viewer', label: 'Viewer' },
];

export function AddProjectMemberDialog({
  open,
  onOpenChange,
  projectId,
}: AddProjectMemberDialogProps) {
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = React.useState('');

  const { data: usersData, isLoading: isLoadingUsers } = useUsersList({
    page: 1,
    limit: 100,
  });
  const { data: members = [] } = useProjectMembers(projectId);
  const addMemberMutation = useAddProjectMember(projectId);
  const isPending = addMemberMutation.isPending;

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    setError,
    clearErrors,
    watch,
    formState: { errors },
  } = useForm<AddProjectMemberFormValues>({
    resolver: zodResolver(addProjectMemberSchema),
    defaultValues: {
      userId: '',
      role: 'Contributor',
    },
  });

  const selectedUserId = watch('userId');

  React.useEffect(() => {
    if (open) {
      setSearchQuery('');
      reset({ userId: '', role: 'Contributor' });
    }
  }, [open, reset]);

  const existingMemberIds = React.useMemo(
    () => new Set(members.map((m) => m.userId)),
    [members],
  );

  const eligibleUsers = React.useMemo(() => {
    const allUsers = usersData?.data ?? [];
    const normalizedSearch = searchQuery.trim().toLowerCase();

    return allUsers.filter((u) => {
      if (!u.isActive) return false;
      if (existingMemberIds.has(u.id)) return false;
      if (!normalizedSearch) return true;
      return (
        u.fullName.toLowerCase().includes(normalizedSearch) ||
        u.email.toLowerCase().includes(normalizedSearch)
      );
    });
  }, [usersData?.data, existingMemberIds, searchQuery]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (isPending && !nextOpen) return;
    onOpenChange(nextOpen);
  };

  const handleSelectUser = (userId: string) => {
    if (isPending) return;
    setValue('userId', userId, { shouldValidate: true });
    clearErrors('root');
  };

  const onSubmit = async (values: AddProjectMemberFormValues) => {
    clearErrors('root');

    try {
      await addMemberMutation.mutateAsync({
        userId: values.userId,
        role: values.role,
      });
      reset({ userId: '', role: 'Contributor' });
      setSearchQuery('');
      onOpenChange(false);
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        if (err.status === 409) {
          if (err.code === 'PROJECT_MEMBER_ALREADY_EXISTS') {
            toast.error('This user is already a member of this project');
          }
          await Promise.all([
            queryClient.invalidateQueries({
              queryKey: projectKeys.members(projectId),
            }),
            queryClient.invalidateQueries({
              queryKey: projectKeys.detail(projectId),
            }),
          ]);
          onOpenChange(false);
          return;
        }

        if (err.status === 422) {
          let mappedField = false;
          if (err.details && err.details.length > 0) {
            for (const detail of err.details) {
              if (detail.field === 'userId' || detail.field === 'role') {
                setError(detail.field, {
                  type: 'server',
                  message: detail.message,
                });
                mappedField = true;
              }
            }
          }
          if (!mappedField) {
            setError('root', {
              type: 'server',
              message: err.message || 'Validation failed',
            });
          }
          return;
        }
      }
      // 403 / 429 / 5xx handled globally; keep dialog open so user can retry or cancel
    }
  };

  const userPickerLabelId = React.useId();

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
          className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-[480px] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-dialog border border-border bg-white p-8 shadow-xl focus:outline-none"
        >
          <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
            <div>
              <Dialog.Title className="text-lg font-semibold leading-6 text-text">
                Add Project Member
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-muted">
                Grant an active workspace user access to this project.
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

            <div className="space-y-2">
              <label
                id={userPickerLabelId}
                className="block text-[13px] font-medium leading-5 text-text"
              >
                User
              </label>

              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search active users by name or email..."
                aria-label="Search active users"
                disabled={isPending}
                leftIcon={<Search className="h-4 w-4" />}
                className="[&::-webkit-search-cancel-button]:hidden"
              />

              <input type="hidden" {...register('userId')} />

              {isLoadingUsers ? (
                <div
                  className="space-y-2 rounded-input border border-border p-3"
                  aria-busy="true"
                  aria-label="Loading workspace users"
                >
                  <SkeletonLine width="w-full" height="h-8" />
                  <SkeletonLine width="w-full" height="h-8" />
                  <SkeletonLine width="w-4/5" height="h-8" />
                </div>
              ) : (
                <div
                  role="listbox"
                  aria-labelledby={userPickerLabelId}
                  aria-invalid={Boolean(errors.userId) || undefined}
                  className={cn(
                    'max-h-52 overflow-y-auto rounded-input border bg-white divide-y divide-border',
                    errors.userId ? 'border-danger' : 'border-border',
                  )}
                >
                  {eligibleUsers.length === 0 ? (
                    <p className="px-3 py-6 text-center text-xs text-muted">
                      {searchQuery.trim()
                        ? 'No matching active users found.'
                        : 'All active workspace users are already members.'}
                    </p>
                  ) : (
                    eligibleUsers.map((user) => {
                      const isSelected = selectedUserId === user.id;
                      return (
                        <button
                          key={user.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={isPending}
                          onClick={() => handleSelectUser(user.id)}
                          className={cn(
                            'flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors duration-150',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
                            'disabled:cursor-not-allowed disabled:opacity-60',
                            isSelected
                              ? 'bg-primary-soft/60'
                              : 'hover:bg-surface',
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <Avatar fullName={user.fullName} size="sm" />
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium text-text">
                                {user.fullName}
                              </div>
                              <div className="truncate text-xs text-muted">
                                {user.email}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <Badge
                              variant="role"
                              value={user.globalRole}
                              size="sm"
                            />
                            {isSelected && (
                              <Check
                                className="h-4 w-4 text-primary"
                                aria-hidden="true"
                              />
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              )}

              {errors.userId?.message && (
                <p
                  role="alert"
                  className="text-xs font-medium leading-4 text-danger"
                >
                  {errors.userId.message}
                </p>
              )}
            </div>

            <Select
              label="Project Role"
              disabled={isPending}
              options={ROLE_OPTIONS}
              error={errors.role?.message}
              {...register('role')}
            />

            <p className="text-xs leading-relaxed text-muted">
              Members added here receive project-scoped access only. Global
              roles are managed by an Administrator.
            </p>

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
                {isPending ? 'Adding...' : 'Add Member'}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
