import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { useCreateUser } from '@/hooks/useUserMutations';
import { ApiClientError } from '@/types/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Select, type SelectOption } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';

const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

const createUserSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(1, 'Full name is required')
    .max(100, 'Full name cannot exceed 100 characters'),
  email: z
    .string()
    .trim()
    .email('Enter a valid email address')
    .max(255, 'Email cannot exceed 255 characters'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(72, 'Password cannot exceed 72 characters')
    .regex(
      PASSWORD_REGEX,
      'Include uppercase, lowercase, a number, and a special character',
    ),
  globalRole: z.enum([
    'Administrator',
    'Project Manager',
    'Team Member',
    'Viewer',
  ]),
  configuredCapacityHours: z
    .number({ invalid_type_error: 'Enter a valid number between 10 and 80' })
    .int('Capacity must be a whole number')
    .min(10, 'Configured capacity must be at least 10 hours/week')
    .max(80, 'Configured capacity cannot exceed 80 hours/week'),
});

type CreateUserFormValues = z.infer<typeof createUserSchema>;

const ROLE_OPTIONS: SelectOption[] = [
  { value: 'Administrator', label: 'Administrator' },
  { value: 'Project Manager', label: 'Project Manager' },
  { value: 'Team Member', label: 'Team Member' },
  { value: 'Viewer', label: 'Viewer' },
];

export function CreateUser() {
  const navigate = useNavigate();
  const createUserMutation = useCreateUser();

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateUserFormValues>({
    resolver: zodResolver(createUserSchema),
    defaultValues: {
      fullName: '',
      email: '',
      password: '',
      globalRole: 'Team Member',
      configuredCapacityHours: 40,
    },
  });

  const onSubmit = async (values: CreateUserFormValues) => {
    try {
      const createdUser = await createUserMutation.mutateAsync({
        fullName: values.fullName,
        email: values.email,
        password: values.password,
        globalRole: values.globalRole,
        configuredCapacityHours: values.configuredCapacityHours,
      });

      toast.success('User created');
      navigate(`/admin/users/${createdUser.id}`, { replace: true });
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        if (err.status === 409 && err.code === 'USER_ALREADY_EXISTS') {
          setError('email', {
            type: 'server',
            message: 'A user with this email already exists',
          });
          return;
        }

        if (err.status === 422) {
          let mappedField = false;
          if (err.details && err.details.length > 0) {
            for (const detail of err.details) {
              if (
                detail.field === 'fullName' ||
                detail.field === 'email' ||
                detail.field === 'password' ||
                detail.field === 'globalRole' ||
                detail.field === 'configuredCapacityHours'
              ) {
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

  const isBusy = isSubmitting || createUserMutation.isPending;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/admin/users"
          className="mb-3 inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Users</span>
        </Link>

        <PageHeader
          title="Create User"
          description="Provision a new account for your workspace."
          breadcrumbs={[
            { label: 'Workspace', to: '/overview' },
            { label: 'Users', to: '/admin/users' },
            { label: 'Create User' },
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
            label="Full Name"
            type="text"
            autoComplete="name"
            maxLength={100}
            error={errors.fullName?.message}
            {...register('fullName')}
          />

          <Input
            label="Email"
            type="email"
            autoComplete="email"
            maxLength={255}
            error={errors.email?.message}
            {...register('email')}
          />

          <Input
            label="Password"
            type="password"
            autoComplete="new-password"
            hint="Minimum 8 characters with uppercase, lowercase, number, and symbol"
            error={errors.password?.message}
            {...register('password')}
          />

          <Select
            label="Role"
            options={ROLE_OPTIONS}
            error={errors.globalRole?.message}
            {...register('globalRole')}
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
            error={errors.configuredCapacityHours?.message}
            {...register('configuredCapacityHours', { valueAsNumber: true })}
          />

          <div className="flex items-center justify-end gap-3 border-t border-border pt-4">
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={isBusy}
              onClick={() => navigate('/admin/users')}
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
              Create User
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
