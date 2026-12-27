import type { ReactNode } from 'react';

export interface PageHeaderBreadcrumb {
  label: string;
  onClick?: () => void;
}

export interface PageHeaderProps {
  icon: ReactNode;
  title: string;
  breadcrumbs?: PageHeaderBreadcrumb[];
  badges?: ReactNode;
  center?: ReactNode;
  actions?: ReactNode;
}

export function PageHeader({ icon, title, breadcrumbs, badges, center, actions }: PageHeaderProps) {
  const hasBreadcrumbs = breadcrumbs !== undefined && breadcrumbs.length > 0;

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-800 bg-slate-950/95 px-5">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="shrink-0">{icon}</span>
        <div className="min-w-0">
          {hasBreadcrumbs ? (
            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-1.5 text-[11px] leading-none text-slate-400"
            >
              {breadcrumbs.map((crumb, index) => (
                <span key={`${crumb.label}-${index}`} className="flex min-w-0 items-center gap-1.5">
                  {index > 0 ? (
                    <span aria-hidden="true" className="text-slate-600">
                      ›
                    </span>
                  ) : null}
                  {crumb.onClick ? (
                    <button
                      type="button"
                      onClick={crumb.onClick}
                      className="truncate rounded text-slate-400 transition hover:text-sky-300 hover:underline focus-visible:outline-2 focus-visible:outline-sky-400"
                    >
                      {crumb.label}
                    </button>
                  ) : (
                    <span className="truncate">{crumb.label}</span>
                  )}
                </span>
              ))}
            </nav>
          ) : null}

          <div className={`${hasBreadcrumbs ? 'mt-1' : ''} flex min-w-0 items-center gap-2`}>
            <h1 className="truncate text-sm font-semibold leading-tight text-slate-100">{title}</h1>
            {badges ? <div className="flex shrink-0 items-center gap-1.5">{badges}</div> : null}
          </div>
        </div>
      </div>

      {center ? <div className="shrink-0">{center}</div> : null}

      {actions ? (
        <div className="flex shrink-0 items-center justify-end gap-2">{actions}</div>
      ) : null}
    </header>
  );
}
