import type { RunStep } from '@oidc-playground/shared';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Link2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useState } from 'react';
import { CopyButton } from '../../components/CopyButton.js';
import { EmptyState } from '../../components/EmptyState.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';

export interface AuthorizeCallbackViewProps {
  step: RunStep;
  liveAuthorizeUrl?: string | null;
}

export function AuthorizeCallbackView({ step, liveAuthorizeUrl }: AuthorizeCallbackViewProps) {
  const [openError, setOpenError] = useState<string | null>(null);
  const outputs = step.outputs;

  const handleOpenExternal = async (url: string) => {
    setOpenError(null);
    try {
      await api.openExternal(url);
    } catch (err) {
      setOpenError(getErrorMessage(err));
    }
  };
  const authorizeUrl =
    (typeof outputs?.authorizeUrl === 'string' && outputs.authorizeUrl.length > 0
      ? outputs.authorizeUrl
      : null) ??
    (typeof liveAuthorizeUrl === 'string' && liveAuthorizeUrl.length > 0 ? liveAuthorizeUrl : null);

  const callbackEntries = (() => {
    const record: Record<string, string> = {};
    if (outputs?.callbackParams) {
      for (const [key, value] of Object.entries(outputs.callbackParams)) {
        record[key] = value;
      }
    }
    if (outputs?.code && !('code' in record)) {
      record.code = outputs.code;
    }
    if (outputs?.oauthError && !('error' in record)) {
      record.error = outputs.oauthError;
    }
    if (outputs?.oauthErrorDescription && !('error_description' in record)) {
      record.error_description = outputs.oauthErrorDescription;
    }
    return Object.entries(record);
  })();

  const pkceMode = step.type === 'authorize' ? step.configSnapshot.pkceMode : undefined;

  const generatedParams: Array<{ label: string; value: string | undefined }> = [
    { label: 'PKCE Mode', value: pkceMode },
    { label: 'state', value: outputs?.state },
    { label: 'nonce', value: outputs?.nonce },
    { label: 'code_verifier', value: outputs?.codeVerifier },
    { label: 'code_challenge', value: outputs?.codeChallenge },
  ].filter((entry) => entry.value !== undefined && entry.value.length > 0);

  const hasAnyData =
    authorizeUrl !== null ||
    callbackEntries.length > 0 ||
    generatedParams.length > 0 ||
    outputs?.stateMatched !== undefined ||
    outputs?.oauthError !== undefined;

  if (!hasAnyData) {
    return (
      <EmptyState
        icon={<Link2 className="h-5 w-5 text-slate-400" aria-hidden="true" />}
        title="No callback parameters yet"
        description="Execute this Authorize step to generate PKCE/state/nonce parameters and capture the loopback redirect callback."
        className="px-4 py-10"
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Callback Verification Summary */}
      {outputs?.stateMatched !== undefined || outputs?.code || outputs?.oauthError ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/50 px-3.5 py-2.5">
          {outputs?.stateMatched === true ? (
            <StatusBadge
              tone="success"
              label="State matched"
              icon={<ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />}
            />
          ) : outputs?.stateMatched === false ? (
            <StatusBadge
              tone="danger"
              label="State mismatch"
              icon={<ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />}
            />
          ) : null}

          {outputs?.code ? (
            <StatusBadge
              tone="info"
              label="Authorization code received"
              icon={<CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />}
            />
          ) : null}

          {outputs?.oauthError ? (
            <StatusBadge tone="danger" label={`OAuth error: ${outputs.oauthError}`} />
          ) : null}
        </div>
      ) : null}

      {outputs?.oauthError ? (
        <NoticeBanner tone="danger" title={`Callback error: ${outputs.oauthError}`}>
          {outputs.oauthErrorDescription ??
            'The Authorization Server returned an error on the callback redirect.'}
        </NoticeBanner>
      ) : null}

      {/* Authorize URL */}
      {authorizeUrl ? (
        <section aria-label="Authorize URL" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Authorize URL
            </h3>
            <div className="flex items-center gap-2">
              <CopyButton text={authorizeUrl} label="Copy URL" />
              <button
                type="button"
                onClick={() => void handleOpenExternal(authorizeUrl)}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                <ExternalLink className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                <span>Open in Browser</span>
              </button>
            </div>
          </div>
          {openError ? (
            <NoticeBanner tone="danger" title="Could not open browser">
              {openError}
            </NoticeBanner>
          ) : null}
          <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed break-all text-sky-200">
            {authorizeUrl}
          </div>
        </section>
      ) : null}

      {/* Received Callback Query Params */}
      <section aria-label="Callback query parameters" className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Callback Query Parameters
          </h3>
          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
            {callbackEntries.length} {callbackEntries.length === 1 ? 'param' : 'params'}
          </span>
        </div>

        {callbackEntries.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-800 bg-slate-950/50 px-3.5 py-3 text-xs text-slate-400">
            No callback parameters received yet.
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/80">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-900/70 text-[11px] font-medium text-slate-400">
                  <th scope="col" className="w-40 px-3 py-2">
                    Parameter
                  </th>
                  <th scope="col" className="px-3 py-2">
                    Value
                  </th>
                  <th scope="col" className="w-20 px-3 py-2 text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {callbackEntries.map(([key, value]) => {
                  const isErrorKey = key === 'error' || key === 'error_description';
                  const isCodeKey = key === 'code';
                  return (
                    <tr key={key} className="align-top">
                      <td className="px-3 py-2 font-mono text-[11px] font-semibold text-sky-300">
                        {key}
                      </td>
                      <td
                        className={`px-3 py-2 font-mono text-[11px] break-all ${
                          isErrorKey
                            ? 'text-rose-300'
                            : isCodeKey
                              ? 'text-emerald-300'
                              : 'text-slate-200'
                        }`}
                      >
                        {value}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <CopyButton text={value} label="Copy" ariaLabel={`Copy ${key}`} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Generated PKCE / State / Nonce */}
      {generatedParams.length > 0 ? (
        <section aria-label="Generated PKCE and OIDC parameters" className="space-y-2">
          <div className="flex items-center gap-1.5">
            <KeyRound className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Generated PKCE &amp; OIDC Parameters
            </h3>
          </div>
          <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/80">
            <dl className="divide-y divide-slate-800/70">
              {generatedParams.map((item) => (
                <div
                  key={item.label}
                  className="flex flex-wrap items-start justify-between gap-2 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <dt className="font-mono text-[11px] font-semibold text-slate-400">
                      {item.label}
                    </dt>
                    <dd className="mt-0.5 font-mono text-[11px] break-all text-slate-200">
                      {item.value}
                    </dd>
                  </div>
                  {item.value && item.label !== 'PKCE Mode' ? (
                    <CopyButton text={item.value} label="Copy" ariaLabel={`Copy ${item.label}`} />
                  ) : null}
                </div>
              ))}
            </dl>
          </div>
        </section>
      ) : null}
    </div>
  );
}
