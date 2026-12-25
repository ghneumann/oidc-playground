import type { ClientDTO, Experiment, KeychainStatus, Server } from '@oidc-playground/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { ConfirmModal } from './components/ConfirmModal.js';
import { EmptyState } from './components/EmptyState.js';
import { JsonViewer } from './components/JsonViewer.js';
import { StatusBadge } from './components/StatusBadge.js';
import { ClientEditor } from './features/clients/index.js';
import { ExperimentWorkspacePanel } from './features/experiments/index.js';
import { JwtScratchpadView, RunInspectorPanel } from './features/inspector/index.js';
import { RunTimelinePanel } from './features/runs/index.js';
import { ServerEditor } from './features/servers/index.js';
import { SettingsView } from './features/settings/index.js';
import { WorkspaceSidebar } from './features/workspace/index.js';

const NOW = '2026-01-01T00:00:00.000Z';

const SAMPLE_SERVER: Server = {
  schemaVersion: 1,
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Local Mock IdP',
  issuerUrl: 'http://127.0.0.1:4900',
  discoveryJson: {
    issuer: 'http://127.0.0.1:4900',
    authorization_endpoint: 'http://127.0.0.1:4900/authorize',
    token_endpoint: 'http://127.0.0.1:4900/token',
  },
  discoveryFetchedAt: NOW,
  endpointsOverride: {
    token_endpoint: 'http://127.0.0.1:4900/override-token',
  },
  jwksJson: { keys: [{ kty: 'RSA', kid: 'key-1', alg: 'RS256' }] },
  jwksFetchedAt: NOW,
  allowInsecureTls: true,
  createdAt: NOW,
  updatedAt: NOW,
};

const SAMPLE_CLIENT: ClientDTO = {
  schemaVersion: 1,
  id: '22222222-2222-4222-8222-222222222222',
  serverId: SAMPLE_SERVER.id,
  name: 'Confidential Client',
  clientId: 'demo-client',
  tokenAuthMethod: 'client_secret_basic',
  redirectUri: 'http://127.0.0.1:4815/callback',
  defaultScopes: 'openid profile email',
  clientSecretStorage: 'keychain',
  hasClientSecret: true,
  createdAt: NOW,
  updatedAt: NOW,
};

const SAMPLE_EXPERIMENT: Experiment = {
  schemaVersion: 1,
  id: '33333333-3333-4333-8333-333333333333',
  clientId: SAMPLE_CLIENT.id,
  name: 'Auth Code + PKCE',
  description: 'Smoke test experiment',
  defaultExecutionMode: 'auto',
  steps: [],
  createdAt: NOW,
  updatedAt: NOW,
};

const KEYCHAIN_UNAVAILABLE: KeychainStatus = {
  available: false,
  backend: 'basic_text',
  warningMessage: 'No OS keyring daemon detected.',
};

describe('renderer UI smoke rendering', () => {
  it('renders App shell without Node or Electron runtime calls', () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain('OIDC Playground');
    expect(html).toContain('JWT Scratchpad');
    expect(html).toContain('Settings / Export-Import');
  });

  it('renders shared UI primitives cleanly', () => {
    const jsonHtml = renderToStaticMarkup(<JsonViewer value={{ issuer: 'https://idp.test' }} />);
    expect(jsonHtml).toContain('issuer');
    expect(jsonHtml).toContain('Copy JSON');

    const badgeHtml = renderToStaticMarkup(<StatusBadge variant="overridden" />);
    expect(badgeHtml).toContain('Overridden');

    const emptyHtml = renderToStaticMarkup(
      <EmptyState title="Nothing selected" description="Pick an item" />,
    );
    expect(emptyHtml).toContain('Nothing selected');

    const closedModalHtml = renderToStaticMarkup(
      <ConfirmModal
        open={false}
        title="Hidden modal"
        description="Should not render"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(closedModalHtml).toBe('');

    const openModalHtml = renderToStaticMarkup(
      <ConfirmModal
        open={true}
        title="Delete server?"
        description="Cascade delete warning"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(openModalHtml).toContain('<dialog');
    expect(openModalHtml).toContain('Delete server?');
  });

  it('renders WorkspaceSidebar with hierarchical tree and keyring status pill', () => {
    const html = renderToStaticMarkup(
      <WorkspaceSidebar
        servers={[SAMPLE_SERVER]}
        clients={[SAMPLE_CLIENT]}
        experiments={[SAMPLE_EXPERIMENT]}
        keychainStatus={KEYCHAIN_UNAVAILABLE}
        activeView="server"
        selectedServerId={SAMPLE_SERVER.id}
        selectedClientId={null}
        selectedExperimentId={null}
        isCreatingServer={false}
        creatingClientForServerId={null}
        busyExperimentClientId={null}
        onSelectServer={vi.fn()}
        onSelectClient={vi.fn()}
        onSelectExperiment={vi.fn()}
        onStartCreateServer={vi.fn()}
        onStartCreateClient={vi.fn()}
        onCreateDefaultExperiment={vi.fn()}
        onSelectView={vi.fn()}
      />,
    );
    expect(html).toContain('Local Mock IdP');
    expect(html).toContain('Confidential Client');
    expect(html).toContain('Auth Code + PKCE');
    expect(html).toContain('Keyring Unavailable');
  });

  it('renders ServerEditor endpoints table and discovery controls', () => {
    const html = renderToStaticMarkup(
      <ServerEditor
        server={SAMPLE_SERVER}
        clientCount={1}
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
    expect(html).toContain('Fetch Discovery');
    expect(html).toContain('Fetch JWKS');
    expect(html).toContain('authorization_endpoint');
    expect(html).toContain('Discovered');
    expect(html).toContain('Overridden');
    expect(html).toContain('Missing');
  });

  it('renders ClientEditor with Reveal Secret control and secret isolation', () => {
    const html = renderToStaticMarkup(
      <ClientEditor
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experimentCount={1}
        keychainStatus={KEYCHAIN_UNAVAILABLE}
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
    expect(html).toContain('Reveal Secret');
    expect(html).toContain('Clear Secret');
    expect(html).toContain('Keychain');
    expect(html).toContain('client_secret_basic');
  });

  it('renders SettingsView and Issue #9/#10 mount slot panels cleanly', () => {
    const settingsHtml = renderToStaticMarkup(
      <SettingsView
        keychainStatus={KEYCHAIN_UNAVAILABLE}
        onRefreshKeychainStatus={vi.fn(async () => undefined)}
        onWorkspaceImported={vi.fn(async () => undefined)}
      />,
    );
    expect(settingsHtml).toContain('Keyring Unavailable');
    expect(settingsHtml).toContain('No OS keyring daemon detected.');
    expect(settingsHtml).toContain('Export JSON');
    expect(settingsHtml).toContain('Import Workspace');

    const expHtml = renderToStaticMarkup(
      <ExperimentWorkspacePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={SAMPLE_EXPERIMENT}
        activeRun={null}
        onSelectRun={vi.fn()}
        onExperimentChanged={vi.fn()}
        onExperimentDeleted={vi.fn()}
      />,
    );
    expect(expHtml).toContain('Auth Code + PKCE');
    expect(expHtml).toContain('Issue #9');

    const runsHtml = renderToStaticMarkup(
      <RunTimelinePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={SAMPLE_EXPERIMENT}
        runs={[]}
        selectedRun={null}
        selectedStepId={null}
        onSelectRun={vi.fn()}
        onSelectStep={vi.fn()}
        onRunsChanged={vi.fn()}
      />,
    );
    expect(runsHtml).toContain('Run Execution &amp; Step Timeline');

    const inspectorHtml = renderToStaticMarkup(
      <RunInspectorPanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        run={null}
        selectedStepId={null}
      />,
    );
    expect(inspectorHtml).toContain('Issue #10');

    const scratchpadHtml = renderToStaticMarkup(<JwtScratchpadView servers={[SAMPLE_SERVER]} />);
    expect(scratchpadHtml).toContain('JWT Scratchpad');
  });
});
