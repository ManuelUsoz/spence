import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { HlmBadgeImports } from '@ui/badge';
import { HlmButtonImports } from '@ui/button';
import type {
  MetaReviewFinding,
  MetaReviewFindingCategory,
  MetaReviewFindingSeverity,
  MetaReviewFindingStatus,
} from '../../../shared/pull-requests/meta-review';

@Component({
  selector: 'app-pr-finding-card',
  imports: [HlmBadgeImports, HlmButtonImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block', 'data-testid': 'pr-finding-card' },
  template: `
    <article
      class="border-border/60 bg-muted/30 space-y-1.5 rounded-md border px-3 py-2.5 font-sans text-xs whitespace-normal"
      [class.opacity-75]="finding().status === 'resolved'"
      [attr.data-finding-id]="finding().id"
      [attr.data-finding-severity]="finding().severity"
      [attr.data-finding-status]="finding().status"
    >
      <div class="flex flex-wrap items-center gap-1.5">
        <span
          hlmBadge
          [variant]="severityVariant(finding().severity)"
          class="px-1.5 py-0 text-[10px]"
          data-testid="pr-finding-severity"
        >
          {{ severityLabel(finding().severity) }}
        </span>
        <span
          hlmBadge
          variant="outline"
          class="px-1.5 py-0 text-[10px] font-normal"
          data-testid="pr-finding-category"
        >
          {{ categoryLabel(finding().category) }}
        </span>
        <span
          hlmBadge
          [variant]="statusVariant(finding().status)"
          class="px-1.5 py-0 text-[10px] font-normal"
          data-testid="pr-finding-status"
        >
          {{ statusLabel(finding().status) }}
        </span>
        @if (finding().anchor; as anchor) {
          <span class="text-muted-foreground font-mono text-[11px] tabular-nums">
            L{{
              anchor.startLine === anchor.endLine
                ? anchor.startLine
                : anchor.startLine + '–L' + anchor.endLine
            }}
          </span>
        }
        <span class="text-foreground font-medium" data-testid="pr-finding-title">
          {{ finding().title }}
        </span>
      </div>

      <p class="text-foreground/90 leading-relaxed" data-testid="pr-finding-explanation">
        {{ finding().explanation }}
      </p>

      @if (finding().suggestedAction; as action) {
        <p class="text-muted-foreground leading-relaxed" data-testid="pr-finding-action">
          <span class="text-foreground font-medium" i18n>Suggested action:</span>
          {{ action }}
        </p>
      }

      <div class="flex flex-wrap items-center gap-1.5 pt-1">
        @if (canDraftComment()) {
          <button
            hlmBtn
            type="button"
            variant="outline"
            size="sm"
            class="h-6 px-2 text-[11px] transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
            data-testid="pr-finding-draft-comment"
            (click)="draftComment.emit()"
            i18n
          >
            Draft PR comment
          </button>
        }
        <button
          hlmBtn
          type="button"
          variant="ghost"
          size="sm"
          class="h-6 px-2 text-[11px] transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
          data-testid="pr-finding-reference-session"
          (click)="referenceInSession.emit()"
          i18n
        >
          Reference in Session
        </button>
      </div>
    </article>
  `,
})
export class PrFindingCard {
  readonly finding = input.required<MetaReviewFinding>();
  readonly canDraftComment = input<boolean>(false);
  readonly draftComment = output<void>();
  readonly referenceInSession = output<void>();

  protected severityVariant(
    severity: MetaReviewFindingSeverity,
  ): 'default' | 'secondary' | 'destructive' | 'outline' {
    switch (severity) {
      case 'critical':
        return 'destructive';
      case 'warning':
        return 'secondary';
      case 'suggestion':
      case 'note':
        return 'outline';
    }
  }

  protected severityLabel(severity: MetaReviewFindingSeverity): string {
    switch (severity) {
      case 'critical':
        return $localize`Critical`;
      case 'warning':
        return $localize`Warning`;
      case 'suggestion':
        return $localize`Suggestion`;
      case 'note':
        return $localize`Note`;
    }
  }

  protected categoryLabel(category: MetaReviewFindingCategory): string {
    switch (category) {
      case 'correctness':
        return $localize`Correctness`;
      case 'performance':
        return $localize`Performance`;
      case 'security':
        return $localize`Security`;
      case 'maintainability':
        return $localize`Maintainability`;
      case 'testing':
        return $localize`Testing`;
    }
  }

  protected statusVariant(
    status: MetaReviewFindingStatus,
  ): 'default' | 'secondary' | 'destructive' | 'outline' {
    switch (status) {
      case 'new':
        return 'default';
      case 'still-open':
        return 'secondary';
      case 'resolved':
        return 'outline';
    }
  }

  protected statusLabel(status: MetaReviewFindingStatus): string {
    switch (status) {
      case 'new':
        return $localize`New`;
      case 'still-open':
        return $localize`Still open`;
      case 'resolved':
        return $localize`Resolved`;
    }
  }
}
