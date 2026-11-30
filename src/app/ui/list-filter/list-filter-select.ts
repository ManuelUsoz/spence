import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { HlmSelectImports } from '@ui/select';

export interface ListFilterOption<Value extends string> {
  readonly value: Value;
  readonly label: string;
}

@Component({
  selector: 'app-list-filter-select',
  imports: [HlmSelectImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-col gap-1.5' },
  template: `
    <label class="text-muted-foreground text-xs" [for]="controlId()">{{ label() }}</label>
    <hlm-select [value]="value()" (valueChange)="select($event)">
      <hlm-select-trigger [buttonId]="controlId()" class="w-full data-[size=default]:h-8">
        <span>{{ selectedLabel() }}</span>
      </hlm-select-trigger>
      <hlm-select-content *hlmSelectPortal>
        @for (option of options(); track option.value) {
          <hlm-select-item [value]="option.value">{{ option.label }}</hlm-select-item>
        }
      </hlm-select-content>
    </hlm-select>
  `,
})
export class ListFilterSelect<Value extends string> {
  readonly controlId = input.required<string>();
  readonly label = input.required<string>();
  readonly options = input.required<ReadonlyArray<ListFilterOption<Value>>>();
  readonly value = input.required<Value>();
  readonly valueChange = output<Value>();
  protected readonly selectedLabel = computed(
    () => this.options().find((option) => option.value === this.value())?.label ?? '',
  );

  protected select(value: unknown): void {
    const option = this.options().find((option) => option.value === value);
    if (option !== undefined) this.valueChange.emit(option.value);
  }
}
