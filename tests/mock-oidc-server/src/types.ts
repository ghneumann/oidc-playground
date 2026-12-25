import type { TokenAuthMethod } from '@oidc-playground/shared';

export interface MockOidcClientConfig {
  clientId: string;
  clientSecret?: string;
  tokenAuthMethods?: TokenAuthMethod[];
  redirectUris?: string[];
}

export interface MockOidcUserClaims {
  sub: string;
  name?: string;
  given_name?: string;
  family_name?: string;
  preferred_username?: string;
  email?: string;
  email_verified?: boolean;
  picture?: string;
  [claim: string]: unknown;
}

export interface MockOidcServerOptions {
  /** Hostname or IP to bind the HTTP server to. Defaults to `'127.0.0.1'`. */
  host?: string;
  /** Port to listen on. Defaults to `0` (ephemeral port). */
  port?: number;
  /** Override the reported `issuer` URL. Defaults to `http://${host}:${actualPort}`. */
  issuerUrl?: string;
  /**
   * When `true`, `GET /authorize` immediately redirects with an authorization code.
   * When `false`, `GET /authorize` renders an HTML Approve/Deny consent page.
   * Defaults to `true`.
   */
  autoApprove?: boolean;
  /**
   * Optional list of pre-registered clients.
   * When omitted, any non-empty `client_id` is accepted.
   */
  clients?: MockOidcClientConfig[];
  /** Custom user claims embedded into issued ID tokens and returned from `/userinfo`. */
  user?: Partial<MockOidcUserClaims>;
  /** Access token lifetime in seconds. Defaults to `3600`. */
  accessTokenTtlSeconds?: number;
  /** ID token lifetime in seconds. Defaults to `3600`. */
  idTokenTtlSeconds?: number;
  /** Authorization code lifetime in seconds. Defaults to `300`. */
  authCodeTtlSeconds?: number;
  /** Refresh token lifetime in seconds. Defaults to `86400`. */
  refreshTokenTtlSeconds?: number;
}

export interface RotateKeysOptions {
  /** Retain previously active public keys in `/jwks`. Defaults to `false`. */
  keepPrevious?: boolean;
}

export interface RotateKeysResult {
  kid: string;
  previousKid: string;
}

export interface MockOidcServer {
  readonly issuerUrl: string;
  readonly port: number;
  rotateKeys(options?: RotateKeysOptions): Promise<RotateKeysResult>;
  close(): Promise<void>;
}
