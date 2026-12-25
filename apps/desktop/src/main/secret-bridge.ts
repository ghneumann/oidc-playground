import {
  type KeychainStatus,
  type SecretStore,
  keychainStatusSchema,
} from '@oidc-playground/shared';

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
  getSelectedStorageBackend?: () => string;
}

export interface SecretBridge extends SecretStore {
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
  getKeychainStatus(): KeychainStatus;
}

export interface SafeStorageSecretBridgeOptions {
  platform?: NodeJS.Platform;
}

const KEYCHAIN_UNAVAILABLE_WARNING =
  'OS keychain encryption is unavailable. Client secrets cannot be encrypted in the OS keyring; configure a system keyring daemon (e.g. GNOME Keyring or KWallet) or explicitly opt in to plaintext storage per client.';

const BASIC_TEXT_BACKEND_WARNING =
  'OS keychain is using the basic_text fallback backend rather than a system keyring daemon. Configure GNOME Keyring or KWallet for stronger secret protection.';

/**
 * Wraps Electron's `safeStorage` API behind the shared `SecretStore` interface
 * with dependency injection so unit tests run headlessly in Node.
 */
export class SafeStorageSecretBridge implements SecretBridge {
  private readonly platform: NodeJS.Platform;

  constructor(
    private readonly safeStorage: SafeStorageLike,
    options?: SafeStorageSecretBridgeOptions,
  ) {
    this.platform = options?.platform ?? process.platform;
  }

  isKeychainAvailable(): boolean {
    try {
      return Boolean(this.safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  }

  encrypt(plaintext: string): string {
    if (!this.isKeychainAvailable()) {
      throw new Error('OS keychain encryption is unavailable');
    }
    if (typeof plaintext !== 'string' || plaintext.length === 0) {
      throw new Error('Secret plaintext must be a non-empty string');
    }
    const encrypted = this.safeStorage.encryptString(plaintext);
    return encrypted.toString('base64');
  }

  decrypt(ciphertext: string): string {
    if (!this.isKeychainAvailable()) {
      throw new Error('OS keychain encryption is unavailable');
    }
    if (typeof ciphertext !== 'string' || ciphertext.length === 0) {
      throw new Error('Secret ciphertext must be a non-empty base64 string');
    }
    const buffer = Buffer.from(ciphertext, 'base64');
    return this.safeStorage.decryptString(buffer);
  }

  getKeychainStatus(): KeychainStatus {
    const available = this.isKeychainAvailable();
    const backend = this.detectBackend(available);

    let warningMessage: string | null = null;
    if (!available) {
      warningMessage = KEYCHAIN_UNAVAILABLE_WARNING;
    } else if (backend === 'basic_text') {
      warningMessage = BASIC_TEXT_BACKEND_WARNING;
    }

    return keychainStatusSchema.parse({
      available,
      ...(backend !== undefined ? { backend } : {}),
      warningMessage,
    });
  }

  private detectBackend(available: boolean): string | undefined {
    if (typeof this.safeStorage.getSelectedStorageBackend === 'function') {
      try {
        const selected = this.safeStorage.getSelectedStorageBackend();
        if (typeof selected === 'string' && selected.length > 0) {
          return selected;
        }
      } catch {
        // Fall through to platform defaults when getSelectedStorageBackend is unsupported.
      }
    }

    if (!available) {
      return undefined;
    }
    if (this.platform === 'darwin') {
      return 'keychain';
    }
    if (this.platform === 'win32') {
      return 'dpapi';
    }
    return undefined;
  }
}

export function createSafeStorageSecretBridge(
  safeStorage: SafeStorageLike,
  options?: SafeStorageSecretBridgeOptions,
): SecretBridge {
  return new SafeStorageSecretBridge(safeStorage, options);
}
