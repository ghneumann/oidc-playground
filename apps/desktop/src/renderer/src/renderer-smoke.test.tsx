import type { ClientDTO, Experiment, KeychainStatus, Server } from '@oidc-playground/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { ConfirmModal } from './components/ConfirmModal.js';
import { EmptyState } from './components/EmptyState.js';
import { JsonViewer } from './components/JsonViewer.js';
import { StatusBadge } from './components/StatusBadge.js';
import { ClientEditor, shouldResetClientDraft } from './features/clients/index.js';
import { ExperimentWorkspacePanel } from './features/experiments/index.js';
import { JwtScratchpadView, RunInspectorPanel } from './features/inspector/index.js';
import { RunTimelinePanel } from './features/runs/index.js';
import { ServerEditor } from './features/servers/index.js';
import { SettingsView } from './features/settings/index.js';
import { ServerSelectorDialog, WorkspaceSidebar } from './features/workspace/index.js';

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
    expect(html).toContain('Switch active server');
    expect(html).toContain('JWT Scratchpad');
    expect(html).toContain('Settings / Export-Import');
    expect(html).toContain('Collapse sidebar');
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

  it('renders WorkspaceSidebar with active server switcher, 2-level tree, and ServerSelectorDialog', () => {
    const expandedHtml = renderToStaticMarkup(
      <WorkspaceSidebar
        servers={[SAMPLE_SERVER]}
        clients={[SAMPLE_CLIENT]}
        experiments={[SAMPLE_EXPERIMENT]}
        activeView="server"
        selectedServerId={SAMPLE_SERVER.id}
        selectedClientId={null}
        selectedExperimentId={null}
        isCreatingServer={false}
        creatingClientForServerId={null}
        collapsed={false}
        onToggleCollapsed={vi.fn()}
        onOpenServerSelector={vi.fn()}
        onSelectServer={vi.fn()}
        onSelectClient={vi.fn()}
        onSelectExperiment={vi.fn()}
        onStartCreateServer={vi.fn()}
        onStartCreateClient={vi.fn()}
        onStartCreateExperiment={vi.fn()}
        onSelectView={vi.fn()}
      />,
    );
    expect(expandedHtml).toContain('data-collapsed="false"');
    expect(expandedHtml).toContain('Collapse sidebar');
    expect(expandedHtml).toContain('Switch active server');
    expect(expandedHtml).toContain('Overview');
    expect(expandedHtml).toContain('Filter clients and experiments');
    expect(expandedHtml).toContain('Local Mock IdP');
    expect(expandedHtml).toContain('Confidential Client');
    expect(expandedHtml).toContain('Auth Code + PKCE');
    expect(expandedHtml).not.toContain('Keyring Unavailable');

    const selectorHtml = renderToStaticMarkup(
      <ServerSelectorDialog
        open={true}
        servers={[SAMPLE_SERVER]}
        activeServerId={SAMPLE_SERVER.id}
        clientCountsByServerId={{ [SAMPLE_SERVER.id]: 1 }}
        onSelectServer={vi.fn()}
        onStartCreateServer={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(selectorHtml).toContain('<dialog');
    expect(selectorHtml).toContain('Select Server');
    expect(selectorHtml).toContain('Local Mock IdP');
    expect(selectorHtml).toContain('1 client');
    expect(selectorHtml).toContain('New Server');

    const collapsedHtml = renderToStaticMarkup(
      <WorkspaceSidebar
        servers={[SAMPLE_SERVER]}
        clients={[SAMPLE_CLIENT]}
        experiments={[SAMPLE_EXPERIMENT]}
        activeView="experiment"
        selectedServerId={SAMPLE_SERVER.id}
        selectedClientId={SAMPLE_CLIENT.id}
        selectedExperimentId={SAMPLE_EXPERIMENT.id}
        isCreatingServer={false}
        creatingClientForServerId={null}
        collapsed={true}
        onToggleCollapsed={vi.fn()}
        onOpenServerSelector={vi.fn()}
        onSelectServer={vi.fn()}
        onSelectClient={vi.fn()}
        onSelectExperiment={vi.fn()}
        onStartCreateServer={vi.fn()}
        onStartCreateClient={vi.fn()}
        onStartCreateExperiment={vi.fn()}
        onSelectView={vi.fn()}
      />,
    );
    expect(collapsedHtml).toContain('data-collapsed="true"');
    expect(collapsedHtml).toContain('Expand sidebar');
    expect(collapsedHtml).toContain('Switch server (Local Mock IdP)');
    expect(collapsedHtml).toContain('Server Overview');
    expect(collapsedHtml).toContain('Browse clients and experiments');
    expect(collapsedHtml).toContain('JWT Scratchpad');
    expect(collapsedHtml).toContain('Settings / Export-Import');
    expect(collapsedHtml).not.toContain('Expand workspace tree');
  });

  it('renders ServerEditor summary and edit modes cleanly', () => {
    const summaryHtml = renderToStaticMarkup(
      <ServerEditor
        server={SAMPLE_SERVER}
        clients={[SAMPLE_CLIENT]}
        experimentCountsByClientId={{ [SAMPLE_CLIENT.id]: 2 }}
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
        onSelectClient={vi.fn()}
        onStartCreateClient={vi.fn()}
      />,
    );
    expect(summaryHtml).not.toContain('Fetch Discovery');
    expect(summaryHtml).not.toContain('Fetch JWKS');
    expect(summaryHtml).toContain('1 key cached · auto-managed');
    expect(summaryHtml).toContain('Edit');
    expect(summaryHtml).toContain('Server actions');
    expect(summaryHtml).toContain('Confidential Client');
    expect(summaryHtml).toContain('2 experiments');
    expect(summaryHtml).toContain('authorization_endpoint');
    expect(summaryHtml).toContain('Discovered');
    expect(summaryHtml).toContain('Overridden');
    expect(summaryHtml).toContain('http://127.0.0.1:4900/token');
    expect(summaryHtml).toContain('Missing');
    expect(summaryHtml).not.toContain('Save Changes');

    const editHtml = renderToStaticMarkup(
      <ServerEditor
        server={SAMPLE_SERVER}
        initialMode="edit"
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
    expect(editHtml).toContain('Editing');
    expect(editHtml).toContain('Cancel');
    expect(editHtml).toContain('Save Changes');
    expect(editHtml).toContain('Endpoints (Discovery &amp; Overrides)');
    expect(editHtml).toContain('Re-fetch Discovery');
  });

  it('renders ClientEditor summary and edit modes with secret isolation', () => {
    const summaryHtml = renderToStaticMarkup(
      <ClientEditor
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiments={[SAMPLE_EXPERIMENT]}
        keychainStatus={KEYCHAIN_UNAVAILABLE}
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
        onSelectServer={vi.fn()}
        onSelectExperiment={vi.fn()}
        onStartCreateExperiment={vi.fn()}
      />,
    );
    expect(summaryHtml).toContain('Local Mock IdP');
    expect(summaryHtml).toContain('Reveal Secret');
    expect(summaryHtml).toContain('Keychain');
    expect(summaryHtml).toContain('client_secret_basic');
    expect(summaryHtml).toContain('Auth Code + PKCE');
    expect(summaryHtml).toContain('Edit');
    expect(summaryHtml).toContain('Client actions');
    expect(summaryHtml).not.toContain('Save Changes');

    const editHtml = renderToStaticMarkup(
      <ClientEditor
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        initialMode="edit"
        keychainStatus={KEYCHAIN_UNAVAILABLE}
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
    expect(editHtml).toContain('Editing');
    expect(editHtml).toContain('Cancel');
    expect(editHtml).toContain('Save Changes');
    expect(editHtml).toContain('Clear Secret');
    expect(editHtml).toContain('client_secret_basic');
  });

  it('preserves unsaved ClientEditor draft fields when updating the same client in edit mode', () => {
    expect(shouldResetClientDraft('edit', SAMPLE_CLIENT.id, SAMPLE_CLIENT.id)).toBe(false);
    expect(shouldResetClientDraft('summary', SAMPLE_CLIENT.id, SAMPLE_CLIENT.id)).toBe(true);
    expect(shouldResetClientDraft('edit', SAMPLE_CLIENT.id, 'other-client-id')).toBe(true);
    expect(shouldResetClientDraft('edit', SAMPLE_CLIENT.id, null)).toBe(true);
    expect(shouldResetClientDraft('edit', null, SAMPLE_CLIENT.id)).toBe(true);
  });

  it('renders full-page Experiment creation, 3-column Runs, Inspector, and Settings cleanly', () => {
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

    const expCreateHtml = renderToStaticMarkup(
      <ExperimentWorkspacePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={null}
        defaultName="New Experiment"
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
    expect(expCreateHtml).toContain('Auth Code + PKCE');
    expect(expCreateHtml).toContain('Auth Code + PKCE + UserInfo + Refresh');
    expect(expCreateHtml).toContain('Create Experiment');
    expect(expCreateHtml).toContain('Create &amp; Run');

    const expSummaryHtml = renderToStaticMarkup(
      <ExperimentWorkspacePanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        experiment={SAMPLE_EXPERIMENT}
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
    expect(expSummaryHtml).toContain('Auth Code + PKCE');
    expect(expSummaryHtml).toContain('Edit');
    expect(expSummaryHtml).toContain('Experiment actions');
    expect(expSummaryHtml).toContain('Start First Run');
    expect(expSummaryHtml).not.toContain('data-slot');
    expect(expSummaryHtml).not.toContain('Starter Templates');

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
        onRunAgain={vi.fn()}
      />,
    );
    expect(runsHtml).toContain('History');
    expect(runsHtml).toContain('Step Timeline');
    expect(runsHtml).toContain('Step Inspector');
    expect(runsHtml).toContain('Start First Run');
    expect(runsHtml).not.toContain('Run Again');

    const inspectorHtml = renderToStaticMarkup(
      <RunInspectorPanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        run={null}
        selectedStepId={null}
      />,
    );
    expect(inspectorHtml).toContain('Step Inspector');
    expect(inspectorHtml).not.toContain('data-issue');

    const scratchpadHtml = renderToStaticMarkup(<JwtScratchpadView servers={[SAMPLE_SERVER]} />);
    expect(scratchpadHtml).toContain('JWT Scratchpad');
  });
});
