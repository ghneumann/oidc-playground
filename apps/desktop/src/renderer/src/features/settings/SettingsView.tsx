import {
  type KeychainStatus,
  type WorkspaceExport,
  type WorkspaceImportResult,
  workspaceExportSchema,
} from '@oidc-playground/shared';
import { Download, KeyRound, RefreshCw, Settings, ShieldAlert, Upload } from 'lucide-react';
import { type ChangeEvent, useId, useState } from 'react';
import { ConfirmModal } from '../../components/ConfirmModal.js';
import { JsonViewer } from '../../components/JsonViewer.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { PageHeader } from '../../components/PageHeader.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';

export interface SettingsViewProps {
  keychainStatus: KeychainStatus | null;
  onRefreshKeychainStatus: () => Promise<void>;
  onWorkspaceImported: () => Promise<void>;
}

export function SettingsView({
  keychainStatus,
  onRefreshKeychainStatus,
  onWorkspaceImported,
}: SettingsViewProps) {
  const [refreshingKeychain, setRefreshingKeychain] = useState(false);

  const [includeRuns, setIncludeRuns] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportedData, setExportedData] = useState<WorkspaceExport | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [importJsonText, setImportJsonText] = useState('');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<WorkspaceImportResult | null>(null);
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [pendingImportData, setPendingImportData] = useState<WorkspaceExport | null>(null);

  const includeRunsId = useId();
  const importFileId = useId();
  const importTextId = useId();

  const handleRefreshKeychain = async () => {
    setRefreshingKeychain(true);
    try {
      await onRefreshKeychainStatus();
    } finally {
      setRefreshingKeychain(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      const data = await api.exportWorkspace(includeRuns);
      setExportedData(data);
    } catch (err) {
      setExportError(getErrorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadExport = () => {
    if (!exportedData) {
      return;
    }
    const blob = new Blob([JSON.stringify(exportedData, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `oidc-playground-workspace-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    setImportError(null);
    setImportResult(null);
    try {
      const text = await file.text();
      setImportJsonText(text);
    } catch (err) {
      setImportError(getErrorMessage(err));
    }
  };

  const executeImport = async (parsedData: WorkspaceExport, mode: 'merge' | 'replace') => {
    setImporting(true);
    setImportError(null);
    setImportResult(null);
    try {
      const result = await api.importWorkspace(parsedData, { mode });
      setImportResult(result);
      setConfirmReplaceOpen(false);
      setPendingImportData(null);
      await onWorkspaceImported();
    } catch (err) {
      setImportError(getErrorMessage(err));
      setConfirmReplaceOpen(false);
    } finally {
      setImporting(false);
    }
  };

  const handleValidateAndImport = async () => {
    setImportError(null);
    setImportResult(null);

    const trimmed = importJsonText.trim();
    if (!trimmed) {
      setImportError('Paste workspace JSON or choose a .json export file first.');
      return;
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(trimmed);
    } catch (err) {
      setImportError(`Invalid JSON syntax: ${getErrorMessage(err)}`);
      return;
    }

    const parsed = workspaceExportSchema.safeParse(rawJson);
    if (!parsed.success) {
      const summary = parsed.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
        .join('; ');
      setImportError(`Workspace schema validation failed: ${summary}`);
      return;
    }

    if (importMode === 'replace') {
      setPendingImportData(parsed.data);
      setConfirmReplaceOpen(true);
      return;
    }

    await executeImport(parsed.data, 'merge');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <PageHeader
        icon={<Settings className="h-4 w-4 text-sky-400" aria-hidden="true" />}
        title="Settings & Export / Import"
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-4xl space-y-6">
          {/* OS Keyring Status */}
          <section
            aria-labelledby="keyring-status-heading"
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-sky-400" aria-hidden="true" />
                <h2 id="keyring-status-heading" className="text-sm font-semibold text-slate-100">
                  OS Keyring &amp; Secret Storage
                </h2>
                {keychainStatus ? (
                  <StatusBadge
                    tone={keychainStatus.available ? 'success' : 'warning'}
                    label={keychainStatus.available ? 'Keyring Available' : 'Keyring Unavailable'}
                  />
                ) : (
                  <StatusBadge tone="neutral" label="Unknown" />
                )}
              </div>

              <button
                type="button"
                disabled={refreshingKeychain}
                onClick={() => void handleRefreshKeychain()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshingKeychain ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Refresh Status</span>
              </button>
            </div>

            <dl className="mt-4 grid gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-slate-400">Encryption Availability</dt>
                <dd className="mt-0.5 font-mono text-slate-200">
                  {keychainStatus === null
                    ? 'Checking…'
                    : keychainStatus.available
                      ? 'Active (Electron safeStorage)'
                      : 'Unavailable (plaintext opt-in required)'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Detected Backend</dt>
                <dd className="mt-0.5 font-mono text-slate-200">
                  {keychainStatus?.backend ?? 'default'}
                </dd>
              </div>
            </dl>

            {keychainStatus?.warningMessage ? (
              <NoticeBanner tone="warning" title="Keyring Warning" className="mt-3">
                {keychainStatus.warningMessage}
              </NoticeBanner>
            ) : null}
          </section>

          {/* Export Workspace */}
          <section
            aria-labelledby="export-workspace-heading"
            className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 id="export-workspace-heading" className="text-sm font-semibold text-slate-100">
                  Export Workspace
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Generates a portable JSON bundle. Client secrets are always omitted and replaced
                  with <code className="text-slate-300">__REDACTED__</code>.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleExport()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{exporting ? 'Exporting…' : 'Export JSON'}</span>
                </button>

                {exportedData ? (
                  <button
                    type="button"
                    onClick={handleDownloadExport}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-sky-400"
                  >
                    <span>Download .json</span>
                  </button>
                ) : null}
              </div>
            </div>

            <label
              htmlFor={includeRunsId}
              className="flex cursor-pointer items-center gap-2 text-xs text-slate-300"
            >
              <input
                id={includeRunsId}
                type="checkbox"
                checked={includeRuns}
                onChange={(e) => setIncludeRuns(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 accent-sky-500"
              />
              <span>Include recorded runs and HTTP traces</span>
            </label>

            {exportError ? (
              <NoticeBanner tone="danger" title="Export failed">
                {exportError}
              </NoticeBanner>
            ) : null}

            {exportedData ? (
              <JsonViewer
                value={exportedData}
                title={`Workspace Export (${exportedData.servers.length} servers, ${exportedData.clients.length} clients, ${exportedData.experiments.length} experiments)`}
                maxHeightClassName="max-h-80"
              />
            ) : null}
          </section>

          {/* Import Workspace */}
          <section
            aria-labelledby="import-workspace-heading"
            className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
          >
            <div>
              <h2 id="import-workspace-heading" className="text-sm font-semibold text-slate-100">
                Import Workspace
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Restore servers, clients, and experiments from a previously exported workspace JSON
                file.
              </p>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-slate-300">Import mode</legend>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <label
                  className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs transition ${
                    importMode === 'merge'
                      ? 'border-sky-500/60 bg-sky-500/10 text-slate-100'
                      : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="importMode"
                    value="merge"
                    checked={importMode === 'merge'}
                    onChange={() => setImportMode('merge')}
                    className="mt-0.5 accent-sky-500"
                  />
                  <div>
                    <div className="font-semibold">Merge with existing</div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Adds or updates matching IDs while keeping other local items intact.
                    </p>
                  </div>
                </label>

                <label
                  className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs transition ${
                    importMode === 'replace'
                      ? 'border-amber-500/60 bg-amber-500/10 text-slate-100'
                      : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="importMode"
                    value="replace"
                    checked={importMode === 'replace'}
                    onChange={() => setImportMode('replace')}
                    className="mt-0.5 accent-amber-500"
                  />
                  <div>
                    <div className="flex items-center gap-1 font-semibold">
                      <ShieldAlert className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                      <span>Replace workspace</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Clears all existing local servers, clients, experiments, runs, and secrets
                      first.
                    </p>
                  </div>
                </label>
              </div>
            </fieldset>

            <div>
              <label htmlFor={importFileId} className="block text-xs font-medium text-slate-300">
                Load from JSON file
              </label>
              <input
                id={importFileId}
                type="file"
                accept="application/json,.json"
                onChange={(e) => void handleImportFileChange(e)}
                className="mt-1.5 block w-full text-xs text-slate-300 file:mr-3 file:rounded-md file:border file:border-slate-700 file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-200 hover:file:bg-slate-700"
              />
            </div>

            <div>
              <label htmlFor={importTextId} className="block text-xs font-medium text-slate-300">
                Workspace JSON payload
              </label>
              <textarea
                id={importTextId}
                rows={7}
                value={importJsonText}
                placeholder='{"schemaVersion": 1, "exportedAt": "...", "servers": [], "clients": [], "experiments": []}'
                onChange={(e) => {
                  setImportJsonText(e.target.value);
                  setImportError(null);
                }}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
              />
            </div>

            {importError ? (
              <NoticeBanner tone="danger" title="Import failed">
                {importError}
              </NoticeBanner>
            ) : null}

            {importResult ? (
              <NoticeBanner tone="success" title="Workspace imported">
                Imported {importResult.serversImported} servers, {importResult.clientsImported}{' '}
                clients, {importResult.experimentsImported} experiments, and{' '}
                {importResult.runsImported} runs.
                {importResult.redactedClientIds.length > 0
                  ? ` ${importResult.redactedClientIds.length} client(s) had redacted secrets and must have their client_secret re-entered before confidential token requests.`
                  : ''}
              </NoticeBanner>
            ) : null}

            <div className="flex justify-end">
              <button
                type="button"
                disabled={importing}
                onClick={() => void handleValidateAndImport()}
                className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{importing ? 'Importing…' : 'Import Workspace'}</span>
              </button>
            </div>
          </section>

          <ConfirmModal
            open={confirmReplaceOpen}
            title="Replace entire workspace?"
            description="Replace mode will permanently delete all existing local servers, clients, experiments, runs, and stored secrets before importing this file."
            confirmLabel="Replace Workspace"
            busy={importing}
            onConfirm={() => {
              if (pendingImportData) {
                return executeImport(pendingImportData, 'replace');
              }
            }}
            onCancel={() => {
              setConfirmReplaceOpen(false);
              setPendingImportData(null);
            }}
          />
        </div>
      </div>
    </div>
  );
}
