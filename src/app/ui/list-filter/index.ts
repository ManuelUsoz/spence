import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { TemplateRef } from '@angular/core';
import { HlmButtonImports } from '@ui/button';
import { HlmInputImports } from '@ui/input';
import { HlmPopoverImports } from '@ui/popover';

@Component({
  selector: 'app-list-filter',
  imports: [HlmButtonImports, HlmInputImports, HlmPopoverImports, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-popover [sideOffset]="6" align="end">
      <button
        hlmPopoverTrigger
        hlmBtn
        type="button"
        variant="ghost"
        size="sm"
        class="text-muted-foreground gap-1.5 rounded-full font-normal"
        [class.bg-accent]="active()"
        [class.text-foreground]="active()"
        [attr.data-testid]="testIdPrefix() + '-filter-trigger'"
      >
        <svg
          class="size-3.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
        </svg>
        <span i18n>Filter</span>
        @if (active()) {
          <span class="bg-primary size-1.5 rounded-full" aria-hidden="true"></span>
        }
      </button>
      <div
        *hlmPopoverPortal
        hlmPopoverContent
        class="w-72 gap-3 rounded-xl p-3"
        [attr.data-testid]="testIdPrefix() + '-filter-popover'"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-medium">{{ title() }}</span>
          @if (active()) {
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground text-xs underline underline-offset-2"
              [attr.data-testid]="testIdPrefix() + '-filter-reset'"
              (click)="reset.emit()"
              i18n
            >
              Reset
            </button>
          }
        </div>
        <ng-container [ngTemplateOutlet]="options()" />
        <input
          #searchInput
          hlmInput
          type="search"
          class="h-8 w-full text-xs"
          [placeholder]="searchLabel()"
          [attr.data-testid]="searchTestId()"
          [value]="query()"
          (input)="queryChange.emit(searchInput.value)"
        />
      </div>
    </hlm-popover>
  `,
})
export class ListFilter {
  readonly title = input.required<string>();
  readonly searchLabel = input.required<string>();
  readonly testIdPrefix = input.required<string>();
  readonly searchTestId = input.required<string>();
  readonly active = input(false);
  readonly query = input('');
  readonly options = input.required<TemplateRef<unknown>>();
  readonly queryChange = output<string>();
  readonly reset = output<void>();
}

export { ListFilterSelect } from './list-filter-select';
export type { ListFilterOption } from './list-filter-select';
