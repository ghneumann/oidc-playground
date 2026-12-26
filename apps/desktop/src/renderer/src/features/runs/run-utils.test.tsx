import type { ClientDTO, Experiment, Run, RunSummary, Server } from '@oidc-playground/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { RUN_CONTEXT_TARGET } from '../inspector/step-inspector-utils.js';
import { RunStepDialog } from './RunStepDialog.js';
import { RunTimelinePanel } from './RunTimelinePanel.js';
import {
  buildAdHocStepInput,
  buildPendingStepPatch,
  createDefaultAdHocDraft,
  formatDurationMs,
  formatRelativeRunTime,
  formatRunStepProgress,
  getDefaultSelectedTarget,
  getNextRunHydrationState,
  getRunExecutionCapabilities,
  getRunPriorSteps,
  resolveWaitingAuthorizeUrl,
  shouldSkipRunFetch,
} from './run-utils.js';

const NOW = '2026-01-01T00:00:00.000Z';
const LATER = '2026-01-01T00:00:01.250Z';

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
  defaultScopes: 'openid profile email',
  clientSecretStorage: 'none',
  hasClientSecret: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const SAMPLE_EXPERIMENT: Experiment = {
  schemaVersion: 1,
  id: '33333333-3333-4333-8333-333333333333',
  clientId: SAMPLE_CLIENT.id,
  name: 'Auth Code + PKCE',
  description: 'Test experiment',
  defaultExecutionMode: 'step_by_step',
  steps: [],
  createdAt: NOW,
  updatedAt: NOW,
};

function makeSampleRun(overrides: Partial<Run> = {}): Run {
  return {
    schemaVersion: 1,
    id: '44444444-4444-4444-8444-444444444444',
    experimentId: SAMPLE_EXPERIMENT.id,
    clientId: SAMPLE_CLIENT.id,
    serverId: SAMPLE_SERVER.id,
    executionMode: 'step_by_step',
    status: 'paused',
    context: {
      idToken: 'header.payload.sig',
      accessToken: 'at-123',
      stepOutputs: {},
    },
    steps: [
      {
        id: '55555555-5555-4555-8555-555555555555',
        experimentStepId: '66666666-6666-4666-8666-666666666666',
        origin: 'template',
        position: 0,
        name: 'Authorize (PKCE)',
        type: 'authorize',
        enabled: true,
        continueOnError: false,
        configSnapshot: {
          scopes: 'openid profile',
          pkceMode: 'S256',
          extraAuthParams: {},
          openMode: 'copy_url',
        },
        status: 'succeeded',
        inputsResolved: {},
        outputs: { code: 'auth-code-123', stateMatched: true },
        errorMessage: null,
        traceIds: [],
        startedAt: NOW,
        completedAt: LATER,
      },
      {
        id: '77777777-7777-4777-8777-777777777777',
        experimentStepId: null,
        origin: 'ad_hoc',
        position: 1,
        name: 'Token Exchange (Ad-hoc)',
        type: 'token_exchange',
        enabled: true,
        continueOnError: false,
        configSnapshot: {
          code: { mode: 'from_context', fromStepId: '55555555-5555-4555-8555-555555555555' },
          codeVerifier: { mode: 'from_context' },
          extraTokenParams: {},
        },
        status: 'pending',
        inputsResolved: null,
        outputs: null,
        errorMessage: null,
        traceIds: [],
        startedAt: null,
        completedAt: null,
      },
    ],
    traces: [],
    startedAt: NOW,
    completedAt: null,
    ...overrides,
  };
}

describe('run-utils', () => {
  it('formats durations cleanly in ms and seconds', () => {
    expect(formatDurationMs(null, NOW)).toBeNull();
    expect(formatDurationMs(NOW, '2026-01-01T00:00:00.045Z')).toBe('45ms');
    expect(formatDurationMs(NOW, LATER)).toBe('1.25s');
  });

  it('formats relative run timestamps and step progress counters', () => {
    const baseMs = Date.parse('2026-01-10T12:00:00.000Z');
    expect(formatRelativeRunTime('2026-01-10T11:59:35.000Z', baseMs)).toBe('Just now');
    expect(formatRelativeRunTime('2026-01-10T11:55:00.000Z', baseMs)).toBe('5m ago');
    expect(formatRelativeRunTime('2026-01-10T09:00:00.000Z', baseMs)).toBe('3h ago');
    expect(formatRelativeRunTime('2026-01-09T10:00:00.000Z', baseMs)).toBe('Yesterday');
    expect(formatRelativeRunTime('2026-01-06T12:00:00.000Z', baseMs)).toBe('4d ago');
    expect(formatRelativeRunTime('2025-12-20T12:00:00.000Z', baseMs)).toBe('2025-12-20');

    const pausedRun = makeSampleRun({ status: 'paused' });
    const summary: RunSummary = {
      id: pausedRun.id,
      experimentId: pausedRun.experimentId,
      clientId: pausedRun.clientId,
      serverId: pausedRun.serverId,
      status: pausedRun.status,
      executionMode: pausedRun.executionMode,
      stepCount: pausedRun.steps.length,
      startedAt: pausedRun.startedAt,
      completedAt: pausedRun.completedAt,
    };
    expect(formatRunStepProgress(summary, pausedRun)).toBe('1/2');
    expect(formatRunStepProgress({ ...summary, status: 'completed', stepCount: 4 }, null)).toBe(
      '4/4',
    );
    expect(formatRunStepProgress({ ...summary, status: 'pending', stepCount: 3 }, null)).toBe(
      '0/3',
    );
    expect(formatRunStepProgress({ ...summary, status: 'failed', stepCount: 3 }, null)).toBe(
      '3 steps',
    );
  });

  it('selects active step, first step, or Run Context as default inspector target', () => {
    expect(getDefaultSelectedTarget(null)).toBeNull();
    expect(getDefaultSelectedTarget(makeSampleRun({ steps: [] }))).toBe(RUN_CONTEXT_TARGET);

    const paused = makeSampleRun();
    expect(getDefaultSelectedTarget(paused)).toBe('55555555-5555-4555-8555-555555555555');

    const secondStep = paused.steps[1];
    const firstStep = paused.steps[0];
    if (!firstStep || !secondStep) {
      throw new Error('Expected steps');
    }
    const runningStepTwo = makeSampleRun({
      status: 'running',
      steps: [firstStep, { ...secondStep, status: 'running' }],
    });
    expect(getDefaultSelectedTarget(runningStepTwo)).toBe(secondStep.id);
  });

  it('clears hydratedRunIdRef on run switch so returning to a previously live-hydrated run reloads from disk', () => {
    const runA = makeSampleRun({ id: '44444444-4444-4444-8444-444444444444' });
    const runBId = '88888888-8888-4888-8888-888888888888';

    // 1. Live push hydrates runA and effect consumes it
    let hydrated = getNextRunHydrationState(runA.id, runA);
    expect(hydrated.nextHydratedRunId).toBe(runA.id);
    expect(hydrated.nextSelectedRun).toBe(runA);
    expect(shouldSkipRunFetch(runA.id, hydrated.nextHydratedRunId)).toBe(true);

    // 2. api.startRun resolves for runA again (selectedRunId unchanged -> hydrated stays runA.id)
    hydrated = getNextRunHydrationState(runA.id, runA);
    expect(hydrated.nextHydratedRunId).toBe(runA.id);

    // 3. User switches to runB (no liveRun) -> MUST clear hydratedRunId
    const switchToB = getNextRunHydrationState(runBId);
    expect(switchToB.nextHydratedRunId).toBeNull();
    expect(switchToB.nextSelectedRun).toBeUndefined();
    expect(shouldSkipRunFetch(runBId, switchToB.nextHydratedRunId)).toBe(false);

    // 4. User clicks back to runA -> MUST NOT skip fetch
    const switchBackToA = getNextRunHydrationState(runA.id);
    expect(switchBackToA.nextHydratedRunId).toBeNull();
    expect(shouldSkipRunFetch(runA.id, switchBackToA.nextHydratedRunId)).toBe(false);

    // 5. Clearing selection sets nextSelectedRun to null and clears hydratedRunId
    const cleared = getNextRunHydrationState(null);
    expect(cleared).toEqual({ nextHydratedRunId: null, nextSelectedRun: null });
  });

  it('computes execution capabilities for paused, running, waiting_callback, and completed runs', () => {
    const pausedRun = makeSampleRun({ status: 'paused' });
    expect(getRunExecutionCapabilities(pausedRun)).toEqual({
      isActivelyExecuting: false,
      hasPendingSteps: true,
      canStepNext: true,
      canContinue: true,
      canPause: false,
      canAppendStep: true,
    });

    const runningRun = makeSampleRun({ status: 'running' });
    expect(getRunExecutionCapabilities(runningRun)).toEqual({
      isActivelyExecuting: true,
      hasPendingSteps: true,
      canStepNext: false,
      canContinue: false,
      canPause: true,
      canAppendStep: false,
    });

    const waitingRun = makeSampleRun({ status: 'waiting_callback' });
    expect(getRunExecutionCapabilities(waitingRun)).toEqual({
      isActivelyExecuting: true,
      hasPendingSteps: true,
      canStepNext: false,
      canContinue: false,
      canPause: true,
      canAppendStep: false,
    });

    const baseStep = makeSampleRun().steps[0];
    if (!baseStep) {
      throw new Error('Expected sample step');
    }
    const completedRun = makeSampleRun({
      status: 'completed',
      steps: [baseStep],
      completedAt: LATER,
    });
    expect(getRunExecutionCapabilities(completedRun)).toEqual({
      isActivelyExecuting: false,
      hasPendingSteps: false,
      canStepNext: false,
      canContinue: false,
      canPause: false,
      canAppendStep: true,
    });
  });

  it('builds validated ad-hoc step inputs and pending step patches', () => {
    const adHoc = buildAdHocStepInput({
      type: 'token_refresh',
      name: '  Rotate Refresh Token  ',
      enabled: true,
      continueOnError: true,
      config: {
        refreshToken: {
          mode: 'from_context',
          fromStepId: '55555555-5555-4555-8555-555555555555',
        },
        scope: '  ',
        extraTokenParams: {},
      },
    });
    expect(adHoc.name).toBe('Rotate Refresh Token');
    expect(adHoc.continueOnError).toBe(true);
    expect(adHoc.type).toBe('token_refresh');
    if (adHoc.type === 'token_refresh') {
      expect(adHoc.config).toBeDefined();
      expect('scope' in (adHoc.config ?? {})).toBe(false);
    }

    const patch = buildPendingStepPatch('token_exchange', {
      name: 'Updated Exchange',
      enabled: false,
      continueOnError: true,
      config: {
        code: { mode: 'literal', value: 'bad-code' },
        codeVerifier: { mode: 'omit' },
        redirectUriOverride: '',
        extraTokenParams: {},
      },
    });
    expect(patch.type).toBe('token_exchange');
    expect(patch.enabled).toBe(false);
    expect(() =>
      buildAdHocStepInput({
        type: 'userinfo',
        name: '   ',
        enabled: true,
        continueOnError: false,
        config: { method: 'GET', accessToken: { mode: 'from_context' } },
      }),
    ).toThrow('non-empty name');
  });

  it('resolves waiting authorize URL and runStepId prior references', () => {
    const baseStep = makeSampleRun().steps[0];
    if (!baseStep) {
      throw new Error('Expected sample step');
    }
    const waitingRun = makeSampleRun({
      status: 'waiting_callback',
      steps: [
        {
          ...baseStep,
          status: 'waiting_callback',
          outputs: { authorizeUrl: 'http://127.0.0.1:4900/authorize?state=abc' },
        },
      ],
    });
    expect(resolveWaitingAuthorizeUrl(waitingRun, null)).toBe(
      'http://127.0.0.1:4900/authorize?state=abc',
    );
    expect(
      resolveWaitingAuthorizeUrl(waitingRun, 'http://127.0.0.1:4900/authorize?state=live'),
    ).toBe('http://127.0.0.1:4900/authorize?state=live');

    const prior = getRunPriorSteps(makeSampleRun().steps, 1);
    expect(prior).toHaveLength(1);
    expect(prior[0]?.id).toBe('55555555-5555-4555-8555-555555555555');
  });
});

describe('RunTimelinePanel 3-Column Master-Detail SSR rendering', () => {
  it('renders Run History, waiting_callback banner, and contextual Authorize inspector together', () => {
    const baseStep = makeSampleRun().steps[0];
    if (!baseStep) {
      throw new Error('Expected sample step');
    }
    const waitingRun = makeSampleRun({
      status: 'waiting_callback',
      steps: [
        {
          ...baseStep,
          status: 'waiting_callback',
          outputs: { authorizeUrl: 'http://127.0.0.1:4900/authorize?client_id=demo-client' },
        },
      ],
    });

    const summary: RunSummary = {
      id: waitingRun.id,
      experimentId: waitingRun.experimentId,
      clientId: waitingRun.clientId,
      serverId: waitingRun.serverId,
      status: waitingRun.status,
      executionMode: waitingRun.executionMode,
      stepCount: waitingRun.steps.length,
      startedAt: waitingRun.startedAt,
      completedAt: waitingRun.completedAt,
    };

    const html = renderToStaticMarkup(
      <RunTimelinePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={SAMPLE_EXPERIMENT}
        runs={[summary]}
        selectedRun={waitingRun}
        selectedStepId={waitingRun.steps[0]?.id ?? null}
        onSelectRun={vi.fn()}
        onSelectStep={vi.fn()}
        onRunsChanged={vi.fn()}
        onRunAgain={vi.fn()}
      />,
    );

    // Col 1: Run History
    expect(html).toContain('History');
    expect(html).not.toContain('Run Again');
    // Col 2: Waiting callback banner + Run Context item
    expect(html).toContain('Waiting for Callback');
    expect(html).toContain('http://127.0.0.1:4900/authorize?client_id=demo-client');
    expect(html).toContain('Copy URL');
    expect(html).toContain('Open Browser');
    expect(html).toContain('Pause');
    expect(html).not.toContain('>Cancel<');
    expect(html).not.toContain('>Stop<');
    expect(html).toContain('Run Context / Latest Tokens');
    // Col 3: Contextual authorize step inspector
    expect(html).toContain('Callback &amp; Params');
    expect(html).toContain('Inputs &amp; Outputs');
  });

  it('renders Pause button in the active running toolbar without Stop or Cancel', () => {
    const sample = makeSampleRun();
    const firstStep = sample.steps[0];
    const secondStep = sample.steps[1];
    if (!firstStep || !secondStep) {
      throw new Error('Expected sample steps');
    }
    const runningRun = makeSampleRun({
      status: 'running',
      steps: [firstStep, { ...secondStep, status: 'running', startedAt: NOW }],
    });

    const runningHtml = renderToStaticMarkup(
      <RunTimelinePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={SAMPLE_EXPERIMENT}
        runs={[]}
        selectedRun={runningRun}
        selectedStepId={secondStep.id}
        onSelectRun={vi.fn()}
        onSelectStep={vi.fn()}
        onRunsChanged={vi.fn()}
      />,
    );

    expect(runningHtml).toContain('Executing step…');
    expect(runningHtml).toContain('>Pause<');
    expect(runningHtml).not.toContain('>Stop<');
    expect(runningHtml).not.toContain('>Cancel<');
    expect(runningHtml).not.toContain('Next Step');
    expect(runningHtml).not.toContain('Run All');
  });

  it('renders template/ad-hoc badges, pending edit/remove controls, and Add Ad-Hoc Step on paused & completed runs', () => {
    const pausedRun = makeSampleRun({ status: 'paused' });
    const pausedHtml = renderToStaticMarkup(
      <RunTimelinePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={SAMPLE_EXPERIMENT}
        runs={[]}
        selectedRun={pausedRun}
        selectedStepId={pausedRun.steps[1]?.id ?? null}
        onSelectRun={vi.fn()}
        onSelectStep={vi.fn()}
        onRunsChanged={vi.fn()}
      />,
    );

    expect(pausedHtml).toContain('template');
    expect(pausedHtml).toContain('ad-hoc');
    expect(pausedHtml).toContain('1.25s');
    expect(pausedHtml).toContain('Next Step');
    expect(pausedHtml).toContain('Run All');
    expect(pausedHtml).not.toContain('>Pause<');
    expect(pausedHtml).not.toContain('>Stop<');
    expect(pausedHtml).not.toContain('>Cancel<');
    expect(pausedHtml).toContain('Edit pending step Token Exchange (Ad-hoc)');
    expect(pausedHtml).toContain('Remove pending step Token Exchange (Ad-hoc)');
    expect(pausedHtml).not.toContain('Edit pending step Authorize (PKCE)');
    expect(pausedHtml).toContain('Add Ad-Hoc Step');
    // Col 3 shows Token Exchange contextual tabs
    expect(pausedHtml).toContain('Tokens');
    expect(pausedHtml).toContain('HTTP');
    expect(pausedHtml).toContain('Inputs &amp; Outputs');

    const baseStep = makeSampleRun().steps[0];
    if (!baseStep) {
      throw new Error('Expected sample step');
    }
    const completedRun = makeSampleRun({
      status: 'completed',
      steps: [baseStep],
      completedAt: LATER,
    });
    const completedHtml = renderToStaticMarkup(
      <RunTimelinePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={SAMPLE_EXPERIMENT}
        runs={[]}
        selectedRun={completedRun}
        selectedStepId={RUN_CONTEXT_TARGET}
        onSelectRun={vi.fn()}
        onSelectStep={vi.fn()}
        onRunsChanged={vi.fn()}
      />,
    );
    expect(completedHtml).toContain('Add Ad-Hoc Step');
    expect(completedHtml).toContain('aria-haspopup="menu"');
    expect(completedHtml).toContain('Completed');
    expect(completedHtml).toContain('Latest Tokens');
    expect(completedHtml).toContain('Full Context');
  });

  it('renders RunStepDialog for both create (ad-hoc) and edit (pending) modes', () => {
    const run = makeSampleRun({ status: 'paused' });
    const draft = createDefaultAdHocDraft('token_refresh', SAMPLE_CLIENT.defaultScopes);

    const createHtml = renderToStaticMarkup(
      <RunStepDialog
        open
        mode="create"
        runId={run.id}
        type="token_refresh"
        initialDraft={{
          name: draft.name,
          enabled: draft.enabled,
          continueOnError: draft.continueOnError,
          config: draft.config,
        }}
        client={SAMPLE_CLIENT}
        priorSteps={getRunPriorSteps(run.steps)}
        onSubmit={vi.fn(async () => {})}
        onCancel={vi.fn()}
      />,
    );
    expect(createHtml).toContain('Add Ad-Hoc Step · Token Refresh');
    expect(createHtml).toContain('Append Step');
    expect(createHtml).toContain('Continue on error');

    const editHtml = renderToStaticMarkup(
      <RunStepDialog
        open
        mode="edit"
        runId={run.id}
        type="token_exchange"
        initialDraft={{
          name: 'Token Exchange (Ad-hoc)',
          enabled: true,
          continueOnError: false,
          config: {
            code: { mode: 'from_context' },
            codeVerifier: { mode: 'from_context' },
            extraTokenParams: {},
          },
        }}
        client={SAMPLE_CLIENT}
        priorSteps={getRunPriorSteps(run.steps, 1)}
        onSubmit={vi.fn(async () => {})}
        onCancel={vi.fn()}
      />,
    );
    expect(editHtml).toContain('Edit Step · Token Exchange');
    expect(editHtml).toContain('Save Changes');
  });
});
