//======================================================
// src/indicators/AJSpotSniper/AJSpotMentorStore.ts
// Charts publish their Spot Mentor dashboard here; the right-side
// dock (Workspace8) subscribes. A chart is "enabled" exactly while
// it has a published entry (removed on toggle-off / unmount).
//======================================================

import { useSyncExternalStore } from "react";
import type { AJSpotSniperDashboard } from "./AJSpotSniperHost";

export interface AJSpotMentorEntry {
    chartId: string;
    symbol: string;
    timeframe: string;
    dashboard: AJSpotSniperDashboard;
    updatedAt: number;
}

type Listener = () => void;

export class AJSpotMentorStore {

    private static entries = new Map<string, AJSpotMentorEntry>();
    private static snapshot: AJSpotMentorEntry[] = [];
    private static listeners = new Set<Listener>();

    private static emit(): void {
        this.snapshot = Array.from(this.entries.values());
        this.listeners.forEach(l => l());
    }

    static publish(e: Omit<AJSpotMentorEntry, "updatedAt">): void {
        const prev = this.entries.get(e.chartId);
        if (
            prev &&
            prev.symbol === e.symbol &&
            prev.timeframe === e.timeframe &&
            JSON.stringify(prev.dashboard) === JSON.stringify(e.dashboard)
        ) {
            return;   // unchanged: do not re-render subscribers on every tick
        }
        this.entries.set(e.chartId, { ...e, updatedAt: Date.now() });
        this.emit();
    }

    static remove(chartId: string): void {
        if (this.entries.delete(chartId)) {
            this.emit();
        }
    }

    static getSnapshot(): AJSpotMentorEntry[] {
        return this.snapshot;
    }

    static subscribe(listener: Listener): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }
}

export function useAJSpotMentorEntries(): AJSpotMentorEntry[] {
    return useSyncExternalStore(
        (cb) => AJSpotMentorStore.subscribe(cb),
        () => AJSpotMentorStore.getSnapshot()
    );
}
