// File : src/indicators/_catalog/IndicatorDataBus.ts
//======================================================
// Tiny "data changed" signal for indicators that load data asynchronously
// (e.g. OI Profile). When a fetch finishes the source calls bump(); the chart
// hook listens and redraws every active catalogue indicator.
//======================================================

let version = 0;
const listeners = new Set<() => void>();

export const IndicatorDataBus = {
    getVersion: (): number => version,
    subscribe(listener: () => void) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
    },
    bump(): void {
        version += 1;
        listeners.forEach(l => l());
    }
};
