const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '/': '&#x2F;',
};

/**
 * Escapes untrusted text before interpolating into HTML responses.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"'/]/g, (char) => HTML_ESCAPE_MAP[char] ?? char);
}

export interface AuthorizePageParams {
  requestId: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  state?: string;
  nonce?: string;
  codeChallenge?: string;
  codeChallengeMethod?: 'S256' | 'plain';
  userSubject: string;
  userEmail?: string;
}

/**
 * Renders an HTML consent page allowing manual approval or denial of an authorization request.
 */
export function renderAuthorizePage(params: AuthorizePageParams): string {
  const scopeList = params.scope
    .split(/\s+/)
    .filter((item) => item.length > 0)
    .map((item) => `<li><code>${escapeHtml(item)}</code></li>`)
    .join('');

  const optionalRows = [
    params.state !== undefined
      ? `<tr><th>State</th><td><code>${escapeHtml(params.state)}</code></td></tr>`
      : '',
    params.nonce !== undefined
      ? `<tr><th>Nonce</th><td><code>${escapeHtml(params.nonce)}</code></td></tr>`
      : '',
    params.codeChallenge !== undefined
      ? `<tr><th>PKCE (${escapeHtml(params.codeChallengeMethod ?? 'plain')})</th><td><code>${escapeHtml(params.codeChallenge)}</code></td></tr>`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const userDisplay = params.userEmail
    ? `${escapeHtml(params.userSubject)} (${escapeHtml(params.userEmail)})`
    : escapeHtml(params.userSubject);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Mock OIDC Provider — Authorize</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; margin: 0; padding: 2rem; }
    .card { max-width: 560px; margin: 2rem auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 1.5rem; }
    h1 { font-size: 1.25rem; margin: 0 0 0.5rem; color: #f8fafc; }
    p { color: #cbd5e1; line-height: 1.5; }
    table { width: 100%; border-collapse: collapse; margin: 1rem 0; font-size: 0.9rem; }
    th, td { text-align: left; padding: 0.45rem 0.5rem; border-bottom: 1px solid #334155; vertical-align: top; word-break: break-all; }
    th { color: #94a3b8; width: 34%; font-weight: 600; }
    code { background: #0f172a; padding: 0.1rem 0.35rem; border-radius: 4px; font-size: 0.85em; }
    ul { margin: 0.5rem 0 1rem; padding-left: 1.25rem; }
    .actions { display: flex; gap: 0.75rem; margin-top: 1.25rem; }
    button { flex: 1; padding: 0.65rem 1rem; border-radius: 8px; border: none; font-weight: 600; cursor: pointer; font-size: 0.95rem; }
    button[value="approve"] { background: #22c55e; color: #052e16; }
    button[value="deny"] { background: #ef4444; color: #fff; }
  </style>
</head>
<body>
  <main class="card">
    <h1>Authorize Application</h1>
    <p>Signed in as <strong>${userDisplay}</strong>.</p>
    <table>
      <tbody>
        <tr><th>Client ID</th><td><code>${escapeHtml(params.clientId)}</code></td></tr>
        <tr><th>Redirect URI</th><td><code>${escapeHtml(params.redirectUri)}</code></td></tr>
        ${optionalRows}
      </tbody>
    </table>
    <p>Requested scopes:</p>
    <ul>${scopeList}</ul>
    <form method="POST" action="/authorize">
      <input type="hidden" name="request_id" value="${escapeHtml(params.requestId)}" />
      <div class="actions">
        <button type="submit" name="decision" value="approve">Approve</button>
        <button type="submit" name="decision" value="deny">Deny</button>
      </div>
    </form>
  </main>
</body>
</html>`;
}

/**
 * Renders a self-contained HTML error page when an authorization request cannot safely redirect.
 */
export function renderErrorPage(title: string, description: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Mock OIDC Provider — Error</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; margin: 0; padding: 2rem; }
    .card { max-width: 520px; margin: 2rem auto; background: #1e293b; border: 1px solid #ef4444; border-radius: 12px; padding: 1.5rem; }
    h1 { font-size: 1.2rem; margin: 0 0 0.5rem; color: #fca5a5; }
    p { color: #cbd5e1; line-height: 1.5; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(description)}</p>
  </main>
</body>
</html>`;
}
