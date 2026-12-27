import type { ClientDTO, JwtInspectionResult, JwtTokenKind, Server } from '@oidc-playground/shared';
import { Eraser, KeySquare, SearchCheck } from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { EmptyState } from '../../components/EmptyState.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { PageHeader } from '../../components/PageHeader.js';
import { api, getErrorMessage } from '../../lib/api.js';
import { JwtInspectionView } from './JwtInspectionView.js';
import { applyExpectedClientIdChecks } from './jwt-client-checks.js';

export interface JwtScratchpadViewProps {
  servers: Server[];
}

export function JwtScratchpadView({ servers }: JwtScratchpadViewProps) {
  const [token, setToken] = useState('');
  const [selectedServerId, setSelectedServerId] = useState('');
  const [tokenKind, setTokenKind] = useState<JwtTokenKind>('unknown');
  const [expectedClientId, setExpectedClientId] = useState('');
  const [expectedNonce, setExpectedNonce] = useState('');
  const [accessTokenForAtHash, setAccessTokenForAtHash] = useState('');

  const [serverClients, setServerClients] = useState<ClientDTO[]>([]);
  const [inspecting, setInspecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<JwtInspectionResult | null>(null);

  const tokenInputId = useId();
  const serverSelectId = useId();
  const tokenKindSelectId = useId();
  const clientInputId = useId();
  const clientDatalistId = useId();
  const nonceInputId = useId();
  const atHashInputId = useId();

  useEffect(() => {
    if (!selectedServerId) {
      setServerClients([]);
      return;
    }
    let cancelled = false;
    void api
      .listClients(selectedServerId)
      .then((clients) => {
        if (!cancelled) {
          setServerClients(clients);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setServerClients([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedServerId]);

  const handleInspect = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedToken = token.trim();
    if (!trimmedToken) {
      setError('Paste a compact JWT or opaque token string to inspect.');
      return;
    }

    const trimmedClientId = expectedClientId.trim();
    const matchedClient =
      trimmedClientId.length > 0
        ? serverClients.find(
            (client) => client.id === trimmedClientId || client.clientId === trimmedClientId,
          )
        : undefined;

    setInspecting(true);
    setError(null);
    try {
      const inspected = await api.inspectJwt({
        token: trimmedToken,
        tokenKind,
        ...(selectedServerId ? { serverId: selectedServerId } : {}),
        ...(matchedClient ? { clientId: matchedClient.id } : {}),
        ...(expectedNonce.trim() ? { expectedNonce: expectedNonce.trim() } : {}),
        ...(accessTokenForAtHash.trim()
          ? { accessTokenForAtHash: accessTokenForAtHash.trim() }
          : {}),
      });

      const finalResult =
        trimmedClientId.length > 0 && !matchedClient
          ? applyExpectedClientIdChecks(inspected, trimmedClientId, tokenKind)
          : inspected;

      setResult(finalResult);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setInspecting(false);
    }
  };

  const handleClear = () => {
    setToken('');
    setResult(null);
    setError(null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <PageHeader
        icon={<KeySquare className="h-4 w-4 text-sky-400" aria-hidden="true" />}
        title="JWT Scratchpad"
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-4xl space-y-5">
          {error ? (
            <NoticeBanner tone="danger" title="Inspection error">
              {error}
            </NoticeBanner>
          ) : null}

          <form
            onSubmit={(e) => void handleInspect(e)}
            className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={tokenInputId} className="block text-xs font-medium text-slate-300">
                  Encoded Token (JWT / JWS or opaque token)
                </label>
                {token.length > 0 ? (
                  <button
                    type="button"
                    onClick={handleClear}
                    className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
                  >
                    <Eraser className="h-3 w-3" aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                ) : null}
              </div>
              <textarea
                id={tokenInputId}
                rows={4}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste a compact JWS (eyJhbGciOiJSUzI1NiIs...) or opaque token string"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs leading-5 text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor={serverSelectId}
                  className="block text-xs font-medium text-slate-300"
                >
                  Verify against Server JWKS (optional)
                </label>
                <select
                  id={serverSelectId}
                  value={selectedServerId}
                  onChange={(e) => setSelectedServerId(e.target.value)}
                  className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                >
                  <option value="">None (decode without JWKS verification)</option>
                  {servers.map((srv) => (
                    <option key={srv.id} value={srv.id}>
                      {srv.name} ({srv.issuerUrl})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor={tokenKindSelectId}
                  className="block text-xs font-medium text-slate-300"
                >
                  Token Type
                </label>
                <select
                  id={tokenKindSelectId}
                  value={tokenKind}
                  onChange={(e) => setTokenKind(e.target.value as JwtTokenKind)}
                  className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                >
                  <option value="unknown">Auto / Generic JWT</option>
                  <option value="id_token">ID Token</option>
                  <option value="access_token">Access Token</option>
                  <option value="refresh_token">Refresh Token</option>
                </select>
              </div>

              <div>
                <label htmlFor={clientInputId} className="block text-xs font-medium text-slate-300">
                  Expected Client ID (optional, for aud / azp)
                </label>
                <input
                  id={clientInputId}
                  type="text"
                  list={serverClients.length > 0 ? clientDatalistId : undefined}
                  value={expectedClientId}
                  onChange={(e) => setExpectedClientId(e.target.value)}
                  placeholder="e.g. demo-client"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                />
                {serverClients.length > 0 ? (
                  <datalist id={clientDatalistId}>
                    {serverClients.map((client) => (
                      <option key={client.id} value={client.clientId}>
                        {client.name}
                      </option>
                    ))}
                  </datalist>
                ) : null}
              </div>

              <div>
                <label htmlFor={nonceInputId} className="block text-xs font-medium text-slate-300">
                  Expected Nonce (optional, for ID Token)
                </label>
                <input
                  id={nonceInputId}
                  type="text"
                  value={expectedNonce}
                  onChange={(e) => setExpectedNonce(e.target.value)}
                  placeholder="Expected nonce claim value"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor={atHashInputId} className="block text-xs font-medium text-slate-300">
                  Access Token (optional, to verify ID Token at_hash)
                </label>
                <input
                  id={atHashInputId}
                  type="text"
                  value={accessTokenForAtHash}
                  onChange={(e) => setAccessTokenForAtHash(e.target.value)}
                  placeholder="Paste paired access_token to verify at_hash"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-slate-800 pt-3">
              <button
                type="submit"
                disabled={inspecting || token.trim().length === 0}
                className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <SearchCheck className="h-4 w-4" aria-hidden="true" />
                <span>{inspecting ? 'Inspecting…' : 'Inspect / Verify'}</span>
              </button>
            </div>
          </form>

          {result ? (
            <JwtInspectionView result={result} />
          ) : (
            <EmptyState
              icon={<KeySquare className="h-5 w-5 text-sky-400" aria-hidden="true" />}
              title="Ready to inspect"
              description="Paste any JWT above and click Inspect / Verify to decode its header & payload, format timestamp claims with a live countdown, and run OIDC validation checks."
            />
          )}
        </div>
      </div>
    </div>
  );
}
