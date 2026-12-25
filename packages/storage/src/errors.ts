/**
 * Base error for all persistence failures in `@oidc-playground/storage`.
 */
export class StorageError extends Error {
  readonly code: string;
  readonly filePath?: string;

  constructor(message: string, code = 'STORAGE_ERROR', filePath?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'StorageError';
    this.code = code;
    if (filePath !== undefined) {
      this.filePath = filePath;
    }
  }
}

/**
 * Raised when a requested entity or document does not exist.
 */
export class StorageNotFoundError extends StorageError {
  constructor(message: string, filePath?: string) {
    super(message, 'STORAGE_NOT_FOUND', filePath);
    this.name = 'StorageNotFoundError';
  }
}

/**
 * Raised when input or outgoing data fails Zod schema validation or ID format checks.
 */
export class StorageValidationError extends StorageError {
  constructor(message: string, filePath?: string, options?: ErrorOptions) {
    super(message, 'STORAGE_VALIDATION_ERROR', filePath, options);
    this.name = 'StorageValidationError';
  }
}

/**
 * Raised when an existing workspace JSON or vault file contains invalid JSON or fails schema validation.
 */
export class StorageCorruptFileError extends StorageError {
  constructor(message: string, filePath: string, options?: ErrorOptions) {
    super(message, 'STORAGE_CORRUPT_FILE', filePath, options);
    this.name = 'StorageCorruptFileError';
  }
}

/**
 * Raised when an operation violates a domain storage invariant (e.g., mutating an executed RunStep).
 */
export class StorageConstraintError extends StorageError {
  constructor(message: string, filePath?: string) {
    super(message, 'STORAGE_CONSTRAINT_ERROR', filePath);
    this.name = 'StorageConstraintError';
  }
}

/**
 * Raised when OS keychain encryption is unavailable and explicit plaintext fallback was not opted in.
 */
export class KeychainUnavailableError extends StorageError {
  constructor(
    message = 'OS keychain encryption is unavailable; explicit allowPlaintextSecret opt-in is required to store client_secret in plaintext.',
  ) {
    super(message, 'KEYCHAIN_UNAVAILABLE');
    this.name = 'KeychainUnavailableError';
  }
}
