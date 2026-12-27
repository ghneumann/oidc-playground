import { z } from 'zod';
import { httpUrlSchema, isoTimestampSchema, schemaVersionSchema, uuidSchema } from './common.js';

export const ENDPOINT_KEYS = [
  'authorization_endpoint',
  'token_endpoint',
  'userinfo_endpoint',
  'jwks_uri',
  'introspection_endpoint',
  'revocation_endpoint',
  'end_session_endpoint',
] as const;

export const endpointKeySchema = z.enum(ENDPOINT_KEYS);
export type EndpointKey = z.infer<typeof endpointKeySchema>;

export const endpointsOverrideSchema = z
  .object({
    authorization_endpoint: httpUrlSchema.optional(),
    token_endpoint: httpUrlSchema.optional(),
    userinfo_endpoint: httpUrlSchema.optional(),
    jwks_uri: httpUrlSchema.optional(),
    introspection_endpoint: httpUrlSchema.optional(),
    revocation_endpoint: httpUrlSchema.optional(),
    end_session_endpoint: httpUrlSchema.optional(),
  })
  .strict();
export type EndpointsOverride = z.infer<typeof endpointsOverrideSchema>;

export const oidcDiscoveryDocumentSchema = z
  .object({
    issuer: z.string().optional(),
    authorization_endpoint: z.string().optional(),
    token_endpoint: z.string().optional(),
    userinfo_endpoint: z.string().optional(),
    jwks_uri: z.string().optional(),
    introspection_endpoint: z.string().optional(),
    revocation_endpoint: z.string().optional(),
    end_session_endpoint: z.string().optional(),
  })
  .passthrough();
export type OidcDiscoveryDocument = z.infer<typeof oidcDiscoveryDocumentSchema>;

export const jwkSchema = z
  .object({
    kty: z.string().min(1),
    kid: z.string().optional(),
    use: z.string().optional(),
    alg: z.string().optional(),
  })
  .passthrough();
export type Jwk = z.infer<typeof jwkSchema>;

export const jwksDocumentSchema = z
  .object({
    keys: z.array(jwkSchema),
  })
  .passthrough();
export type JwksDocument = z.infer<typeof jwksDocumentSchema>;

export const endpointSourceSchema = z.enum(['discovered', 'overridden', 'missing']);
export type EndpointSource = z.infer<typeof endpointSourceSchema>;

export const resolvedEndpointSchema = z.object({
  url: z.string().nullable(),
  source: endpointSourceSchema,
});
export type ResolvedEndpoint = z.infer<typeof resolvedEndpointSchema>;

export const effectiveEndpointsSchema = z.object({
  authorization_endpoint: resolvedEndpointSchema,
  token_endpoint: resolvedEndpointSchema,
  userinfo_endpoint: resolvedEndpointSchema,
  jwks_uri: resolvedEndpointSchema,
  introspection_endpoint: resolvedEndpointSchema,
  revocation_endpoint: resolvedEndpointSchema,
  end_session_endpoint: resolvedEndpointSchema,
});
export type EffectiveEndpoints = z.infer<typeof effectiveEndpointsSchema>;

export const serverSchema = z.object({
  schemaVersion: schemaVersionSchema,
  id: uuidSchema,
  name: z.string().min(1),
  issuerUrl: httpUrlSchema,
  discoveryJson: oidcDiscoveryDocumentSchema.nullable(),
  discoveryFetchedAt: isoTimestampSchema.nullable(),
  endpointsOverride: endpointsOverrideSchema,
  jwksJson: jwksDocumentSchema.nullable(),
  jwksFetchedAt: isoTimestampSchema.nullable(),
  allowInsecureTls: z.boolean().default(false),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});
export type Server = z.infer<typeof serverSchema>;

export const serverCreateInputSchema = z
  .object({
    name: z.string().min(1),
    issuerUrl: httpUrlSchema,
    discoveryJson: oidcDiscoveryDocumentSchema.nullable().optional(),
    discoveryFetchedAt: isoTimestampSchema.nullable().optional(),
    endpointsOverride: endpointsOverrideSchema.default({}),
    allowInsecureTls: z.boolean().default(false),
  })
  .strict();
export type ServerCreateInput = z.input<typeof serverCreateInputSchema>;

export const serverPreviewDiscoveryInputSchema = z
  .object({
    issuerUrl: httpUrlSchema,
    allowInsecureTls: z.boolean().default(false),
  })
  .strict();
export type ServerPreviewDiscoveryInput = z.input<typeof serverPreviewDiscoveryInputSchema>;

export const serverPreviewDiscoveryResultSchema = z
  .object({
    discoveryUrl: httpUrlSchema,
    document: oidcDiscoveryDocumentSchema,
    fetchedAt: isoTimestampSchema,
  })
  .strict();
export type ServerPreviewDiscoveryResult = z.infer<typeof serverPreviewDiscoveryResultSchema>;

export const serverUpdatedEventSchema = z
  .object({
    server: serverSchema,
  })
  .strict();
export type ServerUpdatedEvent = z.infer<typeof serverUpdatedEventSchema>;

export const serverUpdateInputSchema = z
  .object({
    name: z.string().min(1).optional(),
    issuerUrl: httpUrlSchema.optional(),
    discoveryJson: oidcDiscoveryDocumentSchema.nullable().optional(),
    discoveryFetchedAt: isoTimestampSchema.nullable().optional(),
    endpointsOverride: endpointsOverrideSchema.optional(),
    jwksJson: jwksDocumentSchema.nullable().optional(),
    jwksFetchedAt: isoTimestampSchema.nullable().optional(),
    allowInsecureTls: z.boolean().optional(),
  })
  .strict();
export type ServerUpdateInput = z.infer<typeof serverUpdateInputSchema>;

export function resolveEffectiveEndpoints(
  server: Pick<Server, 'discoveryJson' | 'endpointsOverride'>,
): EffectiveEndpoints {
  const resolveOne = (key: EndpointKey): ResolvedEndpoint => {
    const override = server.endpointsOverride[key];
    if (override) {
      return { url: override, source: 'overridden' };
    }
    const discovered = server.discoveryJson?.[key];
    if (typeof discovered === 'string' && discovered.length > 0) {
      return { url: discovered, source: 'discovered' };
    }
    return { url: null, source: 'missing' };
  };

  return {
    authorization_endpoint: resolveOne('authorization_endpoint'),
    token_endpoint: resolveOne('token_endpoint'),
    userinfo_endpoint: resolveOne('userinfo_endpoint'),
    jwks_uri: resolveOne('jwks_uri'),
    introspection_endpoint: resolveOne('introspection_endpoint'),
    revocation_endpoint: resolveOne('revocation_endpoint'),
    end_session_endpoint: resolveOne('end_session_endpoint'),
  };
}
