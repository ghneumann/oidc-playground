import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createBrowserUuid } from './step-utils.js';

export interface KeyValueParamsEditorProps {
  label: string;
  value: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  disabled?: boolean;
}

interface ParamRow {
  rowId: string;
  key: string;
  value: string;
}

function recordToRows(record: Record<string, string>): ParamRow[] {
  return Object.entries(record).map(([key, value]) => ({
    rowId: createBrowserUuid(),
    key,
    value,
  }));
}

function rowsToRecord(rows: readonly ParamRow[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const row of rows) {
    const trimmedKey = row.key.trim();
    if (trimmedKey.length > 0) {
      result[trimmedKey] = row.value;
    }
  }
  return result;
}

export function KeyValueParamsEditor({
  label,
  value,
  onChange,
  keyPlaceholder = 'param_name',
  valuePlaceholder = 'param_value',
  disabled = false,
}: KeyValueParamsEditorProps) {
  const [rows, setRows] = useState<ParamRow[]>(() => recordToRows(value));
  const lastEmittedRef = useRef<string>(JSON.stringify(value));

  useEffect(() => {
    const serialized = JSON.stringify(value);
    if (serialized !== lastEmittedRef.current) {
      lastEmittedRef.current = serialized;
      setRows(recordToRows(value));
    }
  }, [value]);

  const commitRows = (nextRows: ParamRow[]) => {
    setRows(nextRows);
    const nextRecord = rowsToRecord(nextRows);
    lastEmittedRef.current = JSON.stringify(nextRecord);
    onChange(nextRecord);
  };

  const handleAddRow = () => {
    setRows((prev) => [...prev, { rowId: createBrowserUuid(), key: '', value: '' }]);
  };

  const handleUpdateRow = (rowId: string, field: 'key' | 'value', nextVal: string) => {
    const nextRows = rows.map((row) =>
      row.rowId === rowId
        ? {
            ...row,
            [field]: nextVal,
          }
        : row,
    );
    commitRows(nextRows);
  };

  const handleRemoveRow = (rowId: string) => {
    const nextRows = rows.filter((row) => row.rowId !== rowId);
    commitRows(nextRows);
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-300">{label}</span>
        <button
          type="button"
          disabled={disabled}
          onClick={handleAddRow}
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          <span>Add param</span>
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="mt-2 text-[11px] text-slate-500">No extra parameters configured.</p>
      ) : (
        <div className="mt-2.5 space-y-2">
          {rows.map((row, idx) => (
            <div key={row.rowId} className="flex items-center gap-2">
              <input
                type="text"
                disabled={disabled}
                aria-label={`${label} key ${idx + 1}`}
                placeholder={keyPlaceholder}
                value={row.key}
                onChange={(e) => handleUpdateRow(row.rowId, 'key', e.target.value)}
                className="w-2/5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
              />
              <input
                type="text"
                disabled={disabled}
                aria-label={`${label} value ${idx + 1}`}
                placeholder={valuePlaceholder}
                value={row.value}
                onChange={(e) => handleUpdateRow(row.rowId, 'value', e.target.value)}
                className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
              />
              <button
                type="button"
                disabled={disabled}
                aria-label={`Remove parameter ${row.key || idx + 1}`}
                onClick={() => handleRemoveRow(row.rowId)}
                className="rounded-md border border-slate-800 bg-slate-900 p-1.5 text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
