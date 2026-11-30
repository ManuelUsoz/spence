import { ChangeDetectionStrategy, Component, booleanAttribute, input } from '@angular/core';

@Component({
  selector: 'app-list-view-empty',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-6 py-8 text-center',
  },
  template: `
    @if (compact()) {
      <p class="text-muted-foreground text-sm"><ng-content select="[empty-hint]" /></p>
    } @else {
      <div
        class="bg-muted text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-xl"
      >
        <ng-content select="[empty-icon]" />
      </div>
      <div class="flex max-w-sm flex-col gap-2">
        <h1 class="font-display text-xl font-normal"><ng-content select="[empty-title]" /></h1>
        <ng-content select="[empty-description]" />
      </div>
      <ng-content />
    }
  `,
})
export class ListViewEmpty {
  readonly compact = input(false, { transform: booleanAttribute });
}
