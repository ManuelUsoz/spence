import {
  ChangeDetectionStrategy,
  Component,
  LOCALE_ID,
  computed,
  inject,
  input,
  resource,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { phosphorChatCircle } from '@ng-icons/phosphor-icons/regular';
import { ActivityMark } from '@ui/activity-mark';
import { HlmButtonImports } from '@ui/button';
import { HlmKbdImports } from '@ui/kbd';
import { ListViewEmpty } from '@ui/list-view-empty';
import { Effect } from 'effect';
import type { Project, ProjectId } from '../../../shared/projects/projects.rpc';
import type { SessionSummary } from '../../../shared/sessions/sessions.rpc';
import { DesktopApi } from '../../core/desktop-api';
import { ChatBackgrounds } from '../../core/chat-backgrounds';
import { EffectRuntime } from '../../core/effect-runtime';
import { Keymap } from '../../core/keymap';
import { Tabs, titleOf } from '../../core/tabs';
import { ProjectsState } from './projects-state';
import { listed, sessionTitle, shortAge } from './session-groups';
import { SessionsState } from './sessions-state';

const MAX_RECENT_SESSIONS = 5;

type RecentSessionsState =
  | { readonly status: 'loading' }
  | { readonly status: 'failed' }
  | { readonly status: 'loaded'; readonly sessions: ReadonlyArray<SessionSummary> };

const listProjectSessions = Effect.fnUntraced(function* (projectId: ProjectId) {
  const api = yield* DesktopApi;
  return yield* api['Session.list']({ projectId });
});

/**
 * Quiet empty workspace state shown when the active Project has 0 open Tabs: invites the user to start a new Session
 * (the same action as the topbar's New Session, Ctrl+N) or jump straight into a recent Session in that Project.
 */
@Component({
  selector: 'app-empty-workspace',
  imports: [ActivityMark, HlmButtonImports, HlmKbdImports, ListViewEmpty, NgIcon],
  providers: [provideIcons({ phosphorChatCircle })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'relative flex min-h-full flex-col items-center justify-center overflow-hidden px-6 py-12',
  },
  template: `
    @if (backgrounds.resolve(); as wallpaper) {
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 overflow-hidden"
        data-testid="empty-workspace-wallpaper"
        [attr.data-wallpaper-id]="wallpaper.id"
      >
        <img [src]="wallpaper.url" alt="" class="h-full w-full object-cover" />
        <div class="session-wallpaper-scrim absolute inset-0"></div>
      </div>
    }
    <div
      class="relative flex w-full max-w-md flex-col items-center text-center"
      data-testid="empty-workspace"
    >
      <app-list-view-empty class="w-full flex-none py-0">
        <ng-icon empty-icon name="phosphorChatCircle" size="22" aria-hidden="true" />
        <span empty-title data-testid="empty-workspace-heading" i18n>Start a new Session</span>
        <p empty-description class="text-muted-foreground text-sm" i18n>
          Ask an Agent to work in {{ project().name }}.
        </p>
        <button hlmBtn type="button" data-testid="empty-new-tab" (click)="newSession()">
          <span i18n>New Session</span>
          <kbd hlmKbd class="font-mono font-normal opacity-80">{{
            keymap.format({ mod: true, key: 'n' })
          }}</kbd>
        </button>
        @if (recent().length > 0) {
          <p class="text-muted-foreground text-xs" data-testid="empty-workspace-pick-hint" i18n>
            or pick a recent Session below
          </p>
        }
      </app-list-view-empty>

      @switch (recentState().status) {
        @case ('loading') {
          <p
            class="text-muted-foreground mt-6 text-xs"
            data-testid="empty-workspace-sessions-loading"
            i18n
          >
            Loading recent Sessions…
          </p>
        }
        @case ('failed') {
          <p
            class="text-destructive mt-6 text-xs"
            data-testid="empty-workspace-sessions-error"
            i18n
          >
            Could not load recent Sessions.
          </p>
        }
        @case ('loaded') {
          @if (recent().length > 0) {
            <div class="mt-8 w-full text-left">
              <div class="text-muted-foreground mb-1.5 px-2 text-xs font-medium" i18n>
                Recent Sessions
              </div>
              <div class="flex flex-col gap-0.5">
                @for (session of recent(); track session.id) {
                  <button
                    hlmBtn
                    type="button"
                    variant="ghost"
                    data-testid="empty-recent-session"
                    class="h-9 w-full justify-start gap-2.5 rounded-lg px-2.5 text-left text-sm font-normal"
                    (click)="openSession(session)"
                  >
                    @if (session.status !== 'idle') {
                      <app-activity-mark [kind]="session.status" />
                    }
                    <span class="min-w-0 flex-1 truncate">{{ labelOf(session) }}</span>
                    <span class="text-muted-foreground shrink-0 text-xs tabular-nums">{{
                      ageOf(session)
                    }}</span>
                  </button>
                }
              </div>
            </div>
          }
        }
      }
    </div>
  `,
})
export class EmptyWorkspace {
  protected readonly backgrounds = inject(ChatBackgrounds);
  private readonly runtime = inject(EffectRuntime);
  private readonly tabs = inject(Tabs);
  private readonly sessionsState = inject(SessionsState);
  private readonly projects = inject(ProjectsState);
  protected readonly keymap = inject(Keymap);
  private readonly locale = inject(LOCALE_ID);

  readonly project = input.required<Project>();

  private readonly fallbackSessions = resource({
    params: () => {
      const id = this.project().id;
      return this.sessionsState.sessionsFor(id) === undefined ? id : undefined;
    },
    loader: async ({ params }): Promise<RecentSessionsState> => {
      const exit = await this.runtime.run(listProjectSessions(params));
      if (exit._tag !== 'Success') return { status: 'failed' };
      this.sessionsState.remember(exit.value, params);
      return { status: 'loaded', sessions: exit.value };
    },
  });

  protected readonly recentState = computed((): RecentSessionsState => {
    const id = this.project().id;
    const cached = this.sessionsState.sessionsFor(id);
    if (cached !== undefined) {
      return { status: 'loaded', sessions: listed(cached).slice(0, MAX_RECENT_SESSIONS) };
    }
    if (this.fallbackSessions.isLoading() || !this.fallbackSessions.hasValue()) {
      return { status: 'loading' };
    }
    const result = this.fallbackSessions.value();
    if (result === undefined || result.status === 'loading') return { status: 'loading' };
    if (result.status === 'failed') return result;
    return {
      status: 'loaded',
      sessions: listed(result.sessions).slice(0, MAX_RECENT_SESSIONS),
    };
  });

  protected readonly recent = computed((): ReadonlyArray<SessionSummary> => {
    const state = this.recentState();
    return state.status === 'loaded' ? state.sessions : [];
  });

  /** Same action as the topbar's New Session (Ctrl+N): reuse the Project's draft Tab or open one. */
  protected newSession(): void {
    const id = this.project().id;
    this.tabs.startDraft(id, this.projects.deviceOf(id));
  }

  protected openSession(session: SessionSummary): void {
    this.tabs.open({
      id: session.id,
      projectId: this.project().id,
      title: titleOf(session.title),
      status: session.status,
    });
  }

  protected labelOf(session: SessionSummary): string {
    return sessionTitle(session.title);
  }

  protected ageOf(session: SessionSummary): string {
    return shortAge(session.lastActivityAt, Date.now(), this.locale);
  }
}
