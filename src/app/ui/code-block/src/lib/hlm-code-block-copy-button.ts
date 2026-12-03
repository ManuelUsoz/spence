import { ChangeDetectionStrategy, Component, computed, effect, input, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { phosphorCheck, phosphorCopy } from '@ng-icons/phosphor-icons/regular';
import { HlmButton, provideBrnButtonConfig } from '@ui/button';
import { classes } from '@ui/utils';

@Component({
	// eslint-disable-next-line @angular-eslint/component-selector
	selector: 'button[hlmCodeBlockCopyButton]',
	exportAs: 'hlmCodeBlockCopyButton',
	imports: [NgIcon],
	providers: [provideIcons({ phosphorCopy, phosphorCheck }), provideBrnButtonConfig({ variant: 'ghost', size: 'icon-xs' })],
	changeDetection: ChangeDetectionStrategy.OnPush,
	hostDirectives: [{ directive: HlmButton, inputs: ['variant', 'size'] }],
	host: {
		type: 'button',
		'data-slot': 'code-block-copy-button',
		'[attr.data-copied]': '_copied() || null',
		'[attr.aria-label]': '_ariaLabel()',
		'(click)': '_copy()',
	},
	template: `
		<ng-icon [name]="_icon()" />

		@if (_copied()) {
			<span aria-live="polite" class="sr-only">
				{{ copiedText() }}
			</span>
		}
	`,
})
export class HlmCodeBlockCopyButton {
	protected readonly _copied = signal(false);

	protected readonly _icon = computed(() => (this._copied() ? 'phosphorCheck' : 'phosphorCopy'));

	public readonly value = input<string>('');
	public readonly copyText = input<string>('Copy');
	public readonly copiedText = input<string>('Copied');

	protected readonly _ariaLabel = computed(() => (this._copied() ? this.copiedText() : this.copyText()));

	constructor() {
		classes(() => 'hover:bg-foreground/5 dark:hover:bg-foreground/10');

		effect((onCleanup) => {
			if (!this._copied()) return;

			const timeout = setTimeout(() => this._copied.set(false), 2000);
			onCleanup(() => clearTimeout(timeout));
		});
	}

	protected async _copy(): Promise<void> {
		try {
			await navigator.clipboard.writeText(this.value());
			this._copied.set(true);
		} catch {
			// ignore clipboard errors
		}
	}
}
