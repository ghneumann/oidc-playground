import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REDIRECT_URI,
  DEFAULT_SCOPES,
  clientCreateInputSchema,
  clientDtoSchema,
  clientRevealSecretResultSchema,
  clientSchema,
  clientUpdateInputSchema,
  toClientDTO,
} from './client.js';

const SERVER_ID = '11111111-1111-4111-8111-111111111111';
const CLIENT_ID = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-12-25T12:00:00.000Z';

const baseClient = {
  schemaVersion: 1 as const,
  id: CLIENT_ID,
  serverId: SERVER_ID,
  name: 'Local PKCE Client',
  clientId: 'playground-web',
  tokenAuthMethod: 'none' as const,
  redirectUri: DEFAULT_REDIRECT_URI,
  defaultScopes: DEFAULT_SCOPES,
  clientSecretStorage: 'none' as const,
  hasClientSecret: false,
  createdAt: NOW,
  updatedAt: NOW,
};

describe('clientSchema and clientDtoSchema secret isolation', () => {
  it('accepts valid clients across none, keychain, and explicit plain storage modes', () => {
    const publicClient = clientSchema.parse(baseClient);
    expect(publicClient.hasClientSecret).toBe(false);

    const keychainClient = clientSchema.parse({
      ...baseClient,
      tokenAuthMethod: 'client_secret_basic',
      clientSecretStorage: 'keychain',
      hasClientSecret: true,
    });
    expect(keychainClient.clientSecretStorage).toBe('keychain');

    const plainClient = clientSchema.parse({
      ...baseClient,
      tokenAuthMethod: 'client_secret_post',
      clientSecretStorage: 'plain',
      hasClientSecret: true,
      plainClientSecret: 'explicit-opt-in-secret',
    });
    expect(plainClient.plainClientSecret).toBe('explicit-opt-in-secret');
  });

  it('strips plainClientSecret when converting to ClientDTO via toClientDTO', () => {
    const plainClient = clientSchema.parse({
      ...baseClient,
      tokenAuthMethod: 'client_secret_post',
      clientSecretStorage: 'plain',
      hasClientSecret: true,
      plainClientSecret: 'super-secret-value',
    });

    const dto = toClientDTO(plainClient);
    expect(dto.hasClientSecret).toBe(true);
    expect(dto.clientSecretStorage).toBe('plain');
    expect('plainClientSecret' in dto).toBe(false);
    expect('clientSecret' in dto).toBe(false);
  });

  it('rejects raw clientSecret or plainClientSecret fields on clientDtoSchema', () => {
    expect(
      clientDtoSchema.safeParse({
        ...baseClient,
        clientSecretStorage: 'keychain',
        hasClientSecret: true,
        clientSecret: 'leaked-secret',
      }).success,
    ).toBe(false);

    expect(
      clientDtoSchema.safeParse({
        ...baseClient,
        clientSecretStorage: 'plain',
        hasClientSecret: true,
        plainClientSecret: 'leaked-plain-secret',
      }).success,
    ).toBe(false);
  });

  it('enforces consistency between clientSecretStorage, hasClientSecret, and plainClientSecret', () => {
    // none + hasClientSecret: true
    expect(
      clientSchema.safeParse({
        ...baseClient,
        clientSecretStorage: 'none',
        hasClientSecret: true,
      }).success,
    ).toBe(false);

    // none + plainClientSecret
    expect(
      clientSchema.safeParse({
        ...baseClient,
        clientSecretStorage: 'none',
        hasClientSecret: false,
        plainClientSecret: 'should-not-exist',
      }).success,
    ).toBe(false);

    // keychain + hasClientSecret: false
    expect(
      clientSchema.safeParse({
        ...baseClient,
        clientSecretStorage: 'keychain',
        hasClientSecret: false,
      }).success,
    ).toBe(false);

    // keychain + inline plainClientSecret
    expect(
      clientSchema.safeParse({
        ...baseClient,
        clientSecretStorage: 'keychain',
        hasClientSecret: true,
        plainClientSecret: 'must-not-be-inline',
      }).success,
    ).toBe(false);

    // plain without plainClientSecret
    expect(
      clientSchema.safeParse({
        ...baseClient,
        clientSecretStorage: 'plain',
        hasClientSecret: true,
      }).success,
    ).toBe(false);

    // DTO consistency: none + hasClientSecret: true
    expect(
      clientDtoSchema.safeParse({
        ...baseClient,
        clientSecretStorage: 'none',
        hasClientSecret: true,
      }).success,
    ).toBe(false);

    // DTO consistency: keychain + hasClientSecret: false
    expect(
      clientDtoSchema.safeParse({
        ...baseClient,
        clientSecretStorage: 'keychain',
        hasClientSecret: false,
      }).success,
    ).toBe(false);
  });

  it('validates client create, update, and revealSecret schemas', () => {
    const created = clientCreateInputSchema.parse({
      serverId: SERVER_ID,
      name: 'Confidential App',
      clientId: 'conf-client',
    });
    expect(created.tokenAuthMethod).toBe('none');
    expect(created.redirectUri).toBe(DEFAULT_REDIRECT_URI);
    expect(created.defaultScopes).toBe(DEFAULT_SCOPES);
    expect(created.allowPlaintextSecret).toBe(false);

    expect(clientUpdateInputSchema.parse({ clientSecret: null }).clientSecret).toBeNull();
    expect(clientUpdateInputSchema.safeParse({ clientSecret: '' }).success).toBe(false);

    const revealed = clientRevealSecretResultSchema.parse({
      clientSecret: 'revealed-secret',
      storage: 'keychain',
    });
    expect(revealed).toEqual({ clientSecret: 'revealed-secret', storage: 'keychain' });
  });
});
