import type { Server } from '@oidc-playground/shared';
import { Check, Plus, Search, Server as ServerIcon, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { shouldDismissBackdropClick } from '../../components/ConfirmModal.js';
import { StatusBadge } from '../../components/StatusBadge.js';

export interface ServerSelectorDialogProps {
  open: boolean;
  servers: Server[];
  activeServerId: string | null;
  clientCountsByServerId?: Record<string, number>;
  onSelectServer: (serverId: string) => void;
  onStartCreateServer: () => void;
  onClose: () => void;
}

export function ServerSelectorDialog({
  open,
  servers,
  activeServerId,
  clientCountsByServerId = {},
  onSelectServer,
  onStartCreateServer,
  onClose,
}: ServerSelectorDialogProps) {
  const [query, setQuery] = useState('');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const backdropMouseDownRef = useRef(false);

  const titleId = useId();
  const searchId = useId();

  useEffect(() => {
    if (open) {
      setQuery('');
      backdropMouseDownRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open) {
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }
      searchInputRef.current?.focus();
    } else if (dialog.open && typeof dialog.close === 'function') {
      dialog.close();
    }
  }, [open]);

  const filteredServers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return servers;
    }
    return servers.filter(
      (server) =>
        server.name.toLowerCase().includes(q) || server.issuerUrl.toLowerCase().includes(q),
    );
  }, [servers, query]);

  if (!open) {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
      onMouseDown={(event) => {
        backdropMouseDownRef.current = event.target === dialogRef.current;
      }}
      onClick={(event) => {
        const startedOnBackdrop = backdropMouseDownRef.current;
        backdropMouseDownRef.current = false;
        if (
          shouldDismissBackdropClick(startedOnBackdrop, event.target === dialogRef.current, false)
        ) {
          onClose();
        }
      }}
      className="m-auto w-full max-w-lg rounded-xl border border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-2xl"
    >
      <div className="divide-y divide-slate-800">
        <div className="flex items-center justify-between gap-3 px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/15 text-sky-400">
              <ServerIcon className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id={titleId} className="text-sm font-semibold text-slate-100">
                Select Server
              </h2>
              <p className="text-xs text-slate-400">Switch active OIDC server or add a new one.</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onStartCreateServer}
              className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Server</span>
            </button>

            <button
              type="button"
              aria-label="Close server selector"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="px-5 py-3">
          <label htmlFor={searchId} className="visually-hidden">
            Filter servers by name or issuer URL
          </label>
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              id={searchId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter servers by name or issuer URL…"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="w-full rounded-md border border-slate-700 bg-slate-950 py-1.5 pr-7 pl-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
            {query.length > 0 ? (
              <button
                type="button"
                aria-label="Clear server filter"
                onClick={() => setQuery('')}
                className="absolute right-1.5 rounded p-0.5 text-slate-400 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        <div className="max-h-80 overflow-y-auto p-2.5">
          {filteredServers.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/40 px-4 py-8 text-center text-xs text-slate-400">
              {servers.length === 0
                ? 'No OIDC servers configured yet.'
                : 'No servers match your filter.'}
            </div>
          ) : (
            <ul className="space-y-1">
              {filteredServers.map((server) => {
                const isActive = server.id === activeServerId;
                const clientCount = clientCountsByServerId[server.id] ?? 0;

                return (
                  <li key={server.id}>
                    <button
                      type="button"
                      onClick={() => onSelectServer(server.id)}
                      className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                        isActive
                          ? 'border-sky-500/50 bg-sky-500/10 text-slate-100'
                          : 'border-transparent bg-slate-950/40 text-slate-300 hover:border-slate-700 hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <ServerIcon
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isActive ? 'text-sky-400' : 'text-slate-400'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="truncate text-sm font-medium text-slate-100">
                            {server.name}
                          </span>
                          {server.allowInsecureTls ? (
                            <StatusBadge tone="warning" label="Insecure TLS" />
                          ) : null}
                        </div>
                        <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-slate-400">
                          <span className="min-w-0 truncate">{server.issuerUrl}</span>
                          <span aria-hidden="true" className="text-slate-600">
                            ·
                          </span>
                          <span className="shrink-0">
                            {clientCount} {clientCount === 1 ? 'client' : 'clients'}
                          </span>
                        </div>
                      </div>

                      {isActive ? (
                        <Check
                          className="h-4 w-4 shrink-0 text-sky-400"
                          aria-label="Active server"
                        />
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </dialog>
  );
}
