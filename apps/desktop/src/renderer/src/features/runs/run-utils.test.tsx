import type { ClientDTO, Experiment, Run, RunSummary, Server } from '@oidc-playground/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { RunTimelinePanel } from './RunTimelinePanel.js';
import {
  buildAdHocStepInput,
  buildPendingStepPatch,
  formatDurationMs,
  getRunExecutionCapabilities,
  getRunPriorSteps,
  resolveWaitingAuthorizeUrl,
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
    context: { stepOutputs: {} },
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
        outputs: { code: 'auth-code-123' },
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

  it('computes execution capabilities for paused, waiting_callback, and completed runs', () => {
    const pausedRun = makeSampleRun({ status: 'paused' });
    expect(getRunExecutionCapabilities(pausedRun)).toEqual({
      isActivelyExecuting: false,
      hasPendingSteps: true,
      canStepNext: true,
      canContinue: true,
      canCancel: true,
      canAppendStep: true,
    });

    const waitingRun = makeSampleRun({ status: 'waiting_callback' });
    expect(getRunExecutionCapabilities(waitingRun)).toEqual({
      isActivelyExecuting: true,
      hasPendingSteps: true,
      canStepNext: false,
      canContinue: false,
      canCancel: true,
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
      canCancel: false,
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

describe('RunTimelinePanel SSR rendering', () => {
  it('renders waiting_callback banner with Copy URL, Open in Browser, and Cancel Run', () => {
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
      />,
    );

    expect(html).toContain('Waiting for Loopback Callback');
    expect(html).toContain('http://127.0.0.1:4900/authorize?client_id=demo-client');
    expect(html).toContain('Copy URL');
    expect(html).toContain('Open in Browser');
    expect(html).toContain('Cancel Run');
  });

  it('renders template/ad-hoc badges, pending edit/remove controls, and + Add Step on completed runs', () => {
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
    expect(pausedHtml).toContain('Run Next Step');
    expect(pausedHtml).toContain('Continue Remaining');
    expect(pausedHtml).toContain('Edit pending step Token Exchange (Ad-hoc)');
    expect(pausedHtml).toContain('Remove pending step Token Exchange (Ad-hoc)');
    expect(pausedHtml).not.toContain('Edit pending step Authorize (PKCE)');
    expect(pausedHtml).toContain('+ Add Step');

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
        selectedStepId={null}
        onSelectRun={vi.fn()}
        onSelectStep={vi.fn()}
        onRunsChanged={vi.fn()}
      />,
    );
    expect(completedHtml).toContain('+ Add Step');
    expect(completedHtml).toContain('Completed');
  });
});
