import type { ClientDTO, ExecutionMode, Server } from '@oidc-playground/shared';
import {
  Activity,
  ChevronDown,
  Copy,
  FlaskConical,
  Play,
  SkipForward,
  SlidersHorizontal,
} from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { StatusBadge } from '../../components/StatusBadge.js';
import { RUN_LAUNCH_OPTIONS, type RunLaunchKind, getPrimaryRunAction } from './step-utils.js';

export type ExperimentViewMode = 'builder' | 'runs';

export interface ExperimentHeaderProps {
  server: Server;
  client: ClientDTO;
  experimentName: string;
  defaultExecutionMode: ExecutionMode;
  mode: ExperimentViewMode;
  runCount: number;
  hasActiveRun?: boolean;
  isDirty?: boolean;
  launchingMode?: RunLaunchKind | null;
  disabled?: boolean;
  defaultMenuOpen?: boolean;
  onModeChange: (mode: ExperimentViewMode) => void;
  onLaunchRun: (kind: RunLaunchKind) => void;
}

function renderLaunchIcon(kind: RunLaunchKind) {
  switch (kind) {
    case 'browser':
      return <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    case 'copy_url':
      return <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    case 'step_by_step':
      return <SkipForward className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
}

export function ExperimentHeader({
  server,
  client,
  experimentName,
  defaultExecutionMode,
  mode,
  runCount,
  hasActiveRun = false,
  isDirty = false,
  launchingMode = null,
  disabled = false,
  defaultMenuOpen = false,
  onModeChange,
  onLaunchRun,
}: ExperimentHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(defaultMenuOpen);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();

  const primaryKind = getPrimaryRunAction(defaultExecutionMode);
  const primaryMeta =
    RUN_LAUNCH_OPTIONS.find((option) => option.kind === primaryKind) ?? RUN_LAUNCH_OPTIONS[0];
  const isBusy = launchingMode !== null || disabled;

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (
        splitContainerRef.current &&
        event.target instanceof Node &&
        !splitContainerRef.current.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = itemRefs.current.filter((item): item is HTMLButtonElement => item !== null);
    if (items.length === 0) {
      return;
    }
    const currentIndex = items.findIndex((item) => item === document.activeElement);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = items[(currentIndex + 1) % items.length];
      next?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = items[(currentIndex - 1 + items.length) % items.length];
      prev?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  const handleSelectOption = (kind: RunLaunchKind) => {
    setMenuOpen(false);
    onLaunchRun(kind);
  };

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-800 bg-slate-950/95 px-5">
      {/* Left: Breadcrumb + Title */}
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <FlaskConical className="h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] leading-none text-slate-400">
            <span className="truncate">{server.name}</span>
            <span aria-hidden="true" className="text-slate-600">
              ›
            </span>
            <span className="truncate">{client.name}</span>
          </div>
          <div className="mt-1 flex items-center gap-2">
            <h1 className="truncate text-sm font-semibold leading-tight text-slate-100">
              {experimentName}
            </h1>
            {isDirty ? <StatusBadge tone="warning" label="Unsaved" /> : null}
          </div>
        </div>
      </div>

      {/* Center: Segmented Builder | Runs (N) */}
      <div
        role="tablist"
        aria-label="Experiment mode"
        className="inline-flex shrink-0 items-center rounded-lg border border-slate-800 bg-slate-900/90 p-0.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'builder'}
          onClick={() => onModeChange('builder')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
            mode === 'builder'
              ? 'bg-slate-800 text-slate-100 shadow-sm'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Builder</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'runs'}
          onClick={() => onModeChange('runs')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
            mode === 'runs'
              ? 'bg-slate-800 text-slate-100 shadow-sm'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Activity className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Runs</span>
          <span
            className={`rounded px-1.5 py-0.2 font-mono text-[10px] tabular-nums ${
              mode === 'runs' ? 'bg-slate-950/80 text-slate-200' : 'bg-slate-950/60 text-slate-400'
            }`}
          >
            {runCount}
          </span>
          {hasActiveRun ? (
            <span
              className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400"
              aria-hidden="true"
            />
          ) : null}
        </button>
      </div>

      {/* Right: Primary Run Split Button */}
      <div className="flex shrink-0 justify-end">
        <div ref={splitContainerRef} className="relative inline-flex items-stretch">
          <button
            type="button"
            disabled={isBusy}
            title={primaryMeta?.label ?? 'Run All (Browser)'}
            onClick={() => onLaunchRun(primaryKind)}
            className="inline-flex items-center gap-1.5 rounded-l-md border border-emerald-500 bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-500 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {renderLaunchIcon(primaryKind)}
            <span>
              {launchingMode === 'step_by_step'
                ? 'Starting…'
                : launchingMode !== null
                  ? 'Running…'
                  : 'Run'}
            </span>
          </button>

          <button
            ref={triggerRef}
            type="button"
            disabled={isBusy}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls={menuId}
            aria-label="More run options"
            onClick={() => setMenuOpen((prev) => !prev)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' && !menuOpen) {
                event.preventDefault();
                setMenuOpen(true);
                queueMicrotask(() => {
                  itemRefs.current[0]?.focus();
                });
              }
            }}
            className="inline-flex items-center justify-center rounded-r-md border border-l-0 border-emerald-500 bg-emerald-600 px-2 py-1.5 text-white transition hover:bg-emerald-500 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {menuOpen ? (
            <div
              id={menuId}
              role="menu"
              aria-label="Run options"
              onKeyDown={handleMenuKeyDown}
              className="absolute top-full right-0 z-30 mt-1.5 w-72 rounded-lg border border-slate-700 bg-slate-900 p-1 shadow-2xl"
            >
              {RUN_LAUNCH_OPTIONS.map((option, idx) => {
                const isDefault = option.kind === primaryKind;
                return (
                  <button
                    key={option.kind}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    role="menuitem"
                    disabled={isBusy}
                    onClick={() => handleSelectOption(option.kind)}
                    className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition hover:bg-slate-800 focus:bg-slate-800 focus:outline-none disabled:opacity-50"
                  >
                    <span className="mt-0.5 text-emerald-400">{renderLaunchIcon(option.kind)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2 text-xs font-medium text-slate-100">
                        <span>{option.label}</span>
                        {isDefault ? (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                            Default
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-slate-400">
                        {option.description}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
