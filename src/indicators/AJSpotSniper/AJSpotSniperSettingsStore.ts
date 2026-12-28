// Per-chart settings, persisted in localStorage, observable
// (React: useSyncExternalStore friendly - snapshots are immutable).

import {
  DEFAULT_AJ_SPOT_SNIPER_SETTINGS
} from "./AJSpotSniperTypes";
import type { AJSpotSniperSettings } from "./AJSpotSniperTypes";

const KEY_PREFIX = "aj-spot-sniper-settings:";

type Listener = () => void;

export class AJSpotSniperSettingsStore {

  private static cache = new Map<string, AJSpotSniperSettings>();
  private static listeners = new Set<Listener>();

  private static keyOf(chartId: string | number): string {
    return String(chartId);
  }

  static get(chartId: string | number): AJSpotSniperSettings {
    const key = this.keyOf(chartId);
    const hit = this.cache.get(key);
    if (hit) return hit;

    let merged: AJSpotSniperSettings = { ...DEFAULT_AJ_SPOT_SNIPER_SETTINGS };
    try {
      const raw = window.localStorage.getItem(KEY_PREFIX + key);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const persisted = { ...(parsed as Record<string, unknown>) };
          delete persisted.startHour;
          delete persisted.startMinute;
          delete persisted.endHour;
          delete persisted.endMinute;
          // saved before the zonefix4 parity change: take the new mentor defaults once
          if (persisted.zoneFloorAtr === undefined) {
            delete persisted.swingLeft;
            delete persisted.swingRight;
            delete persisted.zoneMaxAgeBars;
          }
          // saved before the SMCv8 change: Pine hides order blocks / FVG by default
          if (persisted.showExtraBoxes === undefined) delete persisted.showFVGOB;
          merged = { ...merged, ...(persisted as Partial<AJSpotSniperSettings>) };
        }
      }
    } catch {
      // storage unavailable or corrupt: fall back to defaults
    }
    this.cache.set(key, merged);
    return merged;
  }

  static set(chartId: string | number, patch: Partial<AJSpotSniperSettings>): void {
    const key = this.keyOf(chartId);
    const next: AJSpotSniperSettings = { ...this.get(chartId), ...patch };
    this.cache.set(key, next);
    try {
      const persisted: Record<string, unknown> = { ...next };
      delete persisted.startHour;
      delete persisted.startMinute;
      delete persisted.endHour;
      delete persisted.endMinute;
      window.localStorage.setItem(KEY_PREFIX + key, JSON.stringify(persisted));
    } catch {
      // ignore quota / privacy-mode errors
    }
    this.listeners.forEach(l => l());
  }

  static reset(chartId: string | number): void {
    this.set(chartId, { ...DEFAULT_AJ_SPOT_SNIPER_SETTINGS });
  }

  static subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
