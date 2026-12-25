const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:']);

function containsControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that a URL is a well-formed `http:` or `https:` URL safe to pass to
 * `shell.openExternal`, rejecting dangerous schemes such as `file:`, `javascript:`,
 * `data:`, or `shell:`.
 */
export function assertSafeExternalHttpUrl(rawUrl: string): string {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new Error('External URL must be a non-empty http:// or https:// URL');
  }
  if (containsControlCharacters(rawUrl)) {
    throw new Error('External URL must not contain control characters');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch (cause) {
    throw new Error(`Invalid external URL: "${rawUrl}"`, { cause });
  }

  if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(
      `Disallowed external URL scheme "${parsed.protocol}". Only http: and https: URLs are allowed.`,
    );
  }

  if (parsed.hostname.length === 0) {
    throw new Error('External URL must include a hostname');
  }

  return parsed.toString();
}
