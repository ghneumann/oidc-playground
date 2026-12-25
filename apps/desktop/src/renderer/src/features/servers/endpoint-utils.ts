import {
  ENDPOINT_KEYS,
  type EndpointKey,
  type EndpointSource,
  type EndpointsOverride,
  type OidcDiscoveryDocument,
  httpUrlSchema,
  resolveEffectiveEndpoints,
} from '@oidc-playground/shared';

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
