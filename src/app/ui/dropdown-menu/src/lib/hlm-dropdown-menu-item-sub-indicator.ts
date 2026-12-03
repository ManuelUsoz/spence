import { ChangeDetectionStrategy, Component } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { phosphorCaretRight } from '@ng-icons/phosphor-icons/regular';
import { classes } from '@ui/utils';

@Component({
	selector: 'hlm-dropdown-menu-item-sub-indicator',
	exportAs: 'hlmDropdownMenuItemSubIndicator',
	imports: [NgIcon],
	providers: [provideIcons({ phosphorCaretRight })],
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<ng-icon name="phosphorCaretRight" class="text-[length:--spacing(4)] rtl:rotate-180" />
	`,
})
export class HlmDropdownMenuItemSubIndicator {
	constructor() {
		classes(() => 'ms-auto flex items-center justify-center');
	}
}
