import { STEP_TYPES, type StepType } from '@oidc-playground/shared';
import { ChevronDown, KeyRound, Plus, RefreshCw, ShieldCheck, UserCheck } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { STEP_TYPE_META } from './step-utils.js';

export interface AddStepDropdownProps {
  disabled?: boolean;
  align?: 'left' | 'right' | 'center';
  openDirection?: 'down' | 'up';
  fullWidth?: boolean;
  label?: string;
  menuHeading?: string;
  defaultOpen?: boolean;
  onAddStep: (type: StepType) => void;
}

export const STEP_ICON_STYLES: Record<StepType, { tile: string; Icon: typeof ShieldCheck }> = {
  authorize: {
    tile: 'border-sky-500/25 bg-sky-500/10 text-sky-400',
    Icon: ShieldCheck,
  },
  token_exchange: {
    tile: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400',
    Icon: KeyRound,
  },
  userinfo: {
    tile: 'border-violet-500/25 bg-violet-500/10 text-violet-400',
    Icon: UserCheck,
  },
  token_refresh: {
    tile: 'border-amber-500/25 bg-amber-500/10 text-amber-400',
    Icon: RefreshCw,
  },
};

const ALIGN_CLASSES: Record<'left' | 'right' | 'center', string> = {
  left: 'left-0',
  right: 'right-0',
  center: 'left-1/2 -translate-x-1/2',
};

export function AddStepDropdown({
  disabled = false,
  align = 'right',
  openDirection = 'down',
  fullWidth = false,
  label = 'Add Step',
  menuHeading = 'Add OIDC Step',
  defaultOpen = false,
  onAddStep,
}: AddStepDropdownProps) {
  const [open, setOpen] = useState(defaultOpen);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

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

  const handleSelect = (type: StepType) => {
    setOpen(false);
    onAddStep(type);
  };

  const popoverPositionClass = openDirection === 'up' ? 'bottom-full mb-1.5' : 'top-full mt-1.5';

  return (
    <div
      ref={containerRef}
      className={fullWidth ? 'relative block w-full' : 'relative inline-block'}
    >
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            setOpen(true);
            queueMicrotask(() => {
              itemRefs.current[0]?.focus();
            });
          }
        }}
        className={`inline-flex items-center justify-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200 transition hover:border-sky-400/60 hover:bg-sky-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50 ${
          fullWidth ? 'w-full' : ''
        }`}
      >
        <Plus className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
        <span>{label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-sky-300/80 transition-transform ${
            open
              ? openDirection === 'up'
                ? ''
                : 'rotate-180'
              : openDirection === 'up'
                ? 'rotate-180'
                : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label="Add step options"
          onKeyDown={handleMenuKeyDown}
          className={`absolute z-30 w-80 rounded-xl border border-slate-700/90 bg-slate-900/95 p-1.5 text-left shadow-2xl backdrop-blur-sm ${popoverPositionClass} ${ALIGN_CLASSES[align]}`}
        >
          <div className="px-2.5 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            {menuHeading}
          </div>
          <div className="space-y-0.5">
            {STEP_TYPES.map((type, idx) => {
              const meta = STEP_TYPE_META[type];
              const { tile, Icon } = STEP_ICON_STYLES[type];
              return (
                <button
                  key={type}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  role="menuitem"
                  disabled={disabled}
                  onClick={() => handleSelect(type)}
                  className="group flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-slate-800/90 focus:bg-slate-800/90 focus:outline-none disabled:opacity-50"
                >
                  <span
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ${tile}`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-slate-100 group-hover:text-white">
                      {meta.label}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-slate-400">
                      {meta.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
