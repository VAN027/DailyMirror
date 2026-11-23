import { Injectable, signal } from '@angular/core';
import { lsGetJSON, lsSetJSON } from '../../util/ls-util';

export const DM_DISPLAY_KEY = 'DAILYMIRROR_DISPLAY_V3';
// Shown in the main navigation unless the user hid them; everything else lives in More.
const DEFAULT_PINNED = ['dm-quadrants', 'dm-calendar', 'dm-review', 'projects', 'tags'];

export interface DisplayPreferences {
  navigation?: Record<string, boolean>;
  hideCompleted?: boolean;
  calendarView?: 'month' | 'week' | 'day';
  appAliases?: Record<string, string>;
}

@Injectable({ providedIn: 'root' })
export class DisplayPreferencesService {
  readonly preferences = signal<DisplayPreferences>(lsGetJSON(DM_DISPLAY_KEY, {}));

  isPinned(id: string): boolean {
    return this.preferences().navigation?.[id] ?? DEFAULT_PINNED.includes(id);
  }

  pin(id: string, value: boolean): void {
    this.update({ navigation: { ...this.preferences().navigation, [id]: value } });
  }

  resetNavigation(): void {
    this.update({ navigation: {} });
  }

  update(changes: Partial<DisplayPreferences>): void {
    const next = { ...this.preferences(), ...changes };
    lsSetJSON(DM_DISPLAY_KEY, next);
    this.preferences.set(next);
  }
}
