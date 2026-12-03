import { Directive } from '@angular/core';
import { classes } from '@ui/utils';

@Directive({
	selector: '[hlmSidebarHeader],hlm-sidebar-header',
	exportAs: 'hlmSidebarHeader',
	host: {
		'data-slot': 'sidebar-header',
		'data-sidebar': 'header',
	},
})
export class HlmSidebarHeader {
	constructor() {
		classes(() => 'gap-2 p-2 [--radius:var(--radius-xl)] flex flex-col');
	}
}
