import type { ReactNode } from 'react';
import { CopyButton } from './CopyButton.js';

export interface JsonViewerProps {
  value: unknown;
  title?: string;
  emptyMessage?: string;
  maxHeightClassName?: string;
  className?: string;
}

const JSON_TOKEN_REGEX =
  /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"\s*:)|("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*")|\b(true|false|null)\b|(-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g;

function highlightJsonLine(line: string, lineIndex: number): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let tokenIndex = 0;

  for (const match of line.matchAll(JSON_TOKEN_REGEX)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      nodes.push(
        <span key={`${lineIndex}-p-${tokenIndex++}`} className="text-slate-400">
          {line.slice(lastIndex, start)}
        </span>,
      );
    }

    const [full, keyToken, stringToken, keywordToken, numberToken] = match;
    if (keyToken !== undefined) {
      const colonIdx = keyToken.lastIndexOf(':');
      const keyPart = keyToken.slice(0, colonIdx);
      const colonPart = keyToken.slice(colonIdx);
      nodes.push(
        <span key={`${lineIndex}-k-${tokenIndex++}`} className="text-sky-300">
          {keyPart}
        </span>,
      );
      nodes.push(
        <span key={`${lineIndex}-c-${tokenIndex++}`} className="text-slate-400">
          {colonPart}
        </span>,
      );
    } else if (stringToken !== undefined) {
      nodes.push(
        <span key={`${lineIndex}-s-${tokenIndex++}`} className="text-emerald-300">
          {stringToken}
        </span>,
      );
    } else if (keywordToken !== undefined) {
      nodes.push(
        <span key={`${lineIndex}-b-${tokenIndex++}`} className="text-violet-300">
          {keywordToken}
        </span>,
      );
    } else if (numberToken !== undefined) {
      nodes.push(
        <span key={`${lineIndex}-n-${tokenIndex++}`} className="text-amber-300">
          {numberToken}
        </span>,
      );
    } else {
      nodes.push(full);
    }

    lastIndex = start + full.length;
  }

  if (lastIndex < line.length) {
    nodes.push(
      <span key={`${lineIndex}-t-${tokenIndex++}`} className="text-slate-400">
        {line.slice(lastIndex)}
      </span>,
    );
  }

  return nodes;
}

export function JsonViewer({
  value,
  title,
  emptyMessage = 'No JSON data available.',
  maxHeightClassName = 'max-h-[32rem]',
  className = '',
}: JsonViewerProps) {
  if (value === null || value === undefined) {
    return (
      <div
        className={`rounded-lg border border-slate-800 bg-slate-950/70 p-4 text-sm text-slate-400 ${className}`}
      >
        {emptyMessage}
      </div>
    );
  }

  let formatted = '';
  try {
    formatted = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  } catch {
    formatted = String(value);
  }

  const lines = formatted.split('\n');
  const lineEntries: Array<{ key: string; line: string; lineNumber: number }> = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    lineEntries.push({ key: `ln-${i + 1}-${offset}`, line, lineNumber: i + 1 });
    offset += line.length + 1;
  }

  return (
    <div
      className={`overflow-hidden rounded-lg border border-slate-800 bg-slate-950/90 ${className}`}
    >
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/70 px-3 py-2">
        <span className="text-xs font-medium text-slate-300">{title ?? 'JSON'}</span>
        <CopyButton text={formatted} label="Copy JSON" />
      </div>
      <pre
        className={`overflow-auto p-3 font-mono text-xs leading-5 text-slate-200 ${maxHeightClassName}`}
      >
        <code>
          {lineEntries.map((entry) => (
            <span key={entry.key} className="block">
              {highlightJsonLine(entry.line, entry.lineNumber)}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}
