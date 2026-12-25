import type { ValueSource } from '@oidc-playground/shared';
import { Ban, Link2, Type } from 'lucide-react';
import { useId } from 'react';
import type { PriorStepOption } from './step-utils.js';

export interface ValueSourceFieldProps {
  label: string;
  description?: string;
  value: ValueSource;
  onChange: (next: ValueSource) => void;
  priorSteps: readonly PriorStepOption[];
  literalPlaceholder?: string;
  disabled?: boolean;
}

const MODES: ReadonlyArray<{
  mode: ValueSource['mode'];
  label: string;
  icon: typeof Link2;
}> = [
  { mode: 'from_context', label: 'From Context', icon: Link2 },
  { mode: 'literal', label: 'Literal', icon: Type },
  { mode: 'omit', label: 'Omit', icon: Ban },
];

export function ValueSourceField({
  label,
  description,
  value,
  onChange,
  priorSteps,
  literalPlaceholder = 'Enter literal override value',
  disabled = false,
}: ValueSourceFieldProps) {
  const inputId = useId();
  const selectId = useId();

  const handleModeChange = (nextMode: ValueSource['mode']) => {
    if (nextMode === value.mode) {
      return;
    }
    if (nextMode === 'from_context') {
      onChange({ mode: 'from_context' });
      return;
    }
    if (nextMode === 'literal') {
      onChange({ mode: 'literal', value: '' });
      return;
    }
    onChange({ mode: 'omit' });
  };

  const selectedPriorStepId = value.mode === 'from_context' ? (value.fromStepId ?? '') : '';
  const hasDanglingPriorStep =
    value.mode === 'from_context' &&
    Boolean(value.fromStepId) &&
    !priorSteps.some((step) => step.id === value.fromStepId);

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <label
            htmlFor={value.mode === 'literal' ? inputId : selectId}
            className="block text-xs font-medium text-slate-200"
          >
            {label}
          </label>
          {description ? <p className="mt-0.5 text-[11px] text-slate-400">{description}</p> : null}
        </div>

        <fieldset
          aria-label={`${label} source mode`}
          className="m-0 inline-flex rounded-md border border-slate-800 bg-slate-900 p-0.5"
        >
          {MODES.map((item) => {
            const Icon = item.icon;
            const active = value.mode === item.mode;
            return (
              <button
                key={item.mode}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => handleModeChange(item.mode)}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50 ${
                  active
                    ? item.mode === 'omit'
                      ? 'bg-amber-500/20 text-amber-200'
                      : item.mode === 'literal'
                        ? 'bg-violet-500/20 text-violet-200'
                        : 'bg-sky-600/30 text-sky-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3 w-3" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </fieldset>
      </div>

      <div className="mt-2.5">
        {value.mode === 'from_context' ? (
          <div>
            <select
              id={selectId}
              disabled={disabled}
              value={selectedPriorStepId}
              onChange={(event) => {
                const nextStepId = event.target.value;
                onChange(
                  nextStepId
                    ? { mode: 'from_context', fromStepId: nextStepId }
                    : { mode: 'from_context' },
                );
              }}
              className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
            >
              <option value="">Latest from context (automatic)</option>
              {priorSteps.map((step) => (
                <option key={step.id} value={step.id}>
                  #{step.position + 1} · {step.name} ({step.type})
                </option>
              ))}
              {hasDanglingPriorStep ? (
                <option value={selectedPriorStepId}>
                  Missing prior step ({selectedPriorStepId.slice(0, 8)})
                </option>
              ) : null}
            </select>
            {priorSteps.length === 0 ? (
              <p className="mt-1 text-[11px] text-slate-500">
                No earlier steps in pipeline; resolves from RunContext if populated.
              </p>
            ) : null}
          </div>
        ) : value.mode === 'literal' ? (
          <input
            id={inputId}
            type="text"
            disabled={disabled}
            value={value.value}
            placeholder={literalPlaceholder}
            onChange={(event) => onChange({ mode: 'literal', value: event.target.value })}
            className="w-full rounded-md border border-violet-500/40 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-violet-400 focus:outline-none focus:ring-1 focus:ring-violet-400 disabled:opacity-50"
          />
        ) : (
          <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-200">
            <Ban className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
            <span>
              Parameter intentionally <strong>omitted</strong> from the request (negative testing).
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
