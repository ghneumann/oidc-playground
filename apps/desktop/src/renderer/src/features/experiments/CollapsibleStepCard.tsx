import type { ClientDTO, ExperimentStep, StepType } from '@oidc-playground/shared';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  KeyRound,
  Link2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useId } from 'react';
import { StepConfigEditor } from './StepConfigEditor.js';
import { type PriorStepOption, STEP_TYPE_META, summarizeStep } from './step-utils.js';

export interface CollapsibleStepCardProps {
  step: ExperimentStep;
  index: number;
  totalSteps: number;
  expanded: boolean;
  client: ClientDTO;
  priorSteps: readonly PriorStepOption[];
  disabled?: boolean;
  onToggleExpand: () => void;
  onUpdate: (updater: (step: ExperimentStep) => ExperimentStep) => void;
  onMove: (direction: 'up' | 'down') => void;
  onDuplicate: () => void;
  onRemove: () => void;
}

function renderStepTypeIcon(type: StepType) {
  switch (type) {
    case 'authorize':
      return <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />;
    case 'token_exchange':
      return <KeyRound className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />;
    case 'userinfo':
      return <UserCheck className="h-3.5 w-3.5 shrink-0 text-violet-400" aria-hidden="true" />;
    case 'token_refresh':
      return <RefreshCw className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />;
  }
}

function hasExplicitStepReference(step: ExperimentStep): boolean {
  switch (step.type) {
    case 'authorize':
      return false;
    case 'token_exchange':
      return Boolean(
        (step.config.code.mode === 'from_context' && step.config.code.fromStepId) ||
          (step.config.codeVerifier.mode === 'from_context' && step.config.codeVerifier.fromStepId),
      );
    case 'userinfo':
      return Boolean(
        step.config.accessToken.mode === 'from_context' && step.config.accessToken.fromStepId,
      );
    case 'token_refresh':
      return Boolean(
        step.config.refreshToken.mode === 'from_context' && step.config.refreshToken.fromStepId,
      );
  }
}

export function CollapsibleStepCard({
  step,
  index,
  totalSteps,
  expanded,
  client,
  priorSteps,
  disabled = false,
  onToggleExpand,
  onUpdate,
  onMove,
  onDuplicate,
  onRemove,
}: CollapsibleStepCardProps) {
  const stepNameId = useId();
  const continueId = useId();

  const summary = summarizeStep(step, {
    priorSteps,
    clientDefaultScopes: client.defaultScopes,
  });
  const pinnedRef = hasExplicitStepReference(step);

  return (
    <li
      className={`rounded-xl border transition ${
        step.enabled
          ? expanded
            ? 'border-slate-700 bg-slate-900/75'
            : 'border-slate-800 bg-slate-900/50 hover:border-slate-700'
          : 'border-slate-800/70 bg-slate-900/25 opacity-70'
      }`}
    >
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggleExpand}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-1 py-0.5 text-left focus-visible:outline-2 focus-visible:outline-sky-400"
        >
          <span className="text-slate-500">
            {expanded ? (
              <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
          </span>

          <span className="w-6 shrink-0 font-mono text-xs font-semibold text-slate-500 tabular-nums">
            #{index + 1}
          </span>

          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-800 bg-slate-950/90 px-2 py-0.5 text-[11px] font-medium text-slate-300">
            {renderStepTypeIcon(step.type)}
            <span>{STEP_TYPE_META[step.type].label}</span>
          </span>

          <span className="shrink-0 text-xs font-semibold text-slate-100">{step.name}</span>

          <span className="hidden min-w-0 flex-1 truncate font-mono text-[11px] text-slate-400 sm:inline">
            <span className="mr-2 text-slate-600" aria-hidden="true">
              ·
            </span>
            {summary}
          </span>

          {pinnedRef ? (
            <span
              title="References a specific prior step"
              className="hidden shrink-0 items-center gap-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300 md:inline-flex"
            >
              <Link2 className="h-2.5 w-2.5" aria-hidden="true" />
              <span>Pinned</span>
            </span>
          ) : null}

          {step.continueOnError ? (
            <span className="hidden shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 lg:inline">
              continueOnError
            </span>
          ) : null}

          {!step.enabled ? (
            <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
              Disabled
            </span>
          ) : null}
        </button>

        <div className="flex shrink-0 items-center gap-1.5 border-l border-slate-800/90 pl-2.5">
          <label
            title={step.enabled ? 'Step enabled' : 'Step disabled'}
            className="inline-flex cursor-pointer items-center gap-1.5 pr-1 text-[11px] text-slate-400 select-none"
          >
            <input
              type="checkbox"
              aria-label={`Enable step ${step.name}`}
              disabled={disabled}
              checked={step.enabled}
              onChange={(e) =>
                onUpdate((prev) => ({
                  ...prev,
                  enabled: e.target.checked,
                }))
              }
              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500 focus-visible:outline-2 focus-visible:outline-sky-400"
            />
            <span className="sr-only">Enabled</span>
          </label>

          <button
            type="button"
            disabled={disabled || index === 0}
            aria-label={`Move step ${step.name} up`}
            title="Move up"
            onClick={() => onMove('up')}
            className="rounded border border-slate-800 bg-slate-950 p-1 text-slate-400 transition hover:border-slate-600 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={disabled || index === totalSteps - 1}
            aria-label={`Move step ${step.name} down`}
            title="Move down"
            onClick={() => onMove('down')}
            className="rounded border border-slate-800 bg-slate-950 p-1 text-slate-400 transition hover:border-slate-600 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={disabled}
            aria-label={`Duplicate step ${step.name}`}
            title="Duplicate step"
            onClick={onDuplicate}
            className="rounded border border-slate-800 bg-slate-950 p-1 text-slate-400 transition hover:border-slate-600 hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-35"
          >
            <CopyPlus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={disabled}
            aria-label={`Remove step ${step.name}`}
            title="Remove step"
            onClick={onRemove}
            className="rounded border border-slate-800 bg-slate-950 p-1 text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {expanded ? (
        <div className="space-y-4 border-t border-slate-800/80 px-4 py-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-[200px] flex-1">
              <label htmlFor={stepNameId} className="block text-xs font-medium text-slate-300">
                Step Name
              </label>
              <input
                id={stepNameId}
                type="text"
                disabled={disabled}
                value={step.name}
                onChange={(e) => onUpdate((prev) => ({ ...prev, name: e.target.value }))}
                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
              />
            </div>

            <label
              htmlFor={continueId}
              className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300 select-none"
            >
              <input
                id={continueId}
                type="checkbox"
                disabled={disabled}
                checked={step.continueOnError}
                onChange={(e) =>
                  onUpdate((prev) => ({
                    ...prev,
                    continueOnError: e.target.checked,
                  }))
                }
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-amber-500 focus-visible:outline-2 focus-visible:outline-amber-400"
              />
              <span>Continue on error</span>
            </label>
          </div>

          <StepConfigEditor
            type={step.type}
            config={step.config}
            client={client}
            priorSteps={priorSteps}
            disabled={disabled}
            onChange={(nextConfig) =>
              onUpdate((prev) => ({ ...prev, config: nextConfig }) as ExperimentStep)
            }
          />
        </div>
      ) : null}
    </li>
  );
}
