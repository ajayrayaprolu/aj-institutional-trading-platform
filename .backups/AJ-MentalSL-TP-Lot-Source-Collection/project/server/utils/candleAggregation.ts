// File : server/utils/candleAggregation.ts
//======================================
// server/utils/candleAggregations.ts
//=====================================

import type { Candle } from "../../src/types/Candle";

/** Aggregate time-ordered provider candles into a larger interval. */
export function aggregateCandles(
    candles: Candle[],
    intervalMinutes: number,
    anchorOffsetSeconds = 0
): Candle[] {
    if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 1) {
        return candles;
    }

    const bucketSeconds = intervalMinutes * 60;
    const buckets = new Map<number, Candle[]>();

    for (const candle of candles) {
        if (!Number.isFinite(candle.time)) continue;
        const bucketTime =
            Math.floor((candle.time - anchorOffsetSeconds) / bucketSeconds) *
                bucketSeconds +
            anchorOffsetSeconds;
        const bucket = buckets.get(bucketTime);
        if (bucket) bucket.push(candle);
        else buckets.set(bucketTime, [candle]);
    }

    return [...buckets.entries()]
        .sort(([left], [right]) => left - right)
        .map(([time, bucket]) => {
            const ordered = bucket.sort((left, right) => left.time - right.time);
            return {
                time,
                open: ordered[0].open,
                high: Math.max(...ordered.map(candle => candle.high)),
                low: Math.min(...ordered.map(candle => candle.low)),
                close: ordered[ordered.length - 1].close,
                volume: ordered.reduce(
                    (total, candle) => total + (candle.volume || 0),
                    0
                )
            };
        });
}
