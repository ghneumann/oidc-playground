import type { ClientDTO, Experiment, Server } from '@oidc-playground/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ExperimentWorkspacePanel } from './ExperimentWorkspacePanel.js';
import { ValueSourceField } from './ValueSourceField.js';
import {
  applyAuthorizeOpenModeToSteps,
  applyStarterTemplate,
  createDefaultExperimentStep,
  duplicateExperimentStep,
  getPriorStepOptions,
  moveExperimentStep,
  normalizeStepConfig,
  removeExperimentStep,
  validateExperimentDraft,
} from './step-utils.js';

const NOW = '2026-01-01T00:00:00.000Z';

const SAMPLE_SERVER: Server = {
  schemaVersion: 1,
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Local Mock IdP',
  issuerUrl: 'http://127.0.0.1:4900',
  discoveryJson: null,
  discoveryFetchedAt: null,
  endpointsOverride: {},
  jwksJson: null,
  jwksFetchedAt: null,
  allowInsecureTls: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const SAMPLE_CLIENT: ClientDTO = {
  schemaVersion: 1,
  id: '22222222-2222-4222-8222-222222222222',
  serverId: SAMPLE_SERVER.id,
  name: 'Demo Client',
  clientId: 'demo-client',
  tokenAuthMethod: 'client_secret_basic',
  redirectUri: 'http://127.0.0.1:4815/callback',
  defaultScopes: 'openid profile email offline_access',
  clientSecretStorage: 'none',
  hasClientSecret: false,
  createdAt: NOW,
  updatedAt: NOW,
};

function makeSeqIdGenerator() {
  let seq = 1;
  return () => `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;
}

describe('experiment step-utils', () => {
  it('builds all three starter templates with proper step order and client defaultScopes', () => {
    const pkceSteps = applyStarterTemplate('auth_code_pkce', {
      defaultScopes: SAMPLE_CLIENT.defaultScopes,
      generateId: makeSeqIdGenerator(),
    });
    expect(pkceSteps.map((s) => s.type)).toEqual(['authorize', 'token_exchange']);
    expect(pkceSteps[0]?.position).toBe(0);
    expect(pkceSteps[1]?.position).toBe(1);
    if (pkceSteps[0]?.type === 'authorize') {
      expect(pkceSteps[0].config.scopes).toBe('openid profile email offline_access');
      expect(pkceSteps[0].config.pkceMode).toBe('S256');
      expect(pkceSteps[0].config.openMode).toBe('system_browser');
    }

    const fullSteps = applyStarterTemplate('full_oidc_refresh', {
      defaultScopes: SAMPLE_CLIENT.defaultScopes,
      generateId: makeSeqIdGenerator(),
    });
    expect(fullSteps.map((s) => s.type)).toEqual([
      'authorize',
      'token_exchange',
      'userinfo',
      'token_refresh',
    ]);

    const blankSteps = applyStarterTemplate('blank');
    expect(blankSteps).toEqual([]);
  });

  it('duplicates a step with a new ID and deep-cloned config', () => {
    const gen = makeSeqIdGenerator();
    const steps = applyStarterTemplate('auth_code_pkce', {
      defaultScopes: 'openid',
      generateId: gen,
    });
    const duplicated = duplicateExperimentStep(steps, 0, gen);
    expect(duplicated).toHaveLength(3);
    expect(duplicated[1]?.name).toBe('Authorize (PKCE) (copy)');
    expect(duplicated[1]?.id).not.toBe(duplicated[0]?.id);
    expect(duplicated.map((s) => s.position)).toEqual([0, 1, 2]);
  });

  it('reorders steps and resets invalid forward fromStepId references', () => {
    const gen = makeSeqIdGenerator();
    const auth = createDefaultExperimentStep('authorize', 0, { generateId: gen });
    const exchange = createDefaultExperimentStep('token_exchange', 1, { generateId: gen });
    if (exchange.type === 'token_exchange') {
      exchange.config.code = { mode: 'from_context', fromStepId: auth.id };
      exchange.config.codeVerifier = { mode: 'literal', value: 'custom-verifier' };
    }

    // Moving token_exchange above authorize invalidates its fromStepId pointing to auth
    const moved = moveExperimentStep([auth, exchange], 1, 'up');
    expect(moved.map((s) => s.type)).toEqual(['token_exchange', 'authorize']);
    expect(moved.map((s) => s.position)).toEqual([0, 1]);
    if (moved[0]?.type === 'token_exchange') {
      expect(moved[0].config.code).toEqual({ mode: 'from_context' });
      expect(moved[0].config.codeVerifier).toEqual({ mode: 'literal', value: 'custom-verifier' });
    }

    // Boundary no-op
    expect(moveExperimentStep(moved, 0, 'up')).toEqual(moved);
  });

  it('removes a step and cleans up dangling fromStepId references', () => {
    const gen = makeSeqIdGenerator();
    const auth = createDefaultExperimentStep('authorize', 0, { generateId: gen });
    const exchange = createDefaultExperimentStep('token_exchange', 1, { generateId: gen });
    if (exchange.type === 'token_exchange') {
      exchange.config.code = { mode: 'from_context', fromStepId: auth.id };
    }

    const remaining = removeExperimentStep([auth, exchange], 0);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.position).toBe(0);
    if (remaining[0]?.type === 'token_exchange') {
      expect(remaining[0].config.code).toEqual({ mode: 'from_context' });
    }
  });

  it('filters prior step options strictly to earlier steps', () => {
    const gen = makeSeqIdGenerator();
    const steps = applyStarterTemplate('full_oidc_refresh', { generateId: gen });

    expect(getPriorStepOptions(steps, 0)).toEqual([]);
    expect(getPriorStepOptions(steps, 2).map((s) => s.type)).toEqual([
      'authorize',
      'token_exchange',
    ]);
  });

  it('normalizes optional config fields and validates drafts', () => {
    const normalized = normalizeStepConfig('token_exchange', {
      code: { mode: 'from_context' },
      codeVerifier: { mode: 'omit' },
      redirectUriOverride: '   ',
      extraTokenParams: { foo: 'bar' },
    });
    expect('redirectUriOverride' in normalized).toBe(false);

    const badStep = createDefaultExperimentStep('token_exchange', 0, {
      generateId: makeSeqIdGenerator(),
    });
    if (badStep.type === 'token_exchange') {
      badStep.config.redirectUriOverride = 'not-a-valid-url';
    }
    expect(validateExperimentDraft('My Exp', [badStep])).toContain('redirect URI override');
    expect(validateExperimentDraft('   ', [])).toBe('Experiment name is required.');
    expect(validateExperimentDraft('Valid Exp', [])).toBeNull();
  });

  it('switches authorize openMode across steps for Run & Copy URL vs Run All (Browser)', () => {
    const steps = applyStarterTemplate('auth_code_pkce', { generateId: makeSeqIdGenerator() });
    const copySteps = applyAuthorizeOpenModeToSteps(steps, 'copy_url');
    expect(copySteps[0]?.type).toBe('authorize');
    if (copySteps[0]?.type === 'authorize') {
      expect(copySteps[0].config.openMode).toBe('copy_url');
    }
    const browserSteps = applyAuthorizeOpenModeToSteps(copySteps, 'system_browser');
    if (browserSteps[0]?.type === 'authorize') {
      expect(browserSteps[0].config.openMode).toBe('system_browser');
    }
  });
});

describe('ValueSourceField & ExperimentWorkspacePanel SSR rendering', () => {
  it('renders ValueSourceField across from_context, literal, and omit modes', () => {
    const prior = [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        position: 0,
        name: 'Authorize (PKCE)',
        type: 'authorize' as const,
      },
    ];

    const contextHtml = renderToStaticMarkup(
      <ValueSourceField
        label="Authorization Code"
        value={{ mode: 'from_context', fromStepId: prior[0]?.id }}
        onChange={vi.fn()}
        priorSteps={prior}
      />,
    );
    expect(contextHtml).toContain('From Context');
    expect(contextHtml).toContain('#1 · Authorize (PKCE) (authorize)');

    const literalHtml = renderToStaticMarkup(
      <ValueSourceField
        label="Authorization Code"
        value={{ mode: 'literal', value: 'bad-code-999' }}
        onChange={vi.fn()}
        priorSteps={prior}
      />,
    );
    expect(literalHtml).toContain('bad-code-999');

    const omitHtml = renderToStaticMarkup(
      <ValueSourceField
        label="PKCE Code Verifier"
        value={{ mode: 'omit' }}
        onChange={vi.fn()}
        priorSteps={prior}
      />,
    );
    expect(omitHtml).toContain('omitted');
  });

  it('renders ExperimentWorkspacePanel with templates, execution bar, and all 4 v1 step editors', () => {
    const steps = applyStarterTemplate('full_oidc_refresh', {
      defaultScopes: SAMPLE_CLIENT.defaultScopes,
      generateId: makeSeqIdGenerator(),
    });

    const experiment: Experiment = {
      schemaVersion: 1,
      id: '33333333-3333-4333-8333-333333333333',
      clientId: SAMPLE_CLIENT.id,
      name: 'Full OIDC Flow',
      description: 'Auth code + PKCE + UserInfo + Refresh',
      defaultExecutionMode: 'auto',
      steps,
      createdAt: NOW,
      updatedAt: NOW,
    };

    const html = renderToStaticMarkup(
      <ExperimentWorkspacePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={experiment}
        activeRun={null}
        onSelectRun={vi.fn()}
        onExperimentChanged={vi.fn()}
        onExperimentDeleted={vi.fn()}
      />,
    );

    expect(html).toContain('Full OIDC Flow');
    expect(html).toContain('Run All (Browser)');
    expect(html).toContain('Run &amp; Copy URL (Incognito)');
    expect(html).toContain('Run Step-by-Step');
    expect(html).toContain('Duplicate Experiment');
    expect(html).toContain('Starter Templates');
    expect(html).toContain('Auth Code + PKCE');
    expect(html).toContain('Auth Code + PKCE + UserInfo + Refresh');
    expect(html).toContain('Blank Experiment');
    expect(html).toContain('Negative Testing Overrides');
    expect(html).toContain('Authorization Code (code)');
    expect(html).toContain('Access Token (Bearer)');
    expect(html).toContain('Refresh Token (refresh_token)');
  });
});
