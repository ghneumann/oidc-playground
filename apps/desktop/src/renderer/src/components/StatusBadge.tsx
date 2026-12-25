import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Clock,
  KeyRound,
  LockOpen,
  MinusCircle,
  Pencil,
  XCircle,
} from 'lucide-react';
import type { ReactNode } from 'react';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export type KnownBadgeVariant =
  | 'discovered'
  | 'overridden'
  | 'missing'
  | 'keychain'
  | 'plain'
  | 'none'
  | 'pending'
  | 'running'
  | 'waiting_callback'
  | 'paused'
  | 'completed'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'skipped';

export interface StatusBadgeProps {
  variant?: KnownBadgeVariant;
  tone?: BadgeTone;
  label?: string;
  icon?: ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'border-slate-700 bg-slate-800/80 text-slate-300',
  info: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
  success: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  warning: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  danger: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
};

const VARIANT_CONFIG: Record<
  KnownBadgeVariant,
  { tone: BadgeTone; label: string; icon: ReactNode }
> = {
  discovered: {
    tone: 'success',
    label: 'Discovered',
    icon: <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  overridden: {
    tone: 'info',
    label: 'Overridden',
    icon: <Pencil className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  missing: {
    tone: 'neutral',
    label: 'Missing',
    icon: <MinusCircle className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  keychain: {
    tone: 'success',
    label: 'Keychain',
    icon: <KeyRound className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  plain: {
    tone: 'warning',
    label: 'Plaintext',
    icon: <LockOpen className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  none: {
    tone: 'neutral',
    label: 'No secret',
    icon: <MinusCircle className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  pending: {
    tone: 'neutral',
    label: 'Pending',
    icon: <CircleDashed className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  running: {
    tone: 'info',
    label: 'Running',
    icon: <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  waiting_callback: {
    tone: 'warning',
    label: 'Waiting callback',
    icon: <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  paused: {
    tone: 'warning',
    label: 'Paused',
    icon: <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  completed: {
    tone: 'success',
    label: 'Completed',
    icon: <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  succeeded: {
    tone: 'success',
    label: 'Succeeded',
    icon: <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  failed: {
    tone: 'danger',
    label: 'Failed',
    icon: <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  cancelled: {
    tone: 'neutral',
    label: 'Cancelled',
    icon: <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  skipped: {
    tone: 'neutral',
    label: 'Skipped',
    icon: <MinusCircle className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
};

export function StatusBadge({ variant, tone, label, icon, className = '' }: StatusBadgeProps) {
  const preset = variant ? VARIANT_CONFIG[variant] : undefined;
  const resolvedTone = tone ?? preset?.tone ?? 'neutral';
  const resolvedLabel = label ?? preset?.label ?? '';
  const resolvedIcon = icon ?? preset?.icon;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap ${TONE_CLASSES[resolvedTone]} ${className}`}
    >
      {resolvedIcon}
      <span>{resolvedLabel}</span>
    </span>
  );
}
