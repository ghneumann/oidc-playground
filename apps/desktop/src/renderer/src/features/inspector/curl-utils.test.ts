import { describe, expect, it } from 'vitest';
import { REDACTED_PLACEHOLDER, buildCurlCommand, escapePosixShellArg } from './curl-utils.js';

describe('curl-utils', () => {
  it('escapes POSIX shell arguments safely including embedded single quotes and special chars', () => {
    expect(escapePosixShellArg('')).toBe("''");
    expect(escapePosixShellArg("it's a $test `cmd`")).toBe("'it'\\''s a $test `cmd`'");
    expect(escapePosixShellArg('line1\nline2')).toBe("'line1\nline2'");
    expect(escapePosixShellArg('abc\0def')).toBe("'abcdef'");
  });

  it('redacts Authorization headers and sensitive form-urlencoded fields by default', () => {
    const command = buildCurlCommand({
      method: 'POST',
      url: 'https://idp.example.com/oauth/token',
      requestHeaders: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: 'Basic ZGVtby1jbGllbnQ6c3VwZXItc2VjcmV0',
        Accept: 'application/json',
      },
      requestBody:
        'grant_type=authorization_code&code=auth-code-123&code_verifier=pkce-verifier-456&client_secret=top-secret&redirect_uri=http%3A%2F%2F127.0.0.1%3A4815%2Fcallback',
    });

    expect(command).toContain("curl -X 'POST' 'https://idp.example.com/oauth/token'");
    expect(command).toContain(`-H 'Authorization: Basic ${REDACTED_PLACEHOLDER}'`);
    expect(command).toContain("-H 'Accept: application/json'");
    expect(command).toContain('grant_type=authorization_code');
    expect(command).toContain(`code=${REDACTED_PLACEHOLDER}`);
    expect(command).toContain(`code_verifier=${REDACTED_PLACEHOLDER}`);
    expect(command).toContain(`client_secret=${REDACTED_PLACEHOLDER}`);
    expect(command).not.toContain('ZGVtby1jbGllbnQ6c3VwZXItc2VjcmV0');
    expect(command).not.toContain('auth-code-123');
    expect(command).not.toContain('pkce-verifier-456');
    expect(command).not.toContain('top-secret');
  });

  it('redacts Bearer tokens and sensitive JSON body fields (including refresh/access/id tokens)', () => {
    const command = buildCurlCommand({
      method: 'post',
      url: 'https://idp.example.com/introspect',
      requestHeaders: {
        'content-type': 'application/json; charset=utf-8',
        authorization: 'Bearer eyJhbGciOiJSUzI1NiJ9.payload.sig',
      },
      requestBody: JSON.stringify({
        client_id: 'demo-client',
        client_secret: 'secret-value',
        refresh_token: 'rt-999',
        access_token: 'at-888',
        id_token: 'idt-777',
        nested: {
          code: 'c-666',
          code_verifier: 'cv-555',
          safeField: 'keep-me',
        },
      }),
    });

    expect(command).toContain(`-H 'authorization: Bearer ${REDACTED_PLACEHOLDER}'`);
    expect(command).not.toContain('eyJhbGciOiJSUzI1NiJ9');
    expect(command).not.toContain('secret-value');
    expect(command).not.toContain('rt-999');
    expect(command).not.toContain('at-888');
    expect(command).not.toContain('idt-777');
    expect(command).not.toContain('c-666');
    expect(command).not.toContain('cv-555');
    expect(command).toContain('"client_id":"demo-client"');
    expect(command).toContain('"safeField":"keep-me"');
    expect(command).toContain(`"refresh_token":"${REDACTED_PLACEHOLDER}"`);
    expect(command).toContain(`"access_token":"${REDACTED_PLACEHOLDER}"`);
    expect(command).toContain(`"id_token":"${REDACTED_PLACEHOLDER}"`);
  });

  it('preserves raw secrets and tokens when redactSecrets is false', () => {
    const command = buildCurlCommand(
      {
        method: 'POST',
        url: 'https://idp.example.com/token',
        requestHeaders: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: 'Bearer raw-access-token',
        },
        requestBody:
          'grant_type=refresh_token&refresh_token=raw-refresh-token&client_secret=s3cr3t',
      },
      { redactSecrets: false },
    );

    expect(command).toContain("-H 'Authorization: Bearer raw-access-token'");
    expect(command).toContain(
      "--data-raw 'grant_type=refresh_token&refresh_token=raw-refresh-token&client_secret=s3cr3t'",
    );
    expect(command).not.toContain(REDACTED_PLACEHOLDER);
  });

  it('handles GET requests without bodies and redacts sensitive URL query params', () => {
    const command = buildCurlCommand({
      method: 'GET',
      url: "https://idp.example.com/userinfo?foo=bar&access_token=leak'me",
      requestHeaders: {
        Authorization: 'DPoP dpop-jwt-token',
      },
      requestBody: null,
    });

    expect(command).not.toContain('--data-raw');
    expect(command).toContain(`-H 'Authorization: DPoP ${REDACTED_PLACEHOLDER}'`);
    expect(command).toContain('foo=bar');
    expect(command).not.toContain("leak'me");
  });
});
