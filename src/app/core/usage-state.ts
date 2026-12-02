import { Injectable, signal } from '@angular/core';
import type { DeviceId } from '../../shared/devices/devices.rpc';

/** Top-level open state and selected Device for the Usage page. */
@Injectable({ providedIn: 'root' })
export class UsageState {
  readonly open = signal(false);
  /** `null` represents the Local device. */
  readonly selectedDeviceId = signal<DeviceId | null>(null);

  openUsage(deviceId: DeviceId | null = null): void {
    this.selectedDeviceId.set(deviceId);
    this.open.set(true);
  }

  close(): void {
    this.open.set(false);
  }
}
