import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';

export type NoticeTone = 'info' | 'success' | 'warning' | 'danger';

export interface NoticeBannerProps {
  tone: NoticeTone;
  title?: string;
  children: ReactNode;
  className?: string;
}

const STYLES: Record<NoticeTone, { box: string; icon: ReactNode }> = {
  info: {
    box: 'border-sky-500/35 bg-sky-500/10 text-sky-200',
    icon: <Info className="h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />,
  },
  success: {
    box: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200',
    icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />,
  },
  warning: {
    box: 'border-amber-500/35 bg-amber-500/10 text-amber-200',
    icon: <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />,
  },
  danger: {
    box: 'border-rose-500/35 bg-rose-500/10 text-rose-200',
    icon: <XCircle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />,
  },
};

export function NoticeBanner({ tone, title, children, className = '' }: NoticeBannerProps) {
  const style = STYLES[tone];
  const isAlert = tone === 'danger' || tone === 'warning';

  return (
    <div
      role={isAlert ? 'alert' : 'status'}
      className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm ${style.box} ${className}`}
    >
      <div className="mt-0.5">{style.icon}</div>
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        <div className={title ? 'mt-0.5 text-xs leading-5 opacity-95' : 'text-xs leading-5'}>
          {children}
        </div>
      </div>
    </div>
  );
}
