import type { ClientDTO, Experiment, Run, Server } from '@oidc-playground/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AddStepDropdown } from './AddStepDropdown.js';
import { CollapsibleStepCard } from './CollapsibleStepCard.js';
import { ExperimentHeader } from './ExperimentHeader.js';
import { ExperimentWorkspacePanel, executeExperimentLaunch } from './ExperimentWorkspacePanel.js';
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

  it('renders ExperimentWorkspacePanel in create mode with ephemeral starter templates when empty', () => {
    const createHtml = renderToStaticMarkup(
      <ExperimentWorkspacePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={null}
        defaultName="PKCE Flow Test"
        runs={[]}
        selectedRun={null}
        selectedStepId={null}
        onSelectRun={vi.fn()}
        onSelectStep={vi.fn()}
        onRunsChanged={vi.fn()}
        onExperimentCreated={vi.fn()}
        onExperimentChanged={vi.fn()}
        onExperimentDeleted={vi.fn()}
        onCancelCreate={vi.fn()}
      />,
    );
    expect(createHtml).toContain('PKCE Flow Test');
    expect(createHtml).toContain('New');
    expect(createHtml).toContain('Create Experiment');
    expect(createHtml).toContain('Create &amp; Run');
    expect(createHtml).toContain('Cancel');
    expect(createHtml).toContain('Auth Code + PKCE');
    expect(createHtml).toContain('Auth Code + PKCE + UserInfo + Refresh');
    expect(createHtml).toContain('2 steps');
    expect(createHtml).toContain('4 steps');
    expect(createHtml).toContain('Add First Step');
    expect(createHtml).not.toContain('Blank Experiment');
  });

  it('renders ExperimentHeader in summary and edit modes cleanly', () => {
    const summaryHtml = renderToStaticMarkup(
      <ExperimentHeader
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experimentName="Full OIDC Flow"
        defaultExecutionMode="auto"
        mode="summary"
        defaultMenuOpen={true}
        onEnterEdit={vi.fn()}
        onCancelEdit={vi.fn()}
        onSaveAndRun={vi.fn()}
        onLaunchRun={vi.fn()}
        onDuplicateExperiment={vi.fn()}
        onRequestDeleteExperiment={vi.fn()}
      />,
    );

    expect(summaryHtml).toContain('Local Mock IdP');
    expect(summaryHtml).toContain('Demo Client');
    expect(summaryHtml).toContain('Full OIDC Flow');
    expect(summaryHtml).toContain('Edit');
    expect(summaryHtml).toContain('Experiment actions');
    expect(summaryHtml).toContain('More run options');
    expect(summaryHtml).toContain('Run All (Browser)');
    expect(summaryHtml).toContain('Run &amp; Copy URL (Incognito)');
    expect(summaryHtml).toContain('Run Step-by-Step');
    expect(summaryHtml).not.toContain('Save &amp; Run');

    const editHtml = renderToStaticMarkup(
      <ExperimentHeader
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experimentName="Full OIDC Flow"
        defaultExecutionMode="auto"
        mode="edit"
        isDirty={true}
        onEnterEdit={vi.fn()}
        onCancelEdit={vi.fn()}
        onSaveAndRun={vi.fn()}
        onLaunchRun={vi.fn()}
        onDuplicateExperiment={vi.fn()}
        onRequestDeleteExperiment={vi.fn()}
      />,
    );

    expect(editHtml).toContain('Editing');
    expect(editHtml).toContain('Unsaved');
    expect(editHtml).toContain('Cancel');
    expect(editHtml).toContain('Save');
    expect(editHtml).toContain('Save &amp; Run');
    expect(editHtml).not.toContain('Experiment actions');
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

  it('renders ExperimentWorkspacePanel in Runs summary mode by default and Edit mode on demand', () => {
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

    const summaryHtml = renderToStaticMarkup(
      <ExperimentWorkspacePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={experiment}
        runs={[]}
        selectedRun={null}
        selectedStepId={null}
        onSelectRun={vi.fn()}
        onSelectStep={vi.fn()}
        onRunsChanged={vi.fn()}
        onExperimentCreated={vi.fn()}
        onExperimentChanged={vi.fn()}
        onExperimentDeleted={vi.fn()}
      />,
    );

    expect(summaryHtml).toContain('Full OIDC Flow');
    expect(summaryHtml).toContain('History');
    expect(summaryHtml).toContain('Step Timeline');
    expect(summaryHtml).toContain('Step Inspector');
    expect(summaryHtml).toContain('Start First Run');
    expect(summaryHtml).toContain('Edit Pipeline');
    expect(summaryHtml).toContain('Experiment actions');
    expect(summaryHtml).not.toContain('Run Again');
    expect(summaryHtml).not.toContain('Save Changes');

    const editHtml = renderToStaticMarkup(
      <ExperimentWorkspacePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={experiment}
        runs={[]}
        selectedRun={null}
        selectedStepId={null}
        initialMode="edit"
        onSelectRun={vi.fn()}
        onSelectStep={vi.fn()}
        onRunsChanged={vi.fn()}
        onExperimentCreated={vi.fn()}
        onExperimentChanged={vi.fn()}
        onExperimentDeleted={vi.fn()}
      />,
    );

    expect(editHtml).toContain('Full OIDC Flow');
    expect(editHtml).toContain('Editing');
    expect(editHtml).toContain('Cancel');
    expect(editHtml).toContain('Save &amp; Run');
    expect(editHtml).toContain('Step Pipeline');
    expect(editHtml).toContain('Add Step');
    expect(editHtml).toContain('PKCE S256 · openid profile email offline_access');
    expect(editHtml).toContain('code: from context · verifier: from context');
    expect(editHtml).toContain('GET · token: from context');
    expect(editHtml).toContain('refresh_token: from context');
    // Starter Templates and Wave 3 placeholders are completely removed from Builder
    expect(editHtml).not.toContain('Starter Templates');
    expect(editHtml).not.toContain('data-slot');
    expect(editHtml).not.toContain('Run Context / Latest Tokens');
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

  it('hands off Create & Run immediately after createExperiment without awaiting startRun', async () => {
    const steps = applyStarterTemplate('auth_code_pkce', {
      defaultScopes: SAMPLE_CLIENT.defaultScopes,
    });
    const createdExperiment: Experiment = {
      schemaVersion: 1,
      id: '33333333-3333-4333-8333-333333333333',
      clientId: SAMPLE_CLIENT.id,
      name: 'Created Flow',
      description: '',
      defaultExecutionMode: 'auto',
      steps,
      createdAt: NOW,
      updatedAt: NOW,
    };

    const callOrder: string[] = [];
    const persistDraft = vi.fn(async (targetSteps) => {
      callOrder.push('persist');
      const authStep = targetSteps[0];
      expect(authStep?.type).toBe('authorize');
      if (authStep?.type === 'authorize') {
        expect(authStep.config.openMode).toBe('system_browser');
      }
      return createdExperiment;
    });
    const onExperimentCreated = vi.fn((_exp, _opts) => {
      callOrder.push('created');
    });
    const onBeforeStartRun = vi.fn();
    const startRun = vi.fn();
    const onRunStarted = vi.fn();
    const onRunsChanged = vi.fn();

    const result = await executeExperimentLaunch({
      isCreateMode: true,
      existingExperiment: null,
      steps,
      launchKind: 'browser',
      needsPersist: () => true,
      persistDraft,
      onExperimentCreated,
      onBeforeStartRun,
      startRun,
      onRunStarted,
      onRunsChanged,
    });

    expect(result).toEqual({ handedOff: true, experiment: createdExperiment });
    expect(callOrder).toEqual(['persist', 'created']);
    expect(onExperimentCreated).toHaveBeenCalledWith(createdExperiment, {
      autoLaunchKind: 'browser',
    });
    expect(onBeforeStartRun).not.toHaveBeenCalled();
    expect(startRun).not.toHaveBeenCalled();
    expect(onRunStarted).not.toHaveBeenCalled();
    expect(onRunsChanged).not.toHaveBeenCalled();
  });

  it('switches to Summary before awaiting startRun and propagates startRun errors cleanly', async () => {
    const steps = applyStarterTemplate('auth_code_pkce', {
      defaultScopes: SAMPLE_CLIENT.defaultScopes,
    });
    const experiment: Experiment = {
      schemaVersion: 1,
      id: '44444444-4444-4444-8444-444444444444',
      clientId: SAMPLE_CLIENT.id,
      name: 'Saved Flow',
      description: '',
      defaultExecutionMode: 'auto',
      steps,
      createdAt: NOW,
      updatedAt: NOW,
    };

    const callOrder: string[] = [];
    let rejectStart!: (err: Error) => void;
    const pendingStart = new Promise<Run>((_resolve, reject) => {
      rejectStart = reject;
    });

    const onBeforeStartRun = vi.fn(() => {
      callOrder.push('before_start');
    });
    const startRun = vi.fn(() => {
      callOrder.push('start_called');
      return pendingStart;
    });
    const onExperimentCreated = vi.fn();
    const onRunStarted = vi.fn();
    const onRunsChanged = vi.fn();

    const launchPromise = executeExperimentLaunch({
      isCreateMode: false,
      existingExperiment: experiment,
      steps,
      launchKind: 'browser',
      needsPersist: () => false,
      persistDraft: vi.fn(),
      onExperimentCreated,
      onBeforeStartRun,
      startRun,
      onRunStarted,
      onRunsChanged,
    });

    await Promise.resolve();
    expect(callOrder).toEqual(['before_start', 'start_called']);
    expect(onExperimentCreated).not.toHaveBeenCalled();

    rejectStart(new Error('Callback port busy'));
    await expect(launchPromise).rejects.toThrow('Callback port busy');
    expect(onRunStarted).not.toHaveBeenCalled();
    expect(onRunsChanged).not.toHaveBeenCalled();
    expect(onExperimentCreated).not.toHaveBeenCalled();
  });
});
