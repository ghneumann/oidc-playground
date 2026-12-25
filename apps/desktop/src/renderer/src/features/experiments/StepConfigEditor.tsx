import type {
  AuthorizeOpenMode,
  AuthorizeStepConfig,
  ClientDTO,
  PkceMode,
  StepConfig,
  StepType,
  TokenExchangeStepConfig,
  TokenRefreshStepConfig,
  UserinfoMethod,
  UserinfoStepConfig,
} from '@oidc-playground/shared';
import { ChevronDown, ShieldAlert } from 'lucide-react';
import { useId } from 'react';
import { KeyValueParamsEditor } from './KeyValueParamsEditor.js';
import { ValueSourceField } from './ValueSourceField.js';
import type { PriorStepOption } from './step-utils.js';

export interface StepConfigEditorProps {
  type: StepType;
  config: StepConfig;
  client: ClientDTO;
  priorSteps: readonly PriorStepOption[];
  onChange: (nextConfig: StepConfig) => void;
  disabled?: boolean;
  compact?: boolean;
}

const INPUT_CLASS =
  'mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50';

const MONO_INPUT_CLASS = `${INPUT_CLASS} font-mono`;

export function StepConfigEditor({
  type,
  config,
  client,
  priorSteps,
  onChange,
  disabled = false,
  compact = false,
}: StepConfigEditorProps) {
  const baseId = useId();
  const threeColGrid = compact ? 'grid gap-3 grid-cols-1' : 'grid gap-3 sm:grid-cols-3';
  const twoColGrid = compact ? 'grid gap-3 grid-cols-1' : 'grid gap-3 md:grid-cols-2';
  const fullSpan3 = compact ? '' : 'sm:col-span-3';
  const twoSpan3 = compact ? '' : 'sm:col-span-2';

  if (type === 'authorize') {
    const cfg = config as AuthorizeStepConfig;
    const update = (patch: Partial<AuthorizeStepConfig>) => {
      onChange({ ...cfg, ...patch });
    };

    const hasNegativeOverrides = Boolean(
      cfg.codeVerifierOverride || cfg.stateOverride || cfg.nonceOverride,
    );

    return (
      <div className="space-y-3">
        <div className={threeColGrid}>
          <div className={fullSpan3}>
            <label
              htmlFor={`${baseId}-scopes`}
              className="block text-xs font-medium text-slate-300"
            >
              Scopes
            </label>
            <input
              id={`${baseId}-scopes`}
              type="text"
              disabled={disabled}
              value={cfg.scopes ?? ''}
              placeholder={client.defaultScopes || 'openid profile email'}
              onChange={(e) => update({ scopes: e.target.value })}
              className={MONO_INPUT_CLASS}
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Defaults to client scopes (
              <code className="text-slate-400">{client.defaultScopes}</code>). Clear completely to
              omit the <code className="text-slate-400">scope</code> parameter.
            </p>
          </div>

          <div>
            <label htmlFor={`${baseId}-pkce`} className="block text-xs font-medium text-slate-300">
              PKCE Mode
            </label>
            <select
              id={`${baseId}-pkce`}
              disabled={disabled}
              value={cfg.pkceMode}
              onChange={(e) => update({ pkceMode: e.target.value as PkceMode })}
              className={INPUT_CLASS}
            >
              <option value="S256">S256 (SHA-256)</option>
              <option value="plain">plain (unhashed)</option>
              <option value="off">off (no PKCE)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor={`${baseId}-open-mode`}
              className="block text-xs font-medium text-slate-300"
            >
              Browser Open Mode
            </label>
            <select
              id={`${baseId}-open-mode`}
              disabled={disabled}
              value={cfg.openMode}
              onChange={(e) => update({ openMode: e.target.value as AuthorizeOpenMode })}
              className={INPUT_CLASS}
            >
              <option value="system_browser">System Browser</option>
              <option value="copy_url">Copy URL (Incognito)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor={`${baseId}-prompt`}
              className="block text-xs font-medium text-slate-300"
            >
              prompt <span className="text-slate-500">(optional)</span>
            </label>
            <input
              id={`${baseId}-prompt`}
              type="text"
              disabled={disabled}
              value={cfg.prompt ?? ''}
              placeholder="login | consent | none"
              onChange={(e) => update({ prompt: e.target.value || undefined })}
              className={MONO_INPUT_CLASS}
            />
          </div>

          <div>
            <label htmlFor={`${baseId}-acr`} className="block text-xs font-medium text-slate-300">
              acr_values <span className="text-slate-500">(optional)</span>
            </label>
            <input
              id={`${baseId}-acr`}
              type="text"
              disabled={disabled}
              value={cfg.acrValues ?? ''}
              placeholder="urn:mace:incommon:iap:silver"
              onChange={(e) => update({ acrValues: e.target.value || undefined })}
              className={MONO_INPUT_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor={`${baseId}-login-hint`}
              className="block text-xs font-medium text-slate-300"
            >
              login_hint <span className="text-slate-500">(optional)</span>
            </label>
            <input
              id={`${baseId}-login-hint`}
              type="text"
              disabled={disabled}
              value={cfg.loginHint ?? ''}
              placeholder="alice@example.com"
              onChange={(e) => update({ loginHint: e.target.value || undefined })}
              className={MONO_INPUT_CLASS}
            />
          </div>

          <div>
            <label
              htmlFor={`${baseId}-audience`}
              className="block text-xs font-medium text-slate-300"
            >
              audience <span className="text-slate-500">(optional)</span>
            </label>
            <input
              id={`${baseId}-audience`}
              type="text"
              disabled={disabled}
              value={cfg.audience ?? ''}
              placeholder="https://api.example.com"
              onChange={(e) => update({ audience: e.target.value || undefined })}
              className={MONO_INPUT_CLASS}
            />
          </div>
        </div>

        <KeyValueParamsEditor
          label="Extra Authorization Query Params"
          value={cfg.extraAuthParams}
          onChange={(extraAuthParams) => update({ extraAuthParams })}
          keyPlaceholder="resource"
          valuePlaceholder="https://api.example.com"
          disabled={disabled}
        />

        <details
          open={hasNegativeOverrides || undefined}
          className="group rounded-lg border border-amber-500/25 bg-amber-500/5"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-amber-200 select-none">
            <span className="inline-flex items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span>Negative Testing Overrides</span>
              {hasNegativeOverrides ? (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-200">
                  Active
                </span>
              ) : null}
            </span>
            <ChevronDown
              className="h-3.5 w-3.5 text-amber-400 transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>

          <div className={`border-t border-amber-500/20 p-3 ${threeColGrid}`}>
            <div>
              <label
                htmlFor={`${baseId}-verifier-override`}
                className="block text-xs font-medium text-slate-300"
              >
                code_verifier override
              </label>
              <input
                id={`${baseId}-verifier-override`}
                type="text"
                disabled={disabled}
                value={cfg.codeVerifierOverride ?? ''}
                placeholder="Auto-generated if empty"
                onChange={(e) => update({ codeVerifierOverride: e.target.value || undefined })}
                className={MONO_INPUT_CLASS}
              />
            </div>

            <div>
              <label
                htmlFor={`${baseId}-state-override`}
                className="block text-xs font-medium text-slate-300"
              >
                state override
              </label>
              <input
                id={`${baseId}-state-override`}
                type="text"
                disabled={disabled}
                value={cfg.stateOverride ?? ''}
                placeholder="Auto-generated if empty"
                onChange={(e) => update({ stateOverride: e.target.value || undefined })}
                className={MONO_INPUT_CLASS}
              />
            </div>

            <div>
              <label
                htmlFor={`${baseId}-nonce-override`}
                className="block text-xs font-medium text-slate-300"
              >
                nonce override
              </label>
              <input
                id={`${baseId}-nonce-override`}
                type="text"
                disabled={disabled}
                value={cfg.nonceOverride ?? ''}
                placeholder="Auto-generated if empty"
                onChange={(e) => update({ nonceOverride: e.target.value || undefined })}
                className={MONO_INPUT_CLASS}
              />
            </div>
          </div>
        </details>
      </div>
    );
  }

  if (type === 'token_exchange') {
    const cfg = config as TokenExchangeStepConfig;
    const update = (patch: Partial<TokenExchangeStepConfig>) => {
      onChange({ ...cfg, ...patch });
    };

    return (
      <div className="space-y-3">
        <div className={twoColGrid}>
          <ValueSourceField
            label="Authorization Code (code)"
            description="Authorization code sent to the token endpoint."
            value={cfg.code}
            onChange={(code) => update({ code })}
            priorSteps={priorSteps}
            literalPlaceholder="invalid-code-123"
            disabled={disabled}
          />

          <ValueSourceField
            label="PKCE Code Verifier (code_verifier)"
            description="Verifier matching the authorize step's code_challenge."
            value={cfg.codeVerifier}
            onChange={(codeVerifier) => update({ codeVerifier })}
            priorSteps={priorSteps}
            literalPlaceholder="wrong-verifier"
            disabled={disabled}
          />
        </div>

        <div>
          <label
            htmlFor={`${baseId}-redirect-override`}
            className="block text-xs font-medium text-slate-300"
          >
            redirect_uri override{' '}
            <span className="text-slate-500">(optional, for mismatch tests)</span>
          </label>
          <input
            id={`${baseId}-redirect-override`}
            type="url"
            disabled={disabled}
            value={cfg.redirectUriOverride ?? ''}
            placeholder={client.redirectUri}
            onChange={(e) => update({ redirectUriOverride: e.target.value || undefined })}
            className={MONO_INPUT_CLASS}
          />
        </div>

        <KeyValueParamsEditor
          label="Extra Token Request Params"
          value={cfg.extraTokenParams}
          onChange={(extraTokenParams) => update({ extraTokenParams })}
          keyPlaceholder="resource"
          valuePlaceholder="https://api.example.com"
          disabled={disabled}
        />
      </div>
    );
  }

  if (type === 'userinfo') {
    const cfg = config as UserinfoStepConfig;
    const update = (patch: Partial<UserinfoStepConfig>) => {
      onChange({ ...cfg, ...patch });
    };

    return (
      <div className="space-y-3">
        <div className={threeColGrid}>
          <div>
            <label
              htmlFor={`${baseId}-method`}
              className="block text-xs font-medium text-slate-300"
            >
              HTTP Method
            </label>
            <select
              id={`${baseId}-method`}
              disabled={disabled}
              value={cfg.method}
              onChange={(e) => update({ method: e.target.value as UserinfoMethod })}
              className={INPUT_CLASS}
            >
              <option value="GET">GET</option>
              <option value="POST">POST</option>
            </select>
          </div>

          <div className={twoSpan3}>
            <ValueSourceField
              label="Access Token (Bearer)"
              description="Token sent in Authorization: Bearer header."
              value={cfg.accessToken}
              onChange={(accessToken) => update({ accessToken })}
              priorSteps={priorSteps}
              literalPlaceholder="expired.or.tampered.token"
              disabled={disabled}
            />
          </div>
        </div>
      </div>
    );
  }

  const cfg = config as TokenRefreshStepConfig;
  const update = (patch: Partial<TokenRefreshStepConfig>) => {
    onChange({ ...cfg, ...patch });
  };

  return (
    <div className="space-y-3">
      <ValueSourceField
        label="Refresh Token (refresh_token)"
        description="Refresh token exchanged with grant_type=refresh_token."
        value={cfg.refreshToken}
        onChange={(refreshToken) => update({ refreshToken })}
        priorSteps={priorSteps}
        literalPlaceholder="reused-or-invalid-refresh-token"
        disabled={disabled}
      />

      <div>
        <label
          htmlFor={`${baseId}-refresh-scope`}
          className="block text-xs font-medium text-slate-300"
        >
          Scope override{' '}
          <span className="text-slate-500">(optional, narrow down requested scopes)</span>
        </label>
        <input
          id={`${baseId}-refresh-scope`}
          type="text"
          disabled={disabled}
          value={cfg.scope ?? ''}
          placeholder="openid profile"
          onChange={(e) => update({ scope: e.target.value || undefined })}
          className={MONO_INPUT_CLASS}
        />
      </div>

      <KeyValueParamsEditor
        label="Extra Refresh Request Params"
        value={cfg.extraTokenParams}
        onChange={(extraTokenParams) => update({ extraTokenParams })}
        keyPlaceholder="audience"
        valuePlaceholder="https://api.example.com"
        disabled={disabled}
      />
    </div>
  );
}
