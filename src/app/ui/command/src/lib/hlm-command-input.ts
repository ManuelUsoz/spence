import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { phosphorMagnifyingGlass } from '@ng-icons/phosphor-icons/regular';
import { BrnCommandInput } from '@spartan-ng/brain/command';
import { HlmInputGroupImports } from '@ui/input-group';
import { classes } from '@ui/utils';

@Component({
	selector: 'hlm-command-input',
	exportAs: 'hlmCommandInput',
	imports: [HlmInputGroupImports, NgIcon, BrnCommandInput],
	providers: [provideIcons({ phosphorMagnifyingGlass })],
	changeDetection: ChangeDetectionStrategy.OnPush,
	host: {
		'data-slot': 'command-input-wrapper',
	},
	template: `
		<hlm-input-group class="bg-input/50 h-9">
			<input
				brnCommandInput
				data-slot="command-input"
				class="w-full text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50"
				[id]="inputId()"
				[placeholder]="placeholder()"
			/>

			<hlm-input-group-addon>
				<ng-icon name="phosphorMagnifyingGlass" class="shrink-0 text-[length:--spacing(4)] opacity-50" />
			</hlm-input-group-addon>
		</hlm-input-group>
	`,
})
export class HlmCommandInput {
	public readonly inputId = input<string | undefined>();
	public readonly placeholder = input<string>('');

	constructor() {
		classes(() => 'p-1 pb-0');
	}
}
