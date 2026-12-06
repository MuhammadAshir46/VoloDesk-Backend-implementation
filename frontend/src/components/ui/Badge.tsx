import {
  Briefcase,
  CheckCircle2,
  Eye,
  MinusCircle,
  ShieldCheck,
  User,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/cn';

export interface BadgeProps {
  variant: 'role' | 'status';
  value: string;
  size?: 'sm' | 'md';
  className?: string;
}

interface BadgeStyle {
  container: string;
  icon: LucideIcon;
}

const ROLE_STYLES: Record<string, BadgeStyle> = {
  Administrator: {
    container: 'bg-primary-soft text-primary border-primary/25',
    icon: ShieldCheck,
  },
  'Project Manager': {
    container: 'bg-info/10 text-info border-info/25',
    icon: Briefcase,
  },
  'Team Member': {
    container: 'bg-surface text-text border-border',
    icon: User,
  },
  Viewer: {
    container: 'bg-surface text-muted border-border',
    icon: Eye,
  },
};

const STATUS_STYLES: Record<string, BadgeStyle> = {
  Active: {
    container: 'bg-success/10 text-success border-success/25',
    icon: CheckCircle2,
  },
  Inactive: {
    container: 'bg-surface text-muted border-border',
    icon: MinusCircle,
  },
};

export function Badge({ variant, value, size = 'sm', className }: BadgeProps) {
  const styleMap = variant === 'role' ? ROLE_STYLES : STATUS_STYLES;
  const fallback: BadgeStyle = {
    container: 'bg-surface text-muted border-border',
    icon: variant === 'role' ? User : MinusCircle,
  };
  const resolved = styleMap[value] ?? fallback;
  const Icon = resolved.icon;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border font-medium whitespace-nowrap shrink-0',
        size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-[13px]',
        resolved.container,
        className,
      )}
    >
      <Icon
        className={cn('shrink-0', size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4')}
        aria-hidden="true"
      />
      <span>{value}</span>
    </span>
  );
}
