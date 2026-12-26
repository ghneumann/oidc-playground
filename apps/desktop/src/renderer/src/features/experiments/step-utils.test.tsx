import type { ClientDTO, Experiment, Server } from '@oidc-playground/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AddStepDropdown } from './AddStepDropdown.js';
import { CollapsibleStepCard } from './CollapsibleStepCard.js';
import { ExperimentHeader } from './ExperimentHeader.js';
import { ExperimentWorkspacePanel } from './ExperimentWorkspacePanel.js';
import { NewExperimentModal, shouldDismissBackdropClick } from './NewExperimentModal.js';
import { ValueSourceField } from './ValueSourceField.js';
import {
  applyAuthorizeOpenModeToSteps,
  applyStarterTemplate,
  createDefaultExperimentStep,
  duplicateExperimentStep,
  getPrimaryRunAction,
  getPriorStepOptions,
  moveExperimentStep,
  normalizeStepConfig,
  removeExperimentStep,
  summarizeStep,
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

  it('formats concise 1-line summaries for collapsed Builder step cards across all 4 step types', () => {
    const gen = makeSeqIdGenerator();
    const steps = applyStarterTemplate('full_oidc_refresh', {
      defaultScopes: 'openid profile email',
      generateId: gen,
    });
    const [auth, exchange, userinfo, refresh] = steps;
    if (!auth || !exchange || !userinfo || !refresh) {
      throw new Error('Expected 4 steps');
    }

    expect(summarizeStep(auth)).toBe('PKCE S256 · openid profile email');
    if (auth.type === 'authorize') {
      expect(
        summarizeStep({
          ...auth,
          config: {
            ...auth.config,
            pkceMode: 'off',
            openMode: 'copy_url',
            prompt: 'login',
            stateOverride: 'fixed-state',
          },
        }),
      ).toBe('PKCE off · openid profile email · Copy URL · prompt=login · overrides');
    }

    expect(summarizeStep(exchange)).toBe('code: from context · verifier: from context');
    if (exchange.type === 'token_exchange') {
      const priorSteps = getPriorStepOptions(steps, 1);
      expect(
        summarizeStep(
          {
            ...exchange,
            config: {
              ...exchange.config,
              code: { mode: 'from_context', fromStepId: auth.id },
              codeVerifier: { mode: 'omit' },
              redirectUriOverride: 'http://127.0.0.1:4999/other',
            },
          },
          { priorSteps },
        ),
      ).toBe('code: from #1 · verifier: omitted · redirect override');
    }

    expect(summarizeStep(userinfo)).toBe('GET · token: from context');
    if (userinfo.type === 'userinfo') {
      expect(
        summarizeStep({
          ...userinfo,
          config: { method: 'POST', accessToken: { mode: 'literal', value: 'tampered-token' } },
        }),
      ).toBe('POST · token: literal "tampered-token"');
    }

    expect(summarizeStep(refresh)).toBe('refresh_token: from context');
    if (refresh.type === 'token_refresh') {
      expect(
        summarizeStep({
          ...refresh,
          config: { ...refresh.config, scope: 'openid' },
        }),
      ).toBe('refresh_token: from context · scope: openid');
    }
  });

  it('maps experiment defaultExecutionMode to primary Run split button action', () => {
    expect(getPrimaryRunAction('auto')).toBe('browser');
    expect(getPrimaryRunAction('step_by_step')).toBe('step_by_step');
  });
});

describe('Wave 4 Experiment UX SSR rendering', () => {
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

  it('renders NewExperimentModal with all 3 visual starter template cards and step chips', () => {
    const closedHtml = renderToStaticMarkup(
      <NewExperimentModal
        open={false}
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        defaultName="New Experiment"
        onCreated={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(closedHtml).toBe('');

    const openHtml = renderToStaticMarkup(
      <NewExperimentModal
        open={true}
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        defaultName="PKCE Flow Test"
        onCreated={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(openHtml).toContain('<dialog');
    expect(openHtml).toContain('New Experiment');
    expect(openHtml).toContain('PKCE Flow Test');
    expect(openHtml).toContain('Auth Code + PKCE');
    expect(openHtml).toContain('Auth Code + PKCE + UserInfo + Refresh');
    expect(openHtml).toContain('Blank Experiment');
    expect(openHtml).toContain('Authorize');
    expect(openHtml).toContain('Token Exchange');
    expect(openHtml).toContain('UserInfo');
    expect(openHtml).toContain('Token Refresh');
    expect(openHtml).toContain('Create Experiment');
    expect(openHtml).toContain('type="radio"');
    expect(openHtml).toContain('class="sr-only"');
    expect(openHtml).not.toContain('visually-hidden');
    expect(openHtml).toContain('focus-within:ring-2');
  });

  it('evaluates shouldDismissBackdropClick accurately for backdrop click vs inside-drag vs busy', () => {
    // Click started and ended on backdrop while not busy -> dismiss
    expect(shouldDismissBackdropClick(true, true, false)).toBe(true);
    // Drag started inside modal and released on backdrop -> do not dismiss
    expect(shouldDismissBackdropClick(false, true, false)).toBe(false);
    // Click started and ended on backdrop while submitting (busy) -> do not dismiss
    expect(shouldDismissBackdropClick(true, true, true)).toBe(false);
    // Click started on backdrop and released inside modal -> do not dismiss
    expect(shouldDismissBackdropClick(true, false, false)).toBe(false);
  });

  it('renders ExperimentHeader with segmented Builder | Runs (N) switch and Run split menu', () => {
    const html = renderToStaticMarkup(
      <ExperimentHeader
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experimentName="Full OIDC Flow"
        defaultExecutionMode="auto"
        mode="builder"
        runCount={3}
        isDirty={true}
        defaultMenuOpen={true}
        onModeChange={vi.fn()}
        onLaunchRun={vi.fn()}
      />,
    );

    expect(html).toContain('Local Mock IdP');
    expect(html).toContain('Demo Client');
    expect(html).toContain('Full OIDC Flow');
    expect(html).toContain('Unsaved');
    expect(html).toContain('Builder');
    expect(html).toContain('Runs');
    expect(html).toContain('>3<');
    expect(html).toContain('More run options');
    expect(html).toContain('Run All (Browser)');
    expect(html).toContain('Run &amp; Copy URL (Incognito)');
    expect(html).toContain('Run Step-by-Step');
  });

  it('renders CollapsibleStepCard concisely when collapsed and with StepConfigEditor when expanded', () => {
    const steps = applyStarterTemplate('auth_code_pkce', {
      defaultScopes: 'openid profile',
      generateId: makeSeqIdGenerator(),
    });
    const exchangeStep = steps[1];
    if (!exchangeStep) {
      throw new Error('Expected token_exchange step');
    }

    const collapsedHtml = renderToStaticMarkup(
      <CollapsibleStepCard
        step={exchangeStep}
        index={1}
        totalSteps={2}
        expanded={false}
        client={SAMPLE_CLIENT}
        priorSteps={getPriorStepOptions(steps, 1)}
        onToggleExpand={vi.fn()}
        onUpdate={vi.fn()}
        onMove={vi.fn()}
        onDuplicate={vi.fn()}
        onRemove={vi.fn()}
      />,
    );
    expect(collapsedHtml).toContain('Token Exchange');
    expect(collapsedHtml).toContain('code: from context · verifier: from context');
    expect(collapsedHtml).not.toContain('Authorization Code (code)');

    const expandedHtml = renderToStaticMarkup(
      <CollapsibleStepCard
        step={exchangeStep}
        index={1}
        totalSteps={2}
        expanded={true}
        client={SAMPLE_CLIENT}
        priorSteps={getPriorStepOptions(steps, 1)}
        onToggleExpand={vi.fn()}
        onUpdate={vi.fn()}
        onMove={vi.fn()}
        onDuplicate={vi.fn()}
        onRemove={vi.fn()}
      />,
    );
    expect(expandedHtml).toContain('Continue on error');
    expect(expandedHtml).toContain('Authorization Code (code)');
    expect(expandedHtml).toContain('PKCE Code Verifier (code_verifier)');
  });

  it('renders ExperimentWorkspacePanel in calm Builder mode without Starter Templates or Run Inspector', () => {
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

    const builderHtml = renderToStaticMarkup(
      <ExperimentWorkspacePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={experiment}
        runs={[]}
        selectedRun={null}
        selectedStepId={null}
        initialMode="builder"
        onSelectRun={vi.fn()}
        onSelectStep={vi.fn()}
        onRunsChanged={vi.fn()}
        onExperimentCreated={vi.fn()}
        onExperimentChanged={vi.fn()}
        onExperimentDeleted={vi.fn()}
      />,
    );

    expect(builderHtml).toContain('Full OIDC Flow');
    expect(builderHtml).toContain('Builder');
    expect(builderHtml).toContain('Runs');
    expect(builderHtml).toContain('Step Pipeline');
    expect(builderHtml).toContain('Add Step');
    expect(builderHtml).toContain('PKCE S256 · openid profile email offline_access');
    expect(builderHtml).toContain('code: from context · verifier: from context');
    expect(builderHtml).toContain('GET · token: from context');
    expect(builderHtml).toContain('refresh_token: from context');
    expect(builderHtml).toContain('Duplicate');
    expect(builderHtml).toContain('Delete');
    // Starter Templates and Wave 3 placeholders are completely removed from Builder
    expect(builderHtml).not.toContain('Starter Templates');
    expect(builderHtml).not.toContain('data-slot');
    expect(builderHtml).not.toContain('Run Context / Latest Tokens');

    const runsHtml = renderToStaticMarkup(
      <ExperimentWorkspacePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={experiment}
        runs={[]}
        selectedRun={null}
        selectedStepId={null}
        initialMode="runs"
        onSelectRun={vi.fn()}
        onSelectStep={vi.fn()}
        onRunsChanged={vi.fn()}
        onExperimentCreated={vi.fn()}
        onExperimentChanged={vi.fn()}
        onExperimentDeleted={vi.fn()}
      />,
    );

    expect(runsHtml).toContain('History');
    expect(runsHtml).toContain('Step Timeline');
    expect(runsHtml).toContain('Step Inspector');
    expect(runsHtml).toContain('Start First Run');
    expect(runsHtml).not.toContain('Run Again');
  });

  it('renders AddStepDropdown closed by default and lists step options with descriptions when open', () => {
    const closedHtml = renderToStaticMarkup(<AddStepDropdown onAddStep={vi.fn()} />);
    expect(closedHtml).toContain('Add Step');
    expect(closedHtml).toContain('aria-expanded="false"');
    expect(closedHtml).not.toContain('Add OIDC Step');

    const openHtml = renderToStaticMarkup(<AddStepDropdown defaultOpen onAddStep={vi.fn()} />);
    expect(openHtml).toContain('aria-expanded="true"');
    expect(openHtml).toContain('Add OIDC Step');
    expect(openHtml).toContain('Authorize');
    expect(openHtml).toContain('Token Exchange');
    expect(openHtml).toContain('UserInfo');
    expect(openHtml).toContain('Token Refresh');
    expect(openHtml).toContain('Exchange authorization code for ID, access, and refresh tokens.');
  });
});
