const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const HTML_ESCAPE_REGEX = /[&<>"']/g;

/**
 * Escapes HTML special characters to prevent XSS when rendering callback parameters.
 */
export function escapeHtml(value: string): string {
  return value.replace(HTML_ESCAPE_REGEX, (char) => HTML_ESCAPE_MAP[char] ?? char);
}

/**
 * Renders a self-contained HTML response page for either an authorization success
 * or an OAuth 2.0 error callback.
 */
export function renderCallbackHtml(params: Readonly<Record<string, string>>): string {
  const error = params.error;
  const isError = typeof error === 'string' && error.length > 0;

  if (!isError) {
    return [
      '<!doctype html>',
      '<html lang="en">',
      '<head>',
      '  <meta charset="utf-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1">',
      '  <title>Authorization Complete — OIDC Playground</title>',
      '  <style>',
      '    :root { color-scheme: light dark; }',
      '    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; display: grid; place-items: center; min-height: 100vh; background: #0f172a; color: #f8fafc; }',
      '    main { max-width: 30rem; margin: 1.5rem; padding: 2rem; border-radius: 0.75rem; background: #1e293b; border: 1px solid #334155; box-shadow: 0 10px 25px rgba(0,0,0,0.3); }',
      '    .badge { display: inline-block; padding: 0.25rem 0.625rem; border-radius: 9999px; font-size: 0.75rem; font-weight: 600; background: #065f46; color: #d1fae5; margin-bottom: 0.75rem; }',
      '    h1 { margin: 0 0 0.75rem; font-size: 1.25rem; }',
      '    p { margin: 0; line-height: 1.5; color: #cbd5e1; }',
      '  </style>',
      '</head>',
      '<body>',
      '  <main>',
      '    <span class="badge">Success</span>',
      '    <h1>Authorization Callback Received</h1>',
      '    <p>You can close this browser tab and return to OIDC Playground.</p>',
      '  </main>',
      '</body>',
      '</html>',
    ].join('\n');
  }

  const escapedError = escapeHtml(error);
  const errorDescription = params.error_description;
  const errorUri = params.error_uri;

  const detailBlocks: string[] = [
    `<p class="detail"><strong>Error:</strong> <code>${escapedError}</code></p>`,
  ];

  if (typeof errorDescription === 'string' && errorDescription.length > 0) {
    detailBlocks.push(
      `<p class="detail"><strong>Description:</strong> ${escapeHtml(errorDescription)}</p>`,
    );
  }

  if (typeof errorUri === 'string' && errorUri.length > 0) {
    detailBlocks.push(
      `<p class="detail"><strong>Error URI:</strong> <code>${escapeHtml(errorUri)}</code></p>`,
    );
  }

  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    '  <title>Authorization Error — OIDC Playground</title>',
    '  <style>',
    '    :root { color-scheme: light dark; }',
    '    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; display: grid; place-items: center; min-height: 100vh; background: #0f172a; color: #f8fafc; }',
    '    main { max-width: 34rem; margin: 1.5rem; padding: 2rem; border-radius: 0.75rem; background: #1e293b; border: 1px solid #7f1d1d; box-shadow: 0 10px 25px rgba(0,0,0,0.3); }',
    '    .badge { display: inline-block; padding: 0.25rem 0.625rem; border-radius: 9999px; font-size: 0.75rem; font-weight: 600; background: #7f1d1d; color: #fee2e2; margin-bottom: 0.75rem; }',
    '    h1 { margin: 0 0 0.75rem; font-size: 1.25rem; }',
    '    p { margin: 0 0 0.75rem; line-height: 1.5; color: #cbd5e1; }',
    '    .detail { font-size: 0.9rem; word-break: break-word; }',
    '    code { background: #0f172a; padding: 0.125rem 0.375rem; border-radius: 0.25rem; color: #fca5a5; }',
    '  </style>',
    '</head>',
    '<body>',
    '  <main>',
    '    <span class="badge">OAuth Error</span>',
    '    <h1>Authorization Failed</h1>',
    ...detailBlocks.map((line) => `    ${line}`),
    '    <p>You can close this browser tab and return to OIDC Playground to inspect the details.</p>',
    '  </main>',
    '</body>',
    '</html>',
  ].join('\n');
}
