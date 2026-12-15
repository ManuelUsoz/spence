import { IssueTrackersRpcs } from '../../shared/issue-trackers/issue-trackers.rpc';
import { UpdateRpcs } from '../../shared/app-info/update.rpc';
import { DebugBundleRpcs } from '../../shared/app-info/debug-bundle.rpc';
import { Effect, Layer, Stream } from 'effect';
import { RpcClient, RpcTest, type Rpc, type RpcGroup } from 'effect/rpc';
import { AgentsRpcs } from '../../shared/agents/agents.rpc';
import { AppInfoRpcs } from '../../shared/app-info/app-info.rpc';
import { BROWSER_DEFAULT_WIDTH, BrowserRpcs } from '../../shared/browser/browser.rpc';
import { AssetsRpcs } from '../../shared/assets/assets.rpc';
import { DevicesRpcs } from '../../shared/devices/devices.rpc';
import { MessagingRpcs } from '../../shared/messaging/messaging.rpc';
import { RemoteInfoRpcs } from '../../shared/remote/remote.rpc';
import { LinksRpcs } from '../../shared/links/links.rpc';
import { NotificationsRpcs } from '../../shared/notifications/notifications.rpc';
import { ProjectsRpcs } from '../../shared/projects/projects.rpc';
import { PullRequestsRpcs } from '../../shared/pull-requests/pull-requests.rpc';
import { QuotaRpcs } from '../../shared/quota/quota.rpc';
import { DesktopRpcs } from '../../shared/rpc/desktop-rpcs';
import { SessionRewindRpcs } from '../../shared/sessions/rewind.rpc';
import { SessionsRpcs, SessionUsageRpcs } from '../../shared/sessions/sessions.rpc';
import { ExecutionSettingsRpcs, SettingsRpcs } from '../../shared/settings/settings.rpc';
import {
  SourceControlEditorRpcs,
  SourceControlRpcs,
} from '../../shared/source-control/source-control.rpc';
import { WorktreesRpcs } from '../../shared/worktrees/worktrees.rpc';
import { FilesRpcs } from '../../shared/files/files.rpc';
import { FoldersRpcs } from '../../shared/folders/folders.rpc';
import { TerminalsRpcs } from '../../shared/terminals/terminals.rpc';
import { TabsRpcs } from '../../shared/tabs/tabs.rpc';
import { WindowRpcs } from '../../shared/window/window.rpc';
import { layerClientProtocol } from '../../shared/rpc/message-port-protocol';
import { DesktopApi } from './desktop-api';
import type { DesktopBridgeError } from './desktop-error';
import { acquireDesktopPort } from './desktop-port';

/** Production implementation: an RPC client over a fresh port, closed with the scope. */
export const layerDesktop: Layer.Layer<DesktopApi, DesktopBridgeError> = Layer.unwrap(
  Effect.map(acquireDesktopPort, (port) =>
    Layer.effect(DesktopApi, RpcClient.make(DesktopRpcs)).pipe(
      Layer.provide(layerClientProtocol(port)),
    ),
  ),
);

/** AppInfo handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerAppInfoUnused = AppInfoRpcs.toLayer({
  'AppInfo.get': () => Effect.die('AppInfo.get is not served in this test'),
});

/** Agents handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerAgentsUnused = AgentsRpcs.toLayer({
  'Agents.list': () => Effect.die('Agents.list is not served in this test'),
  'Agents.rescan': () => Effect.die('Agents.rescan is not served in this test'),
  'Agents.install': () => Stream.die('Agents.install is not served in this test'),
  'Agents.cancelInstall': () => Effect.die('Agents.cancelInstall is not served in this test'),
  'Agents.installStatus': () => Effect.die('Agents.installStatus is not served in this test'),
  'Agents.openInstallLog': () => Effect.die('Agents.openInstallLog is not served in this test'),
});

/** Projects handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerProjectsUnused = ProjectsRpcs.toLayer({
  'Projects.list': () => Effect.die('Projects.list is not served in this test'),
  'Projects.add': () => Effect.die('Projects.add is not served in this test'),
  'Projects.rename': () => Effect.die('Projects.rename is not served in this test'),
  'Projects.remove': () => Effect.die('Projects.remove is not served in this test'),
  'Projects.locate': () => Effect.die('Projects.locate is not served in this test'),
  'Projects.addFolder': () => Effect.die('Projects.addFolder is not served in this test'),
  'Projects.locateFolder': () => Effect.die('Projects.locateFolder is not served in this test'),
  'Projects.check': () => Effect.die('Projects.check is not served in this test'),
  'Projects.setSettings': () => Effect.die('Projects.setSettings is not served in this test'),
  'Projects.createCustomGroup': () =>
    Effect.die('Projects.createCustomGroup is not served in this test'),
  'Projects.renameCustomGroup': () =>
    Effect.die('Projects.renameCustomGroup is not served in this test'),
  'Projects.deleteCustomGroup': () =>
    Effect.die('Projects.deleteCustomGroup is not served in this test'),
  'Projects.reorderCustomGroups': () =>
    Effect.die('Projects.reorderCustomGroups is not served in this test'),
});

/** Sessions handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerSessionsUnused = SessionsRpcs.toLayer({
  'Session.list': () => Effect.die('Session.list is not served in this test'),
  'Session.changes': () => Stream.die('Session.changes is not served in this test'),
  'Session.create': () => Effect.die('Session.create is not served in this test'),
  'Session.setAgent': () => Effect.die('Session.setAgent is not served in this test'),
  'Session.prompt': () => Effect.die('Session.prompt is not served in this test'),
  'Session.steer': () => Effect.die('Session.steer is not served in this test'),
  'Session.enqueue': () => Effect.die('Session.enqueue is not served in this test'),
  'Session.setQueue': () => Effect.die('Session.setQueue is not served in this test'),
  'Session.clearQueue': () => Effect.die('Session.clearQueue is not served in this test'),
  'Session.openAgentLog': () => Effect.void,
  'Session.retryAgent': () => Effect.void,
  'Session.loginAgent': () => Effect.void,
  'Session.cancel': () => Effect.die('Session.cancel is not served in this test'),
  'Session.stopAgent': () => Effect.die('Session.stopAgent is not served in this test'),
  'Session.rename': () => Effect.die('Session.rename is not served in this test'),
  'Session.moveToGroup': () => Effect.die('Session.moveToGroup is not served in this test'),
  'Session.setPinned': () => Effect.die('Session.setPinned is not served in this test'),
  'Session.setOption': () => Effect.die('Session.setOption is not served in this test'),
  'Session.clearContext': () => Effect.die('Session.clearContext is not served in this test'),
  'Session.compact': () => Effect.die('Session.compact is not served in this test'),
  'Session.startEmptyContext': () =>
    Effect.die('Session.startEmptyContext is not served in this test'),
  'Session.archive': () => Effect.die('Session.archive is not served in this test'),
  'Session.unarchive': () => Effect.die('Session.unarchive is not served in this test'),
  'Session.countWorkers': () => Effect.die('Session.countWorkers is not served in this test'),
  'Session.delete': () => Effect.die('Session.delete is not served in this test'),
  'Session.answerPermission': () =>
    Effect.die('Session.answerPermission is not served in this test'),
  'Session.events': () => Stream.die('Session.events is not served in this test'),
  'Session.getComposer': () => Effect.die('Session.getComposer is not served in this test'),
  'Session.setComposer': () => Effect.die('Session.setComposer is not served in this test'),
  'Session.prepareHandoff': () => Effect.die('Session.prepareHandoff is not served in this test'),
  'Session.revalidateHandoff': () =>
    Effect.die('Session.revalidateHandoff is not served in this test'),
  'Session.executeHandoff': () => Effect.die('Session.executeHandoff is not served in this test'),
  'Session.listHandoffAttempts': () =>
    Effect.die('Session.listHandoffAttempts is not served in this test'),
  'Session.workersGraph': () => Stream.die('Session.workersGraph is not served in this test'),
  'Session.getStep': () => Effect.die('Session.getStep is not served in this test'),
});

/** Cumulative Usage handlers with empty defaults for tests that do not exercise Usage rollups. */
export const layerSessionUsageUnused = SessionUsageRpcs.toLayer({
  'Session.usageSummary': ({ sessionId }) =>
    Effect.succeed({
      sessionId,
      own: {
        turns: 0,
        durationMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        thoughtTokens: 0,
        totalTokens: 0,
        costs: [],
      },
      workers: {
        turns: 0,
        durationMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        thoughtTokens: 0,
        totalTokens: 0,
        costs: [],
      },
      workerCount: 0,
      total: {
        turns: 0,
        durationMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        thoughtTokens: 0,
        totalTokens: 0,
        costs: [],
      },
    }),
  'Session.projectUsageSummary': () => Effect.succeed([]),
});

/** Rewind handlers that die (except `listCheckpoints`, which every Session view reads). */
export const layerSessionRewindUnused = SessionRewindRpcs.toLayer({
  'Session.listCheckpoints': () => Effect.succeed([]),
  'Session.prepareRewind': () => Effect.die('Session.prepareRewind is not served in this test'),
  'Session.rewind': () => Effect.die('Session.rewind is not served in this test'),
});

/** Links handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerLinksUnused = LinksRpcs.toLayer({
  'Links.openExternal': () => Effect.die('Links.openExternal is not served in this test'),
});

/** Settings handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerSettingsUnused = SettingsRpcs.toLayer({
  'Settings.get': () => Effect.die('Settings.get is not served in this test'),
  'Settings.update': () => Effect.die('Settings.update is not served in this test'),
});

/** Execution Settings handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerExecutionSettingsUnused = ExecutionSettingsRpcs.toLayer({
  'ExecutionSettings.get': () => Effect.die('ExecutionSettings.get is not served in this test'),
  'ExecutionSettings.update': () =>
    Effect.die('ExecutionSettings.update is not served in this test'),
});

/** Folders handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerFoldersUnused = FoldersRpcs.toLayer({
  'Folders.browse': () => Effect.die('Folders.browse is not served in this test'),
});

/** Tabs handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerTabsUnused = TabsRpcs.toLayer({
  'Tabs.restore': () => Effect.die('Tabs.restore is not served in this test'),
  'Tabs.update': () => Effect.die('Tabs.update is not served in this test'),
  'Tabs.setVisibility': () => Effect.void,
  'Tabs.activations': () => Stream.die('Tabs.activations is not served in this test'),
});

/** SourceControl handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerSourceControlUnused = SourceControlRpcs.toLayer({
  // Every Session view reads the changes for its composer, so this answers 'not a Git folder' instead of dying.
  'SourceControl.changes': () =>
    Effect.succeed({ _tag: 'Unavailable', reason: 'NonGit', detail: 'not served in this test' }),
  'SourceControl.diff': () => Effect.die('SourceControl.diff is not served in this test'),
  'SourceControl.commits': () => Effect.die('SourceControl.commits is not served in this test'),
  'SourceControl.commit': () => Effect.die('SourceControl.commit is not served in this test'),
  'SourceControl.prepareDiscard': () =>
    Effect.die('SourceControl.prepareDiscard is not served in this test'),
  'SourceControl.discard': () => Effect.die('SourceControl.discard is not served in this test'),
  'SourceControl.commitDetail': () =>
    Effect.die('SourceControl.commitDetail is not served in this test'),
  'SourceControl.commitDiff': () =>
    Effect.die('SourceControl.commitDiff is not served in this test'),
  'SourceControl.revert': () => Effect.die('SourceControl.revert is not served in this test'),
  'SourceControl.branches': () => Effect.die('SourceControl.branches is not served in this test'),
  'SourceControl.fetch': () => Effect.die('SourceControl.fetch is not served in this test'),
  'SourceControl.pull': () => Effect.die('SourceControl.pull is not served in this test'),
  'SourceControl.push': () => Effect.die('SourceControl.push is not served in this test'),
});

export const layerSourceControlEditorUnused = SourceControlEditorRpcs.toLayer({
  'SourceControl.openEditor': () =>
    Effect.die('SourceControl.openEditor is not served in this test'),
});

/** Worktrees handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerWorktreesUnused = WorktreesRpcs.toLayer({
  // Every Session view asks for its worktrees, so this answers 'not a Git folder' instead of dying.
  'Worktrees.openFolder': () => Effect.die('Worktrees.openFolder is not served in this test'),
  'Worktrees.listProject': () => Effect.die('Worktrees.listProject is not served in this test'),
  'Worktrees.reviewRemoval': () => Effect.die('not served'),
  'Worktrees.remove': () => Effect.die('not served'),
  'Worktrees.prune': () => Effect.die('Worktrees.prune is not served in this test'),
  'Worktrees.bindingMissing': () => Effect.succeed(false),
  'Worktrees.list': () =>
    Effect.succeed({ _tag: 'Unavailable', reason: 'NonGit', detail: 'not served in this test' }),
  'Worktrees.prepareDraft': () => Effect.die('Worktrees.prepareDraft is not served in this test'),
  'Worktrees.prepareDraftStream': () =>
    Stream.die('Worktrees.prepareDraftStream is not served in this test'),
});

/** Files handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerFilesUnused = FilesRpcs.toLayer({
  'Files.list': () => Effect.die('Files.list is not served in this test'),
  'Files.read': () => Effect.die('Files.read is not served in this test'),
  'Files.search': () => Effect.succeed({ _tag: 'Matches', paths: [], truncated: false }),
});

export const layerBrowserUnused = BrowserRpcs.toLayer({
  'Browser.getState': ({ sessionId }) =>
    Effect.succeed({
      sessionId,
      open: false,
      width: BROWSER_DEFAULT_WIDTH,
      pages: [],
      activePageId: null,
      control: { _tag: 'idle' },
      pickerActive: false,
      occluded: false,
    }),
  'Browser.setOpen': () => Effect.die('Browser.setOpen is not served in this test'),
  'Browser.setWidth': () => Effect.die('Browser.setWidth is not served in this test'),
  'Browser.setActiveSession': () => Effect.void,
  'Browser.setBounds': () => Effect.void,
  // Occlusion (#214)
  'Browser.setOccluded': () => Effect.void,
  'Browser.navigate': () => Effect.die('Browser.navigate is not served in this test'),
  'Browser.goBack': () => Effect.die('Browser.goBack is not served in this test'),
  'Browser.goForward': () => Effect.die('Browser.goForward is not served in this test'),
  'Browser.reload': () => Effect.die('Browser.reload is not served in this test'),
  'Browser.openExternal': () => Effect.die('Browser.openExternal is not served in this test'),
  'Browser.openDevTools': () => Effect.die('Browser.openDevTools is not served in this test'),
  // #213: Multi-Page management
  'Browser.createPage': () => Effect.die('Browser.createPage is not served in this test'),
  'Browser.selectPage': () => Effect.die('Browser.selectPage is not served in this test'),
  'Browser.closePage': () => Effect.die('Browser.closePage is not served in this test'),
  // #215 Composer bridge
  'Browser.captureScreenshot': () =>
    Effect.die('Browser.captureScreenshot is not served in this test'),
  'Browser.startElementPicker': () =>
    Effect.die('Browser.startElementPicker is not served in this test'),
  'Browser.cancelElementPicker': () =>
    Effect.die('Browser.cancelElementPicker is not served in this test'),
  'Browser.getConsoleErrors': () =>
    Effect.die('Browser.getConsoleErrors is not served in this test'),
  // #216: Persistence, LRU & browsing data
  'Browser.clearData': () => Effect.die('Browser.clearData is not served in this test'),
  // #219: Live Agent control, user Take over & Browser handoff
  'Browser.takeOver': () => Effect.die('Browser.takeOver is not served in this test'),
  'Browser.continueAgent': () => Effect.die('Browser.continueAgent is not served in this test'),
  'Browser.events': () => Stream.empty,
});

/** Devices handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerDevicesUnused = DevicesRpcs.toLayer({
  'Devices.local': () => Effect.die('Devices.local is not served in this test'),
  'Devices.rename': () => Effect.die('Devices.rename is not served in this test'),
  'Devices.setHosting': () => Effect.die('Devices.setHosting is not served in this test'),
  'Devices.watch': () => Stream.die('Devices.watch is not served in this test'),
  'Devices.nearby': () => Stream.die('Devices.nearby is not served in this test'),
  'Devices.startPairing': () => Effect.die('Devices.startPairing is not served in this test'),
  'Devices.cancelPairing': () => Effect.die('Devices.cancelPairing is not served in this test'),
  'Devices.pair': () => Effect.die('Devices.pair is not served in this test'),
  'Devices.check': () => Effect.die('Devices.check is not served in this test'),
  // The window follows its Paired devices from the start, so this answers 'none' instead of dying.
  'Devices.connections': () => Stream.concat(Stream.make([]), Stream.never),
  'Devices.connect': () => Effect.die('Devices.connect is not served in this test'),
  'Devices.unpair': () => Effect.die('Devices.unpair is not served in this test'),
  // The window follows its viewers from the start (top bar chip), so this answers 'none' instead of dying.
  'Devices.viewers': () => Stream.concat(Stream.make([]), Stream.never),
  'Devices.disconnect': () => Effect.die('Devices.disconnect is not served in this test'),
  'Devices.setAllowAgents': () => Effect.die('Devices.setAllowAgents is not served in this test'),
});

/** Remote handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerRemoteUnused = RemoteInfoRpcs.toLayer({
  'Remote.hello': () => Effect.die('Remote.hello is not served in this test'),
});

/** Assets handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerAssetsUnused = AssetsRpcs.toLayer({
  'Assets.read': () => Effect.die('Assets.read is not served in this test'),
});

/** Messaging handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerMessagingUnused = MessagingRpcs.toLayer({
  'Messaging.send': () => Effect.die('Messaging.send is not served in this test'),
  'Messaging.startSession': () => Effect.die('Messaging.startSession is not served in this test'),
});

/** Notifications handlers that stay silent: lets tests of other domains build `DesktopRpcs`. */
export const layerNotificationsUnused = NotificationsRpcs.toLayer({
  'Notifications.events': () => Stream.empty,
});

/** Pull requests & HostAuth handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerPullRequestsUnused = PullRequestsRpcs.toLayer({
  'HostAuth.getAccounts': () => Effect.die('HostAuth.getAccounts is not served in this test'),
  'HostAuth.startDeviceFlow': () =>
    Effect.die('HostAuth.startDeviceFlow is not served in this test'),
  'HostAuth.pollDeviceFlow': () => Effect.die('HostAuth.pollDeviceFlow is not served in this test'),
  'HostAuth.cancelDeviceFlow': () =>
    Effect.die('HostAuth.cancelDeviceFlow is not served in this test'),
  'HostAuth.connectPat': () => Effect.die('HostAuth.connectPat is not served in this test'),
  'HostAuth.checkGhCli': () => Effect.die('HostAuth.checkGhCli is not served in this test'),
  'HostAuth.importGhCli': () => Effect.die('HostAuth.importGhCli is not served in this test'),
  'HostAuth.verify': () => Effect.die('HostAuth.verify is not served in this test'),
  'HostAuth.disconnect': () => Effect.die('HostAuth.disconnect is not served in this test'),
  'PullRequests.changes': () => Stream.empty,
  'PullRequests.setActiveView': () => Effect.void,
  'PullRequests.getProjectState': () =>
    Effect.die('PullRequests.getProjectState is not served in this test'),
  'PullRequests.refreshProject': () =>
    Effect.die('PullRequests.refreshProject is not served in this test'),
  'PullRequests.lookupByNumber': () =>
    Effect.die('PullRequests.lookupByNumber is not served in this test'),
  'PullRequests.unpinNumber': () => Effect.void,
  'PullRequests.getDetail': () => Effect.die('PullRequests.getDetail is not served in this test'),
  'PullRequests.getDiff': () => Effect.die('PullRequests.getDiff is not served in this test'),
  'PullRequests.listViewedFiles': () => Effect.succeed({}),
  'PullRequests.setFileViewed': () => Effect.void,
  'PullRequests.prepareCreate': () =>
    Effect.die('PullRequests.prepareCreate is not served in this test'),
  'PullRequests.draftCreate': () =>
    Effect.die('PullRequests.draftCreate is not served in this test'),
  'PullRequests.create': () => Effect.die('PullRequests.create is not served in this test'),
  'PullRequests.merge': () => Effect.die('PullRequests.merge is not served in this test'),
  'PullRequests.setAutoMerge': () =>
    Effect.die('PullRequests.setAutoMerge is not served in this test'),
  'PullRequests.updateLocalBaseBranch': () =>
    Effect.die('PullRequests.updateLocalBaseBranch is not served in this test'),
  'PullRequests.switchToBaseBranch': () =>
    Effect.die('PullRequests.switchToBaseBranch is not served in this test'),
  'PullRequests.getPostMergeStatus': () =>
    Effect.die('PullRequests.getPostMergeStatus is not served in this test'),
  'PullRequests.update': () => Effect.die('PullRequests.update is not served in this test'),
  'PullRequests.addComment': () => Effect.die('PullRequests.addComment is not served in this test'),
  'PullRequests.editComment': () =>
    Effect.die('PullRequests.editComment is not served in this test'),
  'PullRequests.deleteComment': () =>
    Effect.die('PullRequests.deleteComment is not served in this test'),
  'PullRequests.submitReview': () =>
    Effect.die('PullRequests.submitReview is not served in this test'),
  'PullRequests.deletePendingReview': () =>
    Effect.die('PullRequests.deletePendingReview is not served in this test'),
  'PullRequests.resolveThread': () =>
    Effect.die('PullRequests.resolveThread is not served in this test'),
  'PullRequests.unresolveThread': () =>
    Effect.die('PullRequests.unresolveThread is not served in this test'),
  'PullRequests.getMetaReview': () =>
    Effect.die('PullRequests.getMetaReview is not served in this test'),
  'PullRequests.runMetaReview': () =>
    Effect.die('PullRequests.runMetaReview is not served in this test'),
  'PullRequests.reviewFile': () => Effect.die('PullRequests.reviewFile is not served in this test'),
});

/** Terminals handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerTerminalsUnused = TerminalsRpcs.toLayer({
  'Terminals.list': () => Effect.die('Terminals.list is not served in this test'),
  'Terminals.create': () => Effect.die('Terminals.create is not served in this test'),
  'Terminals.write': () => Effect.die('Terminals.write is not served in this test'),
  'Terminals.resize': () => Effect.die('Terminals.resize is not served in this test'),
  'Terminals.kill': () => Effect.die('Terminals.kill is not served in this test'),
  'Terminals.output': () => Stream.die('Terminals.output is not served in this test'),
});

/** Quota handlers that die: lets tests of other domains build `DesktopRpcs`. */
export const layerQuotaUnused = QuotaRpcs.toLayer({
  'Quota.snapshot': () => Effect.die('Quota.snapshot is not served in this test'),
  'Quota.forAgent': () => Effect.die('Quota.forAgent is not served in this test'),
});

/** Window handlers that die (its `changes` stay silent): lets tests of other domains build `DesktopRpcs`. */
export const layerWindowUnused = WindowRpcs.toLayer({
  'Window.minimize': () => Effect.die('Window.minimize is not served in this test'),
  'Window.toggleMaximize': () => Effect.die('Window.toggleMaximize is not served in this test'),
  'Window.close': () => Effect.die('Window.close is not served in this test'),
  'Window.state': () => Effect.die('Window.state is not served in this test'),
  'Window.changes': () => Stream.empty,
});

/** Every domain's `layerXUnused`; the handlers a test passes replace the ones it exercises. */
const layerUnusedHandlers = Layer.mergeAll(
  DebugBundleRpcs.toLayer({
    'DebugBundle.export': () => Effect.die('DebugBundle.export is not served in this test'),
  }),
  layerAppInfoUnused,
  UpdateRpcs.toLayer({
    'Update.check': () => Effect.die('Update.check is not served in this test'),
    'Update.install': () => Effect.die('Update.install is not served in this test'),
  }),
  layerAgentsUnused,
  layerBrowserUnused,
  layerProjectsUnused,
  layerSessionsUnused,
  layerSessionUsageUnused,
  layerSessionRewindUnused,
  layerSettingsUnused,
  layerExecutionSettingsUnused,
  layerFoldersUnused,
  layerLinksUnused,
  layerTabsUnused,
  layerSourceControlUnused,
  layerSourceControlEditorUnused,
  layerWorktreesUnused,
  layerFilesUnused,
  layerDevicesUnused,
  layerRemoteUnused,
  layerAssetsUnused,
  layerMessagingUnused,
  layerNotificationsUnused,
  layerPullRequestsUnused,
  layerTerminalsUnused,
  layerQuotaUnused,
  layerWindowUnused,
  IssueTrackersRpcs.toLayer({
    'IssueTrackers.listIssues': () => Effect.die('unused'),
    'IssueTrackers.lookupByKey': () => Effect.die('unused'),
    'IssueTrackers.getIssue': () => Effect.die('unused'),
    'IssueTrackers.changes': () => Stream.empty,
    'IssueTrackers.getAccount': () => Effect.die('unused'),
    'IssueTrackers.connectAzure': () => Effect.die('unused'),
    'IssueTrackers.verifyAzure': () => Effect.die('unused'),
    'IssueTrackers.disconnectAzure': () => Effect.die('unused'),
    'IssueTrackers.discoverScopes': () => Effect.die('unused'),
    'IssueTrackers.suggestBinding': () => Effect.die('unused'),
    'IssueTrackers.discoverProjects': () => Effect.die('unused'),
    'IssueTrackers.getBindingImpact': () => Effect.die('unused'),
    'IssueTrackers.setBinding': () => Effect.die('unused'),
    'IssueTrackers.clearBinding': () => Effect.die('unused'),
  }),
);

type DesktopHandler = Rpc.ToHandler<RpcGroup.Rpcs<typeof DesktopRpcs>>;

/**
 * Test implementation: the real client served in-memory by the given handlers,
 * so tests exercise the same contract as production. Give only the domains under test;
 * the others die if called.
 */
export const makeDesktopTestLayer = <Handlers extends DesktopHandler>(
  handlers: Layer.Layer<Handlers>,
): Layer.Layer<DesktopApi> =>
  // A call that dies fails alone, as main's server does.
  Layer.effect(DesktopApi, RpcTest.makeClient(DesktopRpcs, { disableFatalDefects: true })).pipe(
    Layer.provide(Layer.mergeAll(layerUnusedHandlers, handlers)),
  );
