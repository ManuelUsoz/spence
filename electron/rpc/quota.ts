import { Effect, Layer } from 'effect';
import { QuotaRpcs } from '../../src/shared/quota/quota.rpc';
import { Agents } from '../agents/agents';
import { layerMergedPathMain } from '../agents/e2e-agent';
import { layerPathSources } from '../agents/merged-path';
import {
  AntigravityExec,
  layerAntigravityExecLive,
  makeAntigravityQuotaAdapter,
} from '../quota/antigravity';
import {
  CODEX_AGENT_ID,
  CodexCredentialReader,
  CodexHttpTransport,
  layerCodexCredentialReaderLive,
  layerCodexHttpTransportLive,
  makeCodexQuotaAdapter,
} from '../quota/codex';
import { CLAUDE_AGENT_ID, makePlaceholderQuotaAdapter } from '../quota/placeholders';
import { QuotaAdapters } from '../quota/port';
import { layerQuotaService, QuotaService } from '../quota/quota-service';
import { layerSettingsMain } from '../settings/window';
import { layerAgentsMain } from './agents';

const layerQuotaAdaptersLive = Layer.effect(
  QuotaAdapters,
  Effect.gen(function* () {
    const agents = yield* Agents;
    const agyExec = yield* AntigravityExec;
    const codexCredentials = yield* CodexCredentialReader;
    const codexTransport = yield* CodexHttpTransport;
    const isCodexInstalled = agents.list.pipe(
      Effect.map((listed) => listed.some((a) => a.id === CODEX_AGENT_ID && a.installed)),
    );
    return [
      makeAntigravityQuotaAdapter(agyExec),
      makePlaceholderQuotaAdapter(CLAUDE_AGENT_ID, agents),
      makeCodexQuotaAdapter({
        isInstalled: isCodexInstalled,
        credentials: codexCredentials,
        transport: codexTransport,
      }),
    ];
  }),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      layerAgentsMain,
      layerAntigravityExecLive.pipe(
        Layer.provide(layerMergedPathMain),
        Layer.provide(layerPathSources),
        Layer.provide(layerSettingsMain),
      ),
      layerCodexCredentialReaderLive,
      layerCodexHttpTransportLive,
    ),
  ),
);

/** Memoized `QuotaService` shared between RPC handlers, `Sessions` (post-Turn hook), and `MainRuntime`. */
export const layerQuotaServiceMain = layerQuotaService.pipe(Layer.provide(layerQuotaAdaptersLive));

/** Unbound: needs `QuotaService`, so a test Device can serve it over its own adapters. */
export const layerQuotaHandlersWith = QuotaRpcs.toLayer({
  'Quota.snapshot': ({ force }) =>
    QuotaService.use((quota) => quota.snapshot(force !== undefined ? { force } : undefined)),
  'Quota.forAgent': ({ agentId, force }) =>
    QuotaService.use((quota) =>
      quota.forAgent(agentId, force !== undefined ? { force } : undefined),
    ),
});

export const layerQuotaHandlers = layerQuotaHandlersWith.pipe(Layer.provide(layerQuotaServiceMain));
