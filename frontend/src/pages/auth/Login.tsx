import * as React from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, Lock, Mail, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { ApiClientError } from '@/types/api';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Card } from '@/components/ui/Card';

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  remember: z.boolean(),
});

type LoginFormValues = z.infer<typeof loginSchema>;

function resolveSafeNextPath(rawNext: string | null): string {
  if (!rawNext) return '/overview';
  if (!rawNext.startsWith('/') || rawNext.startsWith('//')) return '/overview';
  if (
    rawNext.startsWith('/login') ||
    rawNext.startsWith('/session-expired') ||
    rawNext.startsWith('/account-locked')
  ) {
    return '/overview';
  }
  return rawNext;
}

export function Login() {
  const { login, status } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [rateLimitCooldown, setRateLimitCooldown] = React.useState(false);

  const nextPath = React.useMemo(
    () => resolveSafeNextPath(searchParams.get('next')),
    [searchParams],
  );

  React.useEffect(() => {
    if (status === 'authenticated') {
      navigate(nextPath, { replace: true });
    }
  }, [status, navigate, nextPath]);

  React.useEffect(() => {
    if (!rateLimitCooldown) return;
    const timer = window.setTimeout(() => {
      setRateLimitCooldown(false);
    }, 5000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [rateLimitCooldown]);

  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: '',
      password: '',
      remember: true,
    },
  });

  const emailValue = watch('email');
  const passwordValue = watch('password');
  const isFormEmpty = !emailValue?.trim() || !passwordValue;

  const onSubmit = async (values: LoginFormValues) => {
    try {
      await login(values.email, values.password, values.remember);
      const fromState = (location.state as { from?: string } | null)?.from;
      navigate(nextPath !== '/overview' ? nextPath : resolveSafeNextPath(fromState ?? null), {
        replace: true,
      });
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        if (err.status === 401) {
          setError('root', {
            type: 'manual',
            message: 'Invalid email or password',
          });
          return;
        }

        if (err.status === 423) {
          navigate('/account-locked', {
            replace: true,
            state: { retryAfter: err.retryAfterSeconds },
          });
          return;
        }

        if (err.status === 429) {
          if (!err.handledByInterceptor) {
            toast.warning('Too many requests. Please wait a moment.');
          }
          setRateLimitCooldown(true);
          return;
        }

        if (err.status === 422) {
          let mappedFieldError = false;
          if (err.details && err.details.length > 0) {
            for (const detail of err.details) {
              if (detail.field === 'email' || detail.field === 'password') {
                setError(detail.field, { type: 'server', message: detail.message });
                mappedFieldError = true;
              }
            }
          }
          if (!mappedFieldError) {
            setError('root', { type: 'server', message: err.message });
          }
          return;
        }

        if (err.status === 403) {
          setError('root', {
            type: 'server',
            message: err.message || 'Your account does not have access.',
          });
          return;
        }

        setError('root', {
          type: 'server',
          message: err.message || 'Unable to sign in. Please try again.',
        });
        return;
      }

      setError('root', {
        type: 'server',
        message: 'Unable to sign in. Please try again.',
      });
    }
  };

  return (
    <div className="min-h-screen bg-canvas lg:grid lg:grid-cols-2">
      {/* Left brand panel (lg+) */}
      <div className="relative hidden overflow-hidden border-r border-border bg-white lg:flex lg:flex-col lg:justify-between lg:p-12">
        {/* Subtle decorative geometry in primary-soft and coral */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -left-24 h-80 w-80 rounded-full bg-primary-soft/70 blur-2xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -right-24 h-80 w-80 rounded-full bg-coral/20 blur-2xl"
        />

        <div className="relative z-10 flex flex-col items-start">
          <img src="/logo.svg" alt="VoloDesk" className="h-12 w-12" />
          <span className="mt-3 text-[24px] font-bold leading-tight tracking-tight text-text">
            VoloDesk
          </span>
        </div>

        <div className="relative z-10 max-w-md space-y-6">
          <h1 className="text-[32px] font-bold leading-[1.2] tracking-tight text-text [text-wrap:balance]">
            Manage projects. Collaborate live. Understand risk.
          </h1>
          <p className="text-[15px] leading-relaxed text-muted">
            A unified workspace for engineering and delivery teams to coordinate tasks, track
            dependencies, and review advisory risk intelligence in real time.
          </p>

          <div className="space-y-3 border-t border-border pt-6">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <p className="text-[13px] text-muted">
                Role-scoped access across workspace, team, and project tiers.
              </p>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-muted">
          VoloDesk Workspace Platform
        </div>
      </div>

      {/* Right form card column */}
      <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10 sm:px-6">
        <div className="mb-6 flex flex-col items-center lg:hidden">
          <img src="/logo.svg" alt="VoloDesk" className="h-12 w-12" />
          <span className="mt-2.5 text-[24px] font-bold leading-tight tracking-tight text-text">
            VoloDesk
          </span>
        </div>

        <Card padding="none" className="w-full max-w-[400px] rounded-[14px] p-8 shadow-sm">
          <div className="mb-6 hidden flex-col items-start lg:flex">
            <img src="/logo.svg" alt="VoloDesk" className="h-12 w-12" />
            <span className="mt-2 text-[24px] font-bold leading-tight tracking-tight text-text">
              VoloDesk
            </span>
          </div>

          <div className="mb-6 space-y-1">
            <h2 className="text-[26px] font-semibold leading-tight tracking-tight text-text">
              Welcome back
            </h2>
            <p className="text-sm text-muted">Log in to your VoloDesk workspace</p>
          </div>

          {errors.root?.message && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 rounded-input border border-danger/30 bg-danger/5 px-3 py-2.5 text-[13px] text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errors.root.message}</span>
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
            <Input
              label="Email"
              type="email"
              placeholder="name@organization.com"
              autoComplete="email"
              leftIcon={<Mail className="h-4 w-4" />}
              error={errors.email?.message}
              {...register('email')}
            />

            <Input
              label="Password"
              type="password"
              placeholder="Enter your password"
              autoComplete="current-password"
              leftIcon={<Lock className="h-4 w-4" />}
              error={errors.password?.message}
              {...register('password')}
            />

            <div className="flex items-center justify-between pt-1">
              <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-text select-none">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-border text-primary accent-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                  {...register('remember')}
                />
                <span>Remember me</span>
              </label>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="md"
              loading={isSubmitting}
              disabled={isSubmitting || isFormEmpty || rateLimitCooldown}
              className="mt-2 w-full"
            >
              {rateLimitCooldown ? 'Please wait...' : 'Log in'}
            </Button>
          </form>

          <p className="mt-6 text-center text-xs text-muted">
            Accounts are provisioned by your administrator.
          </p>
        </Card>
      </div>
    </div>
  );
}
