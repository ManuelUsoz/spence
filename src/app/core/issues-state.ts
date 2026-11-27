import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class IssuesState {
  readonly open = signal(false);
}
