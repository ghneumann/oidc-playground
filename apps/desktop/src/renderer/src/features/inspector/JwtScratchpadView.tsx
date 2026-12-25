import type { Server } from '@oidc-playground/shared';
import { KeySquare } from 'lucide-react';
import { EmptyState } from '../../components/EmptyState.js';

export interface JwtScratchpadViewProps {
  servers: Server[];
}

export function JwtScratchpadView({ servers }: JwtScratchpadViewProps) {
  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-5 flex items-center gap-2.5 border-b border-slate-800 pb-4">
        <KeySquare className="h-5 w-5 text-sky-400" aria-hidden="true" />
        <div>
          <h1 className="text-lg font-semibold text-slate-100">JWT Scratchpad</h1>
          <p className="text-xs text-slate-400">
            Decode arbitrary JWTs and verify signatures against configured Server JWKS.
          </p>
        </div>
      </div>

      <EmptyState
        icon={<KeySquare className="h-5 w-5 text-sky-400" aria-hidden="true" />}
        title="JWT Scratchpad mounts here (Issue #10)"
        description={`Standalone JWT paste/decode, signature verification against JWKS (${servers.length} configured ${servers.length === 1 ? 'server' : 'servers'}), and claim validation checklist will be implemented in Issue #10.`}
      />
    </div>
  );
}
