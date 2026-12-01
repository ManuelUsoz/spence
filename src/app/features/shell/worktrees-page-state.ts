import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class WorktreesPageState {
  readonly open = signal(false);
}
