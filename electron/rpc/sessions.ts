import { layerIssueSnapshots } from '../issue-trackers/issue-snapshots';
import { layerTrackerAuthMain } from '../issue-trackers/tracker-auth-main';
import { layerStoreUserData } from '../store/store';
import { Effect, Layer, Stream } from 'effect';
import { SessionRewindRpcs } from '../../src/shared/sessions/rewind.rpc';
import { SessionsRpcs, SessionUsageRpcs } from '../../src/shared/sessions/sessions.rpc';
import { openAgentLog } from '../acp/acpAgentLog';
import { layerAgentLifetimeMain } from '../acp/acpMain';
import { layerAgentsMain } from './agents';
import { layerBrowserMain } from '../browser/browser-main';
import { layerProjectsLive } from '../projects/projects';
import { layerDeleteQueueLive } from '../sessions/delete-queue';
import { AgentCatalog, layerAgentCatalogLive } from '../sessions/session-agent';
import { layerSessionStoreLive } from '../sessions/session-store';
import { layerSessions, Sessions } from '../sessions/sessions';
import { layerSettingsMain } from '../settings/window';
import { logDiagnostic } from './debug-log';
import { layerQuotaServiceMain } from './quota';
import { layerTerminalsLive } from './terminals';

export const layerSessionsLive = layerSessions.pipe(
  Layer.provide(
    Layer.mergeAll(
      // The app's one AcpClient and AgentLifetime (memoized by reference, shared with MainRuntime).
      layerAgentLifetimeMain,
      layerAgentsMain,
      layerDeleteQueueLive,
      layerAgentCatalogLive,
      layerSessionStoreLive,
      layerProjectsLive,
      layerSettingsMain,
      layerBrowserMain,
      layerQuotaServiceMain,
      layerTerminalsLive,
      layerIssueSnapshots.pipe(
        Layer.provide(Layer.mergeAll(layerProjectsLive, layerStoreUserData, layerTrackerAuthMain)),
      ),
    ),
  ),
);

/** Unbound: needs `Sessions` and `AgentCatalog`, so a test Device can serve it over its own Store. */
export const layerSessionsHandlersWith = SessionsRpcs.toLayer({
  'Session.changes': () =>
    Stream.unwrap(Sessions.use((sessions) => Effect.succeed(sessions.changes))),
  'Session.list': ({ projectId }) =>
    Sessions.use((sessions) => sessions.list(projectId)).pipe(
      Effect.tap((listed) => Effect.logInfo(`Session.list ${projectId}: ${listed.length}`)),
      Effect.tapError((error) => Effect.logWarning(`Session.list ${projectId} failed`, error)),
    ),
  'Session.create': ({ projectId, agentId }) =>
    Sessions.use((sessions) => sessions.create(projectId, agentId)).pipe(
      Effect.tap((sessionId) =>
        Effect.logInfo(`Session.create ${projectId}: ${sessionId}`, { agentId }),
      ),
      Effect.tapError((error) => Effect.logWarning(`Session.create ${projectId} failed`, error)),
      logDiagnostic('Session.create'),
    ),
  'Session.setAgent': ({ sessionId, agentId }) =>
    Sessions.use((sessions) => sessions.setAgent(sessionId, agentId)),
  'Session.prompt': ({
    sessionId,
    parts,
    pullRequests,
    issues,
    contexts,
    workflow,
    verificationOf,
  }) =>
    Sessions.use((sessions) =>
      workflow !== undefined || verificationOf !== undefined
        ? sessions.runWorkflow(
            sessionId,
            parts,
            verificationOf,
            workflow,
            pullRequests,
            issues,
            contexts,
          )
        : sessions.prompt(sessionId, parts, undefined, pullRequests, issues, contexts),
    ).pipe(logDiagnostic('Session.prompt')),
  'Session.steer': ({ sessionId, parts, pullRequests, issues, contexts }) =>
    Sessions.use((sessions) => sessions.steer(sessionId, parts, pullRequests, issues, contexts)),
  'Session.enqueue': ({ sessionId, parts, pullRequests, issues, contexts }) =>
    Sessions.use((sessions) => sessions.enqueue(sessionId, parts, pullRequests, issues, contexts)),
  'Session.setQueue': ({ sessionId, queue }) =>
    Sessions.use((sessions) => sessions.setQueue(sessionId, queue)),
  'Session.clearQueue': ({ sessionId }) =>
    Sessions.use((sessions) => sessions.clearQueue(sessionId)),
  'Session.cancel': ({ sessionId }) =>
    Sessions.use((sessions) => sessions.cancel(sessionId)).pipe(logDiagnostic('Session.cancel')),
  'Session.stopAgent': ({ sessionId, force }) =>
    Sessions.use((sessions) => sessions.stopAgent(sessionId, force)),
  'Session.rename': ({ sessionId, title }) =>
    Sessions.use((sessions) => sessions.rename(sessionId, title)),
  'Session.setPinned': ({ sessionId, pinned }) =>
    Sessions.use((sessions) => sessions.setPinned(sessionId, pinned)),
  'Session.retryAgent': ({ sessionId }) =>
    Sessions.use((sessions) => sessions.retryAgent(sessionId)).pipe(
      logDiagnostic('Session.retryAgent'),
    ),
  'Session.loginAgent': ({ sessionId }) =>
    Sessions.use((sessions) => sessions.loginAgent(sessionId)).pipe(
      logDiagnostic('Session.loginAgent'),
    ),
  'Session.openAgentLog': ({ sessionId }) =>
    sessionId === undefined
      ? AgentCatalog.use((catalog) => openAgentLog(catalog.fallbackId))
      : Sessions.use((sessions) => sessions.agentOf(sessionId)).pipe(
          Effect.flatMap(openAgentLog),
          Effect.catch(() => AgentCatalog.use((catalog) => openAgentLog(catalog.fallbackId))),
        ),
  'Session.answerPermission': ({ sessionId, requestId, optionId }) =>
    Sessions.use((sessions) => sessions.answerPermission(sessionId, requestId, optionId)),
  'Session.setOption': (change) => Sessions.use((sessions) => sessions.setOption(change)),
  'Session.clearContext': ({ sessionId }) =>
    Sessions.use((sessions) => sessions.clearContext(sessionId)),
  'Session.compact': ({ sessionId }) => Sessions.use((sessions) => sessions.compact(sessionId)),
  'Session.startEmptyContext': ({ sessionId }) =>
    Sessions.use((sessions) => sessions.startEmptyContext(sessionId)),
  'Session.archive': ({ sessionId }) => Sessions.use((sessions) => sessions.archive(sessionId)),
  'Session.unarchive': ({ sessionId }) => Sessions.use((sessions) => sessions.unarchive(sessionId)),
  'Session.moveToGroup': ({ sessionIds, customGroupId }) =>
    Sessions.use((sessions) => sessions.moveToGroup(sessionIds, customGroupId)),
  'Session.countWorkers': ({ sessionId }) =>
    Sessions.use((sessions) => sessions.countWorkers(sessionId)),
  'Session.delete': ({ sessionId }) => Sessions.use((sessions) => sessions.remove(sessionId)),
  'Session.events': ({ sessionId, afterSeq }) =>
    Stream.unwrap(Sessions.use((sessions) => Effect.succeed(sessions.events(sessionId, afterSeq)))),
  'Session.getComposer': ({ sessionId }) =>
    Sessions.use((sessions) => sessions.getComposer(sessionId)),
  'Session.setComposer': ({ sessionId, draft }) =>
    Sessions.use((sessions) => sessions.setComposer(sessionId, draft)),
  'Session.prepareHandoff': (input) => Sessions.use((sessions) => sessions.prepareHandoff(input)),
  'Session.revalidateHandoff': (input) =>
    Sessions.use((sessions) => sessions.revalidateHandoff(input)),
  'Session.executeHandoff': (input) => Sessions.use((sessions) => sessions.executeHandoff(input)),
  'Session.listHandoffAttempts': ({ sessionId }) =>
    Sessions.use((sessions) => sessions.listHandoffAttempts(sessionId)),
  'Session.workersGraph': ({ sessionId }) =>
    Stream.unwrap(Sessions.use((sessions) => Effect.succeed(sessions.workersGraph(sessionId)))),
  'Session.getStep': ({ sessionId, stepId }) =>
    Sessions.use((sessions) => sessions.getStep(sessionId, stepId)),
});

export const layerSessionsHandlers = layerSessionsHandlersWith.pipe(
  Layer.provide(Layer.mergeAll(layerSessionStoreLive, layerSessionsLive, layerAgentCatalogLive)),
);

export const layerSessionUsageHandlersWith = SessionUsageRpcs.toLayer({
  'Session.usageSummary': ({ sessionId }) =>
    Sessions.use((sessions) => sessions.usageSummary(sessionId)),
  'Session.projectUsageSummary': ({ projectId }) =>
    Sessions.use((sessions) => sessions.projectUsageSummary(projectId)),
});

export const layerSessionUsageHandlers = layerSessionUsageHandlersWith.pipe(
  Layer.provide(layerSessionsLive),
);

export const layerSessionRewindHandlersWith = SessionRewindRpcs.toLayer({
  'Session.listCheckpoints': ({ sessionId }) =>
    Sessions.use((sessions) => sessions.listCheckpoints(sessionId)),
  'Session.prepareRewind': ({ sessionId, turnId }) =>
    Sessions.use((sessions) => sessions.prepareRewind(sessionId, turnId)),
  'Session.rewind': ({ sessionId, turnId, token }) =>
    Sessions.use((sessions) => sessions.rewind(sessionId, turnId, token)),
});

export const layerSessionRewindHandlers = layerSessionRewindHandlersWith.pipe(
  Layer.provide(layerSessionsLive),
);
