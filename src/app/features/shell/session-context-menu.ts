import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { phosphorCheck } from '@ng-icons/phosphor-icons/regular';
import { HlmDropdownMenuImports } from '@ui/dropdown-menu';
import { HlmKbdImports } from '@ui/kbd';
import type { CustomGroup, CustomGroupId } from '../../../shared/projects/projects.rpc';
import { Keymap } from '../../core/keymap';

/** Context menu shared by One Project (`SessionList`) and All Projects (`AllProjectsList`) Session rows. */
@Component({
  selector: 'app-session-context-menu',
  imports: [NgIcon, HlmDropdownMenuImports, HlmKbdImports],
  providers: [provideIcons({ phosphorCheck })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-dropdown-menu class="block w-52" data-testid="session-context-menu">
      @if (selectedCount() > 1 && selected()) {
        @if (showMoveToGroup()) {
          <button
            type="button"
            hlmDropdownMenuItem
            [hlmDropdownMenuSubTrigger]="moveToGroupSub"
            data-testid="menu-move-to-group-bulk"
          >
            <span i18n>Move to group</span>
            <hlm-dropdown-menu-item-sub-indicator />
          </button>
          <hlm-dropdown-menu-separator />
        }
        @if (selectedAllArchived()) {
          <button
            type="button"
            hlmDropdownMenuItem
            data-testid="menu-unarchive-bulk"
            (triggered)="unarchive.emit()"
            i18n
          >
            Unarchive <span class="tabular-nums">{{ selectedCount() }}</span>
          </button>
        } @else {
          <button
            type="button"
            hlmDropdownMenuItem
            data-testid="menu-archive-bulk"
            (triggered)="archive.emit()"
            i18n
          >
            Archive <span class="tabular-nums">{{ selectedCount() }}</span>
          </button>
        }
        <button
          type="button"
          hlmDropdownMenuItem
          variant="destructive"
          data-testid="menu-delete-bulk"
          (triggered)="delete.emit()"
          i18n
        >
          Delete <span class="tabular-nums">{{ selectedCount() }}</span
          >…
        </button>
      } @else {
        <button type="button" hlmDropdownMenuItem data-testid="menu-open" (triggered)="open.emit()">
          <span i18n>Open</span>
          <kbd hlmKbd class="ml-auto font-mono font-normal">{{
            keymap.format({ key: 'Enter' })
          }}</kbd>
        </button>
        <button
          type="button"
          hlmDropdownMenuItem
          data-testid="menu-open-new-tab"
          (triggered)="openInNewTab.emit()"
          i18n
        >
          Open in new Tab
        </button>
        <button
          type="button"
          hlmDropdownMenuItem
          class="h-auto min-h-8 py-1.5"
          data-testid="menu-open-split"
          [disabled]="!canOpenInSplit()"
          (triggered)="openInSplit.emit()"
        >
          <span class="flex min-w-0 flex-1 flex-col text-left">
            <span i18n>Open in split</span>
            @if (!canOpenInSplit()) {
              <span
                class="text-muted-foreground text-xs leading-4 font-normal"
                data-testid="menu-open-split-reason"
                i18n
                >Up to 4 Panes per Tab</span
              >
            }
          </span>
        </button>
        <hlm-dropdown-menu-separator />
        <button
          type="button"
          hlmDropdownMenuItem
          data-testid="menu-rename"
          (triggered)="rename.emit()"
        >
          <span i18n>Rename</span>
          <kbd hlmKbd class="ml-auto font-mono font-normal">{{ keymap.format({ key: 'F2' }) }}</kbd>
        </button>
        @if (showMoveToGroup()) {
          <button
            type="button"
            hlmDropdownMenuItem
            [hlmDropdownMenuSubTrigger]="moveToGroupSub"
            data-testid="menu-move-to-group"
          >
            <span i18n>Move to group</span>
            <hlm-dropdown-menu-item-sub-indicator />
          </button>
        }
        @if (!archived()) {
          <button
            type="button"
            hlmDropdownMenuItem
            [attr.data-testid]="pinned() ? 'menu-unpin' : 'menu-pin'"
            (triggered)="togglePin.emit()"
          >
            @if (pinned()) {
              <span i18n>Unpin</span>
            } @else {
              <span i18n>Pin</span>
            }
          </button>
        }
        <hlm-dropdown-menu-separator />
        @if (archived()) {
          <button
            type="button"
            hlmDropdownMenuItem
            data-testid="menu-unarchive"
            (triggered)="unarchive.emit()"
            i18n
          >
            Unarchive
          </button>
        } @else {
          <button
            type="button"
            hlmDropdownMenuItem
            data-testid="menu-archive"
            (triggered)="archive.emit()"
          >
            <span i18n>Archive</span>
            <kbd hlmKbd class="ml-auto font-mono font-normal">{{
              keymap.format({ key: 'Delete' })
            }}</kbd>
          </button>
        }
        <button
          type="button"
          hlmDropdownMenuItem
          variant="destructive"
          data-testid="menu-delete"
          (triggered)="delete.emit()"
          i18n
        >
          Delete…
        </button>
      }
    </hlm-dropdown-menu>

    <ng-template #moveToGroupSub>
      <hlm-dropdown-menu-sub class="w-48" data-testid="move-to-group-submenu">
        @for (group of customGroups(); track group.id) {
          <button
            type="button"
            hlmDropdownMenuItem
            [attr.data-testid]="'move-to-group-option-' + group.id"
            (triggered)="moveToGroup.emit(group.id)"
          >
            <span class="truncate">{{ group.name }}</span>
            @if (selectedCount() <= 1 && currentGroupId() === group.id) {
              <ng-icon
                name="phosphorCheck"
                class="ml-auto shrink-0 text-[length:--spacing(3.5)]"
                aria-hidden="true"
              />
            }
          </button>
        }
        <button
          type="button"
          hlmDropdownMenuItem
          data-testid="move-to-group-ungrouped"
          (triggered)="moveToGroup.emit(null)"
        >
          <span i18n>Ungrouped</span>
          @if (selectedCount() <= 1 && currentGroupId() === undefined) {
            <ng-icon
              name="phosphorCheck"
              class="ml-auto shrink-0 text-[length:--spacing(3.5)]"
              aria-hidden="true"
            />
          }
        </button>
        <hlm-dropdown-menu-separator />
        <button
          type="button"
          hlmDropdownMenuItem
          data-testid="move-to-group-new"
          (triggered)="createGroupAndMove.emit()"
          i18n
        >
          New group…
        </button>
      </hlm-dropdown-menu-sub>
    </ng-template>
  `,
})
export class SessionContextMenu {
  protected readonly keymap = inject(Keymap);

  readonly archived = input.required<boolean>();
  readonly pinned = input(false);
  readonly selected = input.required<boolean>();
  readonly selectedCount = input(0);
  readonly selectedAllArchived = input(false);
  readonly canOpenInSplit = input(true);
  readonly showMoveToGroup = input(false);
  readonly customGroups = input<ReadonlyArray<CustomGroup>>([]);
  readonly currentGroupId = input<CustomGroupId | undefined>(undefined);

  readonly open = output();
  readonly openInNewTab = output();
  readonly openInSplit = output();
  readonly rename = output();
  readonly togglePin = output();
  readonly archive = output();
  readonly unarchive = output();
  readonly delete = output();
  readonly moveToGroup = output<CustomGroupId | null>();
  readonly createGroupAndMove = output();
}
