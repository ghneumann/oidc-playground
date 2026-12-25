import { startMockOidcServer } from './server.js';

function parsePort(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Invalid port value: ${raw}`);
  }
  return parsed;
}

async function main(): Promise<void> {
  const host = process.env.HOST ?? '127.0.0.1';
  const port = parsePort(process.env.PORT, 4900);
  const autoApprove =
    process.argv.includes('--auto-approve') || process.env.MOCK_OIDC_AUTO_APPROVE === 'true';

  const server = await startMockOidcServer({
    host,
    port,
    autoApprove,
  });

  console.log(`Mock OIDC IdP listening on ${server.issuerUrl}`);
  console.log(`  Discovery: ${server.issuerUrl}/.well-known/openid-configuration`);
  console.log(`  JWKS:      ${server.issuerUrl}/jwks`);
  console.log(`  Authorize: ${server.issuerUrl}/authorize (autoApprove=${String(autoApprove)})`);

  let shuttingDown = false;
  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`\nReceived ${signal}, shutting down Mock OIDC IdP...`);
    await server.close();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

void main().catch((error: unknown) => {
  console.error('Failed to start Mock OIDC IdP:', error);
  process.exit(1);
});
