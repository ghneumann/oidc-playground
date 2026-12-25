import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

export interface CopyButtonProps {
  text: string;
  label?: string;
  copiedLabel?: string;
  ariaLabel?: string;
  className?: string;
  size?: 'xs' | 'sm';
  onCopy?: (text: string) => Promise<void> | void;
}

export function CopyButton({
  text,
  label = 'Copy',
  copiedLabel = 'Copied',
  ariaLabel,
  className = '',
  size = 'xs',
  onCopy,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  const handleCopy = async () => {
    try {
      if (onCopy) {
        await onCopy(text);
      } else {
        await api.copyToClipboard(text);
      }
      setCopied(true);
    } catch {
      // Clipboard errors are non-fatal; button remains ready for retry.
    }
  };

  const sizeClasses = size === 'xs' ? 'px-2 py-1 text-xs gap-1' : 'px-2.5 py-1.5 text-xs gap-1.5';

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={ariaLabel ?? (copied ? copiedLabel : label)}
      className={`inline-flex items-center rounded border border-slate-700 bg-slate-800/80 font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${sizeClasses} ${className}`}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
      ) : (
        <Copy className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
      )}
      <span>{copied ? copiedLabel : label}</span>
    </button>
  );
}
