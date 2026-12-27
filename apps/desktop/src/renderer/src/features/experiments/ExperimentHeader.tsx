import type { ClientDTO, ExecutionMode, Server } from '@oidc-playground/shared';
import {
  ChevronDown,
  Copy,
  CopyPlus,
  FlaskConical,
  Pencil,
  Play,
  Save,
  SkipForward,
  Trash2,
} from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { ActionMenu } from '../../components/ActionMenu.js';
import { PageHeader } from '../../components/PageHeader.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { RUN_LAUNCH_OPTIONS, type RunLaunchKind, getPrimaryRunAction } from './step-utils.js';

export type ExperimentViewMode = 'summary' | 'edit';

export interface ExperimentHeaderProps {
  server: Server;
  client: ClientDTO;
  experimentName: string;
  defaultExecutionMode: ExecutionMode;
  mode: ExperimentViewMode;
  isCreateMode?: boolean;
  formId?: string;
  isDirty?: boolean;
  saving?: boolean;
  duplicating?: boolean;
  deleting?: boolean;
  launchingMode?: RunLaunchKind | null;
  disabled?: boolean;
  defaultMenuOpen?: boolean;
  onSelectServer?: () => void;
  onSelectClient?: () => void;
  onEnterEdit: () => void;
  onCancelEdit: () => void;
  onSaveAndRun: () => void;
  onLaunchRun: (kind: RunLaunchKind) => void;
  onDuplicateExperiment: () => void;
  onRequestDeleteExperiment: () => void;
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
  isCreateMode = false,
  formId,
  isDirty = false,
  saving = false,
  duplicating = false,
  deleting = false,
  launchingMode = null,
  disabled = false,
  defaultMenuOpen = false,
  onSelectServer,
  onSelectClient,
  onEnterEdit,
  onCancelEdit,
  onSaveAndRun,
  onLaunchRun,
  onDuplicateExperiment,
  onRequestDeleteExperiment,
}: ExperimentHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(defaultMenuOpen);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();

  const primaryKind = getPrimaryRunAction(defaultExecutionMode);
  const primaryMeta =
    RUN_LAUNCH_OPTIONS.find((option) => option.kind === primaryKind) ?? RUN_LAUNCH_OPTIONS[0];
  const isBusy = launchingMode !== null || saving || deleting || disabled;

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
      items[(currentIndex + 1) % items.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(currentIndex - 1 + items.length) % items.length]?.focus();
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

  const breadcrumbs = [
    { label: server.name, onClick: onSelectServer },
    { label: client.name, onClick: onSelectClient },
  ];

  if (mode === 'edit') {
    return (
      <PageHeader
        icon={<FlaskConical className="h-4 w-4 text-sky-400" aria-hidden="true" />}
        breadcrumbs={breadcrumbs}
        title={isCreateMode ? experimentName.trim() || 'New Experiment' : experimentName}
        badges={
          <>
            <StatusBadge tone="info" label={isCreateMode ? 'New' : 'Editing'} />
            {!isCreateMode && isDirty ? <StatusBadge tone="warning" label="Unsaved" /> : null}
          </>
        }
        actions={
          <>
            <button
              type="button"
              disabled={isBusy}
              onClick={onCancelEdit}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
            >
              <span>Cancel</span>
            </button>

            <button
              type="submit"
              form={formId}
              disabled={isBusy || (!isCreateMode && !isDirty)}
              className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {saving
                  ? isCreateMode
                    ? 'Creating…'
                    : 'Saving…'
                  : isCreateMode
                    ? 'Create Experiment'
                    : 'Save'}
              </span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={onSaveAndRun}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500 bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {renderLaunchIcon(primaryKind)}
              <span>
                {launchingMode !== null ? 'Running…' : isCreateMode ? 'Create & Run' : 'Save & Run'}
              </span>
            </button>
          </>
        }
      />
    );
  }

  return (
    <PageHeader
      icon={<FlaskConical className="h-4 w-4 text-sky-400" aria-hidden="true" />}
      breadcrumbs={breadcrumbs}
      title={experimentName}
      actions={
        <>
          <button
            type="button"
            disabled={isBusy}
            onClick={onEnterEdit}
            className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 transition hover:border-sky-400 hover:bg-sky-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Edit</span>
          </button>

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
                      <span className="mt-0.5 text-emerald-400">
                        {renderLaunchIcon(option.kind)}
                      </span>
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

          <ActionMenu
            label="Experiment actions"
            disabled={isBusy}
            items={[
              {
                id: 'duplicate-experiment',
                label: duplicating ? 'Duplicating…' : 'Duplicate Experiment',
                icon: <CopyPlus className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />,
                disabled: duplicating,
                onClick: onDuplicateExperiment,
              },
              {
                id: 'delete-experiment',
                label: 'Delete Experiment',
                icon: <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />,
                tone: 'danger',
                dividerBefore: true,
                disabled: deleting,
                onClick: onRequestDeleteExperiment,
              },
            ]}
          />
        </>
      }
    />
  );
}
