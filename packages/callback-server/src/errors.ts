export type CallbackServerErrorCode =
  | 'INVALID_REDIRECT_URI'
  | 'INVALID_OPTIONS'
  | 'EADDRINUSE'
  | 'LISTEN_FAILED'
  | 'TIMEOUT'
  | 'CANCELLED';

/**
 * Error thrown by `@oidc-playground/callback-server` with a structured error code.
 */
export class CallbackServerError extends Error {
  readonly code: CallbackServerErrorCode;
  readonly port?: number;

  constructor(
    code: CallbackServerErrorCode,
    message: string,
    options?: { cause?: unknown; port?: number },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'CallbackServerError';
    this.code = code;
    if (options?.port !== undefined) {
      this.port = options.port;
    }
  }
}
