import {
  ENDPOINT_KEYS,
  type EndpointKey,
  type EndpointSource,
  type EndpointsOverride,
  type JwksDocument,
  type OidcDiscoveryDocument,
  type Server,
  httpUrlSchema,
  resolveEffectiveEndpoints,
} from '@oidc-playground/shared';

export const OIDC_DISCOVERY_WELL_KNOWN_PATH = '/.well-known/openid-configuration';

export type ServerViewMode = 'summary' | 'edit';
export type ServerDetailTab = 'endpoints' | 'discovery' | 'jwks';

export interface DiscoveryPreviewState {
  document: OidcDiscoveryDocument;
  fetchedAt: string;
  discoveryUrl: string;
  issuerUrl: string;
}

export interface JwkSummaryRow {
  index: number;
  kid: string | null;
  kty: string;
  alg: string | null;
  use: string | null;
}

export interface EndpointTableRow {
  key: EndpointKey;
  effectiveUrl: string | null;
  source: EndpointSource;
  discoveredUrl: string | null;
  overrideUrl: string;
}

export type EndpointOverrideDraft = Record<EndpointKey, string>;

export function createEmptyEndpointOverrideDraft(): EndpointOverrideDraft {
  return {
    authorization_endpoint: '',
    token_endpoint: '',
    userinfo_endpoint: '',
    jwks_uri: '',
    introspection_endpoint: '',
    revocation_endpoint: '',
    end_session_endpoint: '',
  };
}

export function toEndpointOverrideDraft(
  overrides: EndpointsOverride | undefined,
): EndpointOverrideDraft {
  const draft = createEmptyEndpointOverrideDraft();
  if (!overrides) {
    return draft;
  }
  for (const key of ENDPOINT_KEYS) {
    const val = overrides[key];
    if (typeof val === 'string') {
      draft[key] = val;
    }
  }
  return draft;
}

export function sanitizeEndpointOverrides(draft: EndpointOverrideDraft): {
  overrides: EndpointsOverride;
  errors: Partial<Record<EndpointKey, string>>;
} {
  const overrides: EndpointsOverride = {};
  const errors: Partial<Record<EndpointKey, string>> = {};

  for (const key of ENDPOINT_KEYS) {
    const trimmed = draft[key].trim();
    if (trimmed.length === 0) {
      continue;
    }
    const parsed = httpUrlSchema.safeParse(trimmed);
    if (!parsed.success) {
      errors[key] = parsed.error.issues[0]?.message ?? 'Must be a valid http(s) URL';
    } else {
      overrides[key] = parsed.data;
    }
  }

  return { overrides, errors };
}

export function buildEndpointRows(
  discoveryJson: OidcDiscoveryDocument | null,
  draftOverrides: EndpointOverrideDraft,
): EndpointTableRow[] {
  const previewOverrides: EndpointsOverride = {};
  for (const key of ENDPOINT_KEYS) {
    const trimmed = draftOverrides[key].trim();
    if (trimmed.length > 0) {
      previewOverrides[key] = trimmed;
    }
  }

  const effective = resolveEffectiveEndpoints({
    discoveryJson,
    endpointsOverride: previewOverrides,
  });

  return ENDPOINT_KEYS.map((key) => {
    const rawDiscovered = discoveryJson?.[key];
    const discoveredUrl =
      typeof rawDiscovered === 'string' && rawDiscovered.length > 0 ? rawDiscovered : null;
    return {
      key,
      effectiveUrl: effective[key].url,
      source: effective[key].source,
      discoveredUrl,
      overrideUrl: draftOverrides[key],
    };
  });
}

export function deriveDiscoveryUrlPreview(issuerUrl: string): string | null {
  const trimmed = issuerUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = httpUrlSchema.safeParse(trimmed);
  if (!parsed.success) {
    return null;
  }
  try {
    const url = new URL(parsed.data);
    const trimmedPath = url.pathname.replace(/\/+$/, '');
    const discoveryPath = trimmedPath.endsWith(OIDC_DISCOVERY_WELL_KNOWN_PATH)
      ? trimmedPath
      : `${trimmedPath}${OIDC_DISCOVERY_WELL_KNOWN_PATH}`;
    return `${url.origin}${discoveryPath}`;
  } catch {
    return null;
  }
}

export function isServerEndpointsUnconfigured(
  discoveryJson: OidcDiscoveryDocument | null,
  endpointsOverride: EndpointsOverride,
): boolean {
  const effective = resolveEffectiveEndpoints({ discoveryJson, endpointsOverride });
  return effective.authorization_endpoint.url === null && effective.token_endpoint.url === null;
}

export function hasAnyManualOverride(endpointsOverride: EndpointsOverride | undefined): boolean {
  if (!endpointsOverride) {
    return false;
  }
  return ENDPOINT_KEYS.some((key) => {
    const value = endpointsOverride[key];
    return typeof value === 'string' && value.trim().length > 0;
  });
}

export function shouldResetServerDraft(
  mode: ServerViewMode,
  syncedServerId: string | null,
  nextServerId: string | null,
): boolean {
  return nextServerId !== syncedServerId || mode !== 'edit';
}

export function hasMatchingDiscoveryPreview(
  preview: DiscoveryPreviewState | null,
  draftIssuerUrl: string,
): preview is DiscoveryPreviewState {
  return preview !== null && preview.issuerUrl === draftIssuerUrl.trim();
}

export function getDiscoveryStaleState(params: {
  isCreateMode: boolean;
  savedIssuerUrl: string | null;
  hasSavedDiscovery: boolean;
  draftIssuerUrl: string;
  preview: DiscoveryPreviewState | null;
}): 'none' | 'saved_stale' | 'preview_stale' {
  const trimmedDraft = params.draftIssuerUrl.trim();
  if (params.preview !== null) {
    return params.preview.issuerUrl === trimmedDraft ? 'none' : 'preview_stale';
  }
  if (
    !params.isCreateMode &&
    params.hasSavedDiscovery &&
    params.savedIssuerUrl !== null &&
    trimmedDraft !== params.savedIssuerUrl.trim()
  ) {
    return 'saved_stale';
  }
  return 'none';
}

export function summarizeJwksKeys(jwksJson: JwksDocument | null): JwkSummaryRow[] {
  const keys = jwksJson?.keys ?? [];
  return keys.map((key, index) => ({
    index,
    kid: key.kid ?? null,
    kty: key.kty,
    alg: key.alg ?? null,
    use: key.use ?? null,
  }));
}

export function applyServerUpdatedEvent(servers: Server[], updated: Server): Server[] {
  if (!servers.some((s) => s.id === updated.id)) {
    return servers;
  }
  return servers.map((s) => (s.id === updated.id ? updated : s));
}
