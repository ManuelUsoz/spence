import { Directive } from '@angular/core';
import { classes } from '@ui/utils';

@Directive({
	selector: '[hlmSkeleton],hlm-skeleton',
	exportAs: 'hlmSkeleton',
	host: {
		'data-slot': 'skeleton',
	},
})
export class HlmSkeleton {
	constructor() {
		classes(() => 'bg-muted rounded-2xl block motion-safe:animate-pulse');
	}
}
