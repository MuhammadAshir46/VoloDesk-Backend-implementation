import * as React from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, Bell, Lock } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useChangePassword, useUpdateProfile } from '@/hooks/useUserMutations';
import { ApiClientError } from '@/types/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';

const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

const profileSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(1, 'Full name is required')
    .max(100, 'Full name cannot exceed 100 characters'),
  configuredCapacityHours: z
    .number({ invalid_type_error: 'Enter a valid number between 10 and 80' })
    .int('Capacity must be a whole number')
    .min(10, 'Configured capacity must be at least 10 hours/week')
    .max(80, 'Configured capacity cannot exceed 80 hours/week'),
});

type ProfileFormValues = z.infer<typeof profileSchema>;

const securitySchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(72, 'Password cannot exceed 72 characters')
      .regex(
        PASSWORD_REGEX,
        'Include uppercase, lowercase, a number, and a special character',
      ),
    confirmNewPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    path: ['confirmNewPassword'],
    message: 'Passwords do not match',
  });

type SecurityFormValues = z.infer<typeof securitySchema>;

function formatMemberSince(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

export function Profile() {
  const { user } = useAuth();
  const updateProfileMutation = useUpdateProfile();
  const changePasswordMutation = useChangePassword();

  const {
    register: registerProfile,
    handleSubmit: handleProfileSubmit,
    reset: resetProfile,
    setError: setProfileError,
    formState: {
      errors: profileErrors,
      isDirty: isProfileDirty,
      isSubmitting: isProfileSubmitting,
    },
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      fullName: user?.fullName ?? '',
      configuredCapacityHours: user?.configuredCapacityHours ?? 40,
    },
  });

  React.useEffect(() => {
    if (!user) return;
    resetProfile({
      fullName: user.fullName,
      configuredCapacityHours: user.configuredCapacityHours,
    });
  }, [user, resetProfile]);

  const {
    register: registerSecurity,
    handleSubmit: handleSecuritySubmit,
    setError: setSecurityError,
    formState: {
      errors: securityErrors,
      isSubmitting: isSecuritySubmitting,
    },
  } = useForm<SecurityFormValues>({
    resolver: zodResolver(securitySchema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmNewPassword: '',
    },
  });

  const onSaveProfile = async (values: ProfileFormValues) => {
    try {
      const updated = await updateProfileMutation.mutateAsync({
        fullName: values.fullName,
        configuredCapacityHours: values.configuredCapacityHours,
      });
      resetProfile({
        fullName: updated.fullName,
        configuredCapacityHours: updated.configuredCapacityHours,
      });
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.status === 422) {
        let mappedField = false;
        if (err.details && err.details.length > 0) {
          for (const detail of err.details) {
            if (
              detail.field === 'fullName' ||
              detail.field === 'configuredCapacityHours'
            ) {
              setProfileError(detail.field, { type: 'server', message: detail.message });
              mappedField = true;
            }
          }
        }
        if (!mappedField) {
          setProfileError('root', { type: 'server', message: err.message });
        }
      }
    }
  };

  const onChangePassword = async (values: SecurityFormValues) => {
    try {
      await changePasswordMutation.mutateAsync({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        if (err.status === 401) {
          setSecurityError('currentPassword', {
            type: 'server',
            message: 'Current password is incorrect',
          });
          return;
        }

        if (err.status === 422) {
          let mappedField = false;
          if (err.details && err.details.length > 0) {
            for (const detail of err.details) {
              if (
                detail.field === 'currentPassword' ||
                detail.field === 'newPassword' ||
                detail.field === 'confirmNewPassword'
              ) {
                setSecurityError(detail.field, { type: 'server', message: detail.message });
                mappedField = true;
              }
            }
          }
          if (!mappedField) {
            setSecurityError('root', { type: 'server', message: err.message });
          }
        }
      }
    }
  };

  if (!user) {
    return null;
  }

  const isSavingProfile = isProfileSubmitting || updateProfileMutation.isPending;
  const isUpdatingPassword = isSecuritySubmitting || changePasswordMutation.isPending;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Profile"
        description="Manage your personal details and account security."
        breadcrumbs={[
          { label: 'Workspace', to: '/overview' },
          { label: 'Profile' },
        ]}
      />

      <div className="max-w-[720px] space-y-6">
        {/* CARD 1 — Personal Information */}
        <Card padding="md" className="p-6 space-y-6">
          <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-[20px] font-semibold leading-snug text-text">
              Personal Information
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="role" value={user.globalRole} />
              <Badge variant="status" value={user.isActive ? 'Active' : 'Inactive'} />
            </div>
          </div>

          <p className="text-[13px] text-muted">
            Member since{' '}
            <span className="font-medium text-text tabular-nums">
              {formatMemberSince(user.createdAt)}
            </span>
          </p>

          {profileErrors.root?.message && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-input border border-danger/30 bg-danger/5 px-3 py-2.5 text-[13px] text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{profileErrors.root.message}</span>
            </div>
          )}

          <form onSubmit={handleProfileSubmit(onSaveProfile)} noValidate className="space-y-4">
            <Input
              label="Full Name"
              type="text"
              maxLength={100}
              autoComplete="name"
              error={profileErrors.fullName?.message}
              {...registerProfile('fullName')}
            />

            <Input
              label="Email"
              type="email"
              value={user.email}
              readOnly
              disabled
              leftIcon={<Lock className="h-4 w-4" />}
              hint="Email is managed by your administrator"
            />

            <Input
              label="Configured Capacity"
              type="number"
              min={10}
              max={80}
              className="pr-28 tabular-nums"
              rightIcon={
                <span className="pointer-events-none text-xs text-muted whitespace-nowrap">
                  hours/week
                </span>
              }
              error={profileErrors.configuredCapacityHours?.message}
              {...registerProfile('configuredCapacityHours', { valueAsNumber: true })}
            />

            <div className="flex justify-end pt-2">
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={isSavingProfile}
                disabled={!isProfileDirty || isSavingProfile}
              >
                Save Changes
              </Button>
            </div>
          </form>
        </Card>

        {/* CARD 2 — Security */}
        <Card padding="md" className="p-6 space-y-6">
          <div className="border-b border-border pb-4">
            <h2 className="text-[20px] font-semibold leading-snug text-text">Security</h2>
          </div>

          {securityErrors.root?.message && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-input border border-danger/30 bg-danger/5 px-3 py-2.5 text-[13px] text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{securityErrors.root.message}</span>
            </div>
          )}

          <form onSubmit={handleSecuritySubmit(onChangePassword)} noValidate className="space-y-4">
            <Input
              label="Current Password"
              type="password"
              autoComplete="current-password"
              error={securityErrors.currentPassword?.message}
              {...registerSecurity('currentPassword')}
            />

            <Input
              label="New Password"
              type="password"
              autoComplete="new-password"
              hint="Minimum 8 characters with uppercase, lowercase, number, and symbol"
              error={securityErrors.newPassword?.message}
              {...registerSecurity('newPassword')}
            />

            <Input
              label="Confirm New Password"
              type="password"
              autoComplete="new-password"
              error={securityErrors.confirmNewPassword?.message}
              {...registerSecurity('confirmNewPassword')}
            />

            <p className="text-[13px] text-muted">
              Changing your password will sign you out of all sessions.
            </p>

            <div className="flex justify-end pt-2">
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={isUpdatingPassword}
                disabled={isUpdatingPassword}
              >
                Change Password
              </Button>
            </div>
          </form>
        </Card>

        {/* CARD 3 — Notification Preferences */}
        <Card padding="md" className="bg-surface/70 p-6">
          <div className="flex items-start gap-3">
            <div className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-white text-muted">
              <Bell className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-text">Notification Preferences</h2>
              <p className="text-[13px] text-muted">
                Notification preferences will be available in a future update.
              </p>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
