//======================================================
// src/charts/TradeLevelRenderer.ts
// Institutional Trade Level Renderer
// Phase 13
//======================================================

export interface TradeLevel {

    id: string;
    title: string;
    price: number;
    color: string;
    lineWidth: number;
    lineStyle:
        "solid"
        | "dashed"
        | "dotted";
}


export interface TradeLevels {
    levels: TradeLevel[];

}

export interface RuntimeTrade {
    executionAllowed?: boolean;
    engineState?: string;
    entryPrice?: number;
    stopLoss?: number;
    tp1?: number;
    tp2?: number;
    tp3?: number;
    tp1Hit?: boolean;
    tp2Hit?: boolean;
    tp3Hit?: boolean;
    stopLossHit?: boolean;
    trailingActive?: boolean;
    trailingStop?: number | null;
    trailingMode?: string;
    reEntryPrice?: number | null;
    reEntryStopLoss?: number | null;
    showRRPosition?: boolean;
}


//======================================================

export class TradeLevelRenderer {

    //--------------------------------------------------
    // BUILD LEVELS
    //--------------------------------------------------

    static build(
        runtime: RuntimeTrade
    ): TradeLevels {

        const levels:
            TradeLevel[] = [];

        //--------------------------------------------------
        // BLOCK INVALID LEVEL DRAWING
        //--------------------------------------------------

        // AJ FIX: draw ENTRY/SL/TP ONLY when the lifecycle has
        // actually executed a trade (EXECUTED / MANAGE), or when
        // authority is passing right now (imminent execution).
        const stateStr =
            String(
                (runtime as any).engineState ??
                ""
            ).toUpperCase();

        // AJ: trade is over once the lifecycle says CLOSED - never draw its lines
        if (stateStr === "CLOSED") {
            return {
                levels: []
            };
        }
        const tradeActive =
            stateStr === "EXECUTED" ||
            stateStr === "MANAGE";

        if(
            !runtime.executionAllowed &&
            !tradeActive
        ){
            return {
                levels:[]
            };
        }

        //--------------------------------------------------
        // ENTRY
        //--------------------------------------------------

        if (
            runtime.entryPrice != null
        ) {
            levels.push({
                id: "ENTRY",
                title: `ENTRY  ${runtime.entryPrice?.toFixed(2)}`,
                price: runtime.entryPrice,
                color: "#00C853",
                lineWidth: 2,
                lineStyle: "solid"
            });
        }

        //--------------------------------------------------
        // STOP LOSS
        //--------------------------------------------------

        if (
            runtime.stopLoss != null
        ) {
            levels.push({
                id: "SL",
                title: `SL  ${runtime.stopLoss?.toFixed(2)}`,
                price: runtime.stopLoss,
                color: "#FF1744",
                lineWidth: 2,
                lineStyle: "solid"
            });
        }

        //--------------------------------------------------
        // TARGET 1
        //--------------------------------------------------

        if (
            runtime.tp1 != null
        ) {
            levels.push({
                id: "TP1",
                title: `TP1  ${runtime.tp1?.toFixed(2)}`,
                price: runtime.tp1,
                color: "#00E676",
                lineWidth: 1,
                lineStyle: "dashed"
            });
        }

        //--------------------------------------------------
        // TARGET 2
        //--------------------------------------------------

        if (
            runtime.tp2 != null
        ) {
            levels.push({
                id: "TP2",
                title: `TP2  ${runtime.tp2?.toFixed(2)}`,
                price: runtime.tp2,
                color: "#00E676",
                lineWidth: 1,
                lineStyle: "dashed"
            });
        }

        //--------------------------------------------------
        // TARGET 3
        //--------------------------------------------------

        if (
            runtime.tp3 != null
        ) {
            levels.push({
                id: "TP3",
                title: `TP3  ${runtime.tp3?.toFixed(2)}`,
                price: runtime.tp3,
                color: "#00E676",
                lineWidth: 1,
                lineStyle: "dashed"
            });
        }

        //--------------------------------------------------
        // AJ TRADE-MGMT: HIT labels, trailing SL, re-entry
        //--------------------------------------------------
        const mg: any = runtime;

        const markHit = (id: string, hit: boolean) => {
            const lv = levels.find(l => l.id === id);
            if (lv && hit) {
                lv.title = `${id} HIT  ${lv.price.toFixed(2)}`;
                lv.lineStyle = "solid";
                lv.lineWidth = 2;
            }
        };

        markHit("TP1", mg.tp1Hit === true);
        markHit("TP2", mg.tp2Hit === true);
        markHit("TP3", mg.tp3Hit === true);
        markHit("SL", mg.stopLossHit === true);

        const trailPx = Number(mg.trailingStop);
        if (mg.trailingActive === true && Number.isFinite(trailPx) && trailPx > 0) {
            levels.push({
                id: "TRAIL_SL",
                title: `TRAIL SL (${mg.trailingMode ?? "-"})  ${trailPx.toFixed(2)}`,
                price: trailPx,
                color: "#FFA000",
                lineWidth: 2,
                lineStyle: "dashed"
            });
        }

        const rePx = Number(mg.reEntryPrice);
        if (Number.isFinite(rePx) && rePx > 0) {
            levels.push({
                id: "RE_ENTRY",
                title: `RE-ENTRY  ${rePx.toFixed(2)}`,
                price: rePx,
                color: "#40C4FF",
                lineWidth: 1,
                lineStyle: "dotted"
            });
        }

        const reSlPx = Number(mg.reEntryStopLoss);
        if (Number.isFinite(reSlPx) && reSlPx > 0) {
            levels.push({
                id: "RE_SL",
                title: `RE-SL  ${reSlPx.toFixed(2)}`,
                price: reSlPx,
                color: "#FF80AB",
                lineWidth: 1,
                lineStyle: "dotted"
            });
        }

        //--------------------------------------------------
        // AJ RR POSITION: risk / reward labels (toggle driven)
        //--------------------------------------------------
        if (mg.showRRPosition !== false) {
            const rrEntry = Number(mg.entryPrice);
            const rrSl = Number(mg.stopLoss);
            const rrTpId = mg.tp3 ? "TP3" : mg.tp2 ? "TP2" : "TP1";
            const rrTp = Number(mg.tp3 ?? mg.tp2 ?? mg.tp1);

            if (rrEntry > 0 && rrSl > 0 && rrTp > 0) {
                const rrRisk = Math.abs(rrEntry - rrSl);
                const rrReward = Math.abs(rrTp - rrEntry);

                if (rrRisk > 0) {
                    const slLevel = levels.find(l => l.id === "SL");
                    const tpLevel = levels.find(l => l.id === rrTpId);

                    if (slLevel) {
                        slLevel.title += `  risk ${((rrRisk / rrEntry) * 100).toFixed(2)}%`;
                    }
                    if (tpLevel) {
                        tpLevel.title += `  RR 1:${(rrReward / rrRisk).toFixed(2)}`;
                    }
                }
            }
        }

        return {
            levels
        };
    }

    //--------------------------------------------------
    // CLEAR
    //--------------------------------------------------
    static empty():
        TradeLevels {
        return {
            levels: []
        };
    }
}