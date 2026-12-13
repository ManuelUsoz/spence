import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  input,
  viewChild,
} from '@angular/core';
import type { ElementRef } from '@angular/core';
import { HlmKbdImports } from '@ui/kbd';

@Component({
  selector: 'app-composer-picker',
  imports: [HlmKbdImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'bg-popover text-popover-foreground border-border absolute start-0 z-30 flex w-full max-w-md flex-col overflow-hidden rounded-xl border shadow-md',
    '[class.bottom-full]': 'placement() === "up"',
    '[class.mb-1]': 'placement() === "up"',
    '[class.top-full]': 'placement() === "down"',
    '[class.mt-1]': 'placement() === "down"',
    '[attr.data-placement]': 'placement()',
  },
  template: `
    <ng-content select="[picker-header]" />
    <div
      #list
      class="max-h-[min(15rem,40vh)] overflow-y-auto overscroll-contain p-1"
      role="listbox"
      [attr.aria-label]="label()"
    >
      <ng-content />
    </div>
    <ng-content select="[picker-status]" />
    @if (selectedIndex() >= 0) {
      <div
        class="border-border text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-2.5 py-1.5 text-xs"
      >
        <span class="inline-flex items-center gap-1"
          ><kbd hlmKbd class="font-mono">↑↓</kbd><span i18n>Move</span></span
        >
        <span class="inline-flex items-center gap-1"
          ><kbd hlmKbd class="font-mono">↵</kbd><kbd hlmKbd class="font-mono">Tab</kbd
          ><span i18n>Pick</span></span
        >
        <span class="inline-flex items-center gap-1"
          ><kbd hlmKbd class="font-mono">Esc</kbd><span i18n>Close</span></span
        >
      </div>
    }
  `,
})
export class ComposerPicker {
  readonly label = input.required<string>();
  readonly placement = input.required<'up' | 'down'>();
  readonly selectedIndex = input.required<number>();
  private readonly list = viewChild.required<ElementRef<HTMLElement>>('list');

  constructor() {
    afterRenderEffect({
      earlyRead: () => {
        if (this.selectedIndex() < 0) return null;
        const list = this.list().nativeElement;
        const selected = list.querySelector<HTMLElement>('[aria-selected="true"]');
        if (selected === null) return null;
        const viewport = list.getBoundingClientRect();
        const row = selected.getBoundingClientRect();
        const offset =
          row.top < viewport.top
            ? row.top - viewport.top
            : Math.max(0, row.bottom - viewport.bottom);
        return { list, offset };
      },
      write: (measurement) => {
        const value = measurement();
        if (value !== null && value.offset !== 0) value.list.scrollTop += value.offset;
      },
    });
  }
}
