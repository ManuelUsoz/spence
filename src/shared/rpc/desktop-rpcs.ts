import { IssueTrackersRpcs } from '../issue-trackers/issue-trackers.rpc';
import { UpdateRpcs } from '../app-info/update.rpc';
import { DebugBundleRpcs } from '../app-info/debug-bundle.rpc';
import { AgentsRpcs } from '../agents/agents.rpc';
import { AppInfoRpcs } from '../app-info/app-info.rpc';
import { AssetsRpcs } from '../assets/assets.rpc';
import { BrowserRpcs } from '../browser/browser.rpc';
import { DevicesRpcs } from '../devices/devices.rpc';
import { FilesRpcs } from '../files/files.rpc';
import { FoldersRpcs } from '../folders/folders.rpc';
import { LinksRpcs } from '../links/links.rpc';
import { MessagingRpcs } from '../messaging/messaging.rpc';
import { NotificationsRpcs } from '../notifications/notifications.rpc';
import { ProjectsRpcs } from '../projects/projects.rpc';
import { PullRequestsRpcs } from '../pull-requests/pull-requests.rpc';
import { QuotaRpcs } from '../quota/quota.rpc';
import { RemoteInfoRpcs } from '../remote/remote.rpc';
import { SessionRewindRpcs } from '../sessions/rewind.rpc';
import { SessionsRpcs, SessionUsageRpcs } from '../sessions/sessions.rpc';
import { ExecutionSettingsRpcs, SettingsRpcs } from '../settings/settings.rpc';
import { SourceControlEditorRpcs, SourceControlRpcs } from '../source-control/source-control.rpc';
import { TerminalsRpcs } from '../terminals/terminals.rpc';
import { TabsRpcs } from '../tabs/tabs.rpc';
import { WindowRpcs } from '../window/window.rpc';
import { WorktreesRpcs } from '../worktrees/worktrees.rpc';

/** The single RPC contract between renderer and main. Merge new domain groups here. */
export const DesktopRpcs = AppInfoRpcs.merge(AgentsRpcs)
  .merge(BrowserRpcs)
  .merge(ProjectsRpcs)
  .merge(SessionsRpcs)
  .merge(SessionUsageRpcs)
  .merge(SessionRewindRpcs)
  .merge(SettingsRpcs)
  .merge(TabsRpcs)
  .merge(LinksRpcs)
  .merge(SourceControlRpcs)
  .merge(SourceControlEditorRpcs)
  .merge(WorktreesRpcs)
  .merge(FilesRpcs)
  .merge(DevicesRpcs)
  .merge(RemoteInfoRpcs)
  .merge(FoldersRpcs)
  .merge(ExecutionSettingsRpcs)
  .merge(AssetsRpcs)
  .merge(MessagingRpcs)
  .merge(NotificationsRpcs)
  .merge(UpdateRpcs)
  .merge(DebugBundleRpcs)
  .merge(PullRequestsRpcs)
  .merge(IssueTrackersRpcs)
  .merge(TerminalsRpcs)
  .merge(QuotaRpcs)
  .merge(WindowRpcs);
