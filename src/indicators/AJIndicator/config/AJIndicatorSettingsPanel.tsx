//======================================================
// src\indicators\AJIndicator\config\AJIndicatorSettingsPanel.tsx
// TradingView Style Settings
// AJ(AI+SMC) SmartTrade
//
// AJIndicator
// │
// ├── config
// │     AJIndicatorSettingsPanel.tsx   ← UI (this file)
// │     AJRuntimeParameters.ts         ← Production + Developer
// │     AJSettingsBridge.ts            ← Applies settings
// │
// ├── store
// │     AJIndicatorSettingsStore.ts
// │
// └── runtime
//
// Compact layout: related filters sit side by side in rows. The popup uses the
// shared SettingsPopupFrame, so its header and the OK button are always visible
// and only the middle part scrolls.
// ======================================================

import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";

import {
    AJIndicatorSettingsStore
} from "../store/AJIndicatorSettingsStore";

import type {
    AJIndicatorSettings
} from "../store/AJIndicatorSettingsStore";

import {
    AJSettingsBridge
} from "./AJSettingsBridge";

import SettingsPopupFrame from "../../../components/SettingsPopupFrame";

//======================================================

interface Props{

    chartId:string;

    onClose:()=>void;

    /** Distance from the top of the window (px); the popup covers the area below it. */
    overlayTop?:number;

}

//======================================================
// SMALL LAYOUT HELPERS
//======================================================

const groupBox: CSSProperties = {
    border: "1px solid var(--border-secondary)",
    borderRadius: 6,
    padding: "8px 10px",
    minWidth: 0
};

const groupTitle: CSSProperties = {
    fontSize: 10.5,
    fontWeight: 700,
    letterSpacing: 0.6,
    opacity: 0.7,
    margin: "0 0 6px",
    textTransform: "uppercase"
};

const rowWrap: CSSProperties = {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "6px 14px"
};

const twoCols: CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
    gap: 8
};

const threeCols: CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: 8
};

const selectStyle: CSSProperties = {
    background:"var(--bg-input)",
    color:"var(--text-primary)",
    border:"1px solid var(--border-primary)",
    borderRadius:4,
    padding:"3px 6px",
    fontSize:12
};

const checkLabel: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    fontSize: 12,
    cursor: "pointer"
};

function Group({ title, children }: { title: string; children: ReactNode }) {
    return (
        <div style={groupBox}>
            <div style={groupTitle}>{title}</div>
            {children}
        </div>
    );
}

//======================================================
export default function AJSettingsPanel({

    chartId,
    onClose,
    overlayTop = 166
}:Props) {

    const [
        settings,
        setSettings
    ] = useState<AJIndicatorSettings>(

        AJIndicatorSettingsStore.get(
            chartId
        )
    );

    //--------------------------------------------------
    // UPDATE
    //--------------------------------------------------

    function update(
        value:
            Partial<AJIndicatorSettings>
    ) {
        const next = {
            ...settings,
            ...value
        };
        setSettings(
            next
        );
        AJIndicatorSettingsStore.set(
            chartId,
            next
        );
    }

    // Apply the settings to the runtime, then close (same as the old OK / X buttons).
    function applyAndClose() {
        AJSettingsBridge.apply(
            chartId
        );
        onClose();
    }

    function Chk(
        key: keyof AJIndicatorSettings,
        label: string,
        applyNow = false
    ): ReactNode {
        return (
            <label key={String(key)} style={checkLabel}>
                <input
                    type="checkbox"
                    checked={Boolean(settings[key])}
                    onChange={e=>{
                        update({
                            [key]: e.target.checked
                        });
                        if (applyNow) {
                            AJSettingsBridge.apply(chartId);
                        }
                    }}
                />
                {label}
            </label>
        );
    }

    //--------------------------------------------------
    // RENDER
    //--------------------------------------------------

    return (

        <SettingsPopupFrame
            title="AJ(AI+SMC)SmartTrade"
            top={overlayTop}
            width={760}
            onClose={applyAndClose}
        >

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>

                {/* FILTERS */}
                <Group title="📊 Filters">
                    <div style={rowWrap}>
                        {Chk("useVWAP", "VWAP")}
                        {Chk("useCVD", "CVD")}
                        {Chk("enableADXStrength", "ADX Strength")}
                        {Chk("enableAMDProtection", "AMD Protection")}
                        {Chk("enableCPRRejection", "CPR Rejection")}
                    </div>
                </Group>

                {/* TREND + RISK side by side */}
                <div style={twoCols}>

                    <Group title="Trend">
                        <div style={threeCols}>
                            <NumberInput
                                label="Bias SMA"
                                value={settings.biasSMA}
                                set={v=>
                                    update({
                                        biasSMA:v
                                    })
                                }
                            />
                            <NumberInput
                                label="EMA Fast"
                                value={settings.emaFast}
                                set={v=>
                                    update({
                                        emaFast:v
                                    })
                                }
                            />
                            <NumberInput
                                label="EMA Slow"
                                value={settings.emaSlow}
                                set={v=>
                                    update({
                                        emaSlow:v
                                    })
                                }
                            />
                        </div>
                    </Group>

                    <Group title="Risk">
                        <div style={threeCols}>
                            <NumberInput
                                label="SL ATR"
                                value={settings.slATR}
                                set={v=>
                                    update({
                                        slATR:v
                                    })
                                }
                            />
                            <NumberInput
                                label="ATR"
                                value={settings.atrLength}
                                set={v=>
                                    update({
                                        atrLength:v
                                    })
                                }
                            />
                            <NumberInput
                                label="CPR Buffer"
                                value={settings.cprBuffer}
                                set={v=>
                                    update({
                                        cprBuffer:v
                                    })
                                }
                            />
                        </div>
                    </Group>

                </div>

                {/* AI TRADE: engine mode, scalpers and profile in one block */}
                <Group title="🤖 AI Trade">
                    <div style={rowWrap}>

                        <select
                            value={settings.tradeEngineMode}
                            onChange={e=>{
                                update({
                                    tradeEngineMode:e.target.value as AJIndicatorSettings["tradeEngineMode"]
                                });

                                AJSettingsBridge.apply(

                                    chartId

                                );
                            }}
                            style={selectStyle}
                        >
                            <option value="SCORE">
                                SCORE — Intelligent AUTO
                            </option>

                            <option value="AI">
                                AI — Manual
                            </option>

                            <option value="AI_SMC">
                                AI + SMC — Manual
                            </option>
                        </select>

                        <InfoTip
                            text={
                                "SCORE — Intelligent AUTO: system automatically selects SCORE, AI or AI+SMC from market conditions.\n" +
                                "AI — Manual: explicitly forces AI calculation.\n" +
                                "AI + SMC — Manual: explicitly forces AI+SMC calculation.\n" +
                                "Advanced Crypto modifies calculation behaviour for supported crypto/gold/forex markets."
                            }
                        />

                        {Chk("scoreScalper", "SCORE SCALPER")}
                        {Chk("aiScalper", "AI SCALPER")}

                        <label style={checkLabel}>
                            <span>AI+SMC SCALPER</span>
                            <select
                                value={settings.smcProfile}
                                onChange={e=>{
                                    update({
                                        smcProfile: e.target.value as AJIndicatorSettings["smcProfile"]
                                    });
                                    AJSettingsBridge.apply(chartId);
                                }}
                                style={selectStyle}
                            >
                                <option value="SAFE">SAFE</option>
                                <option value="SWING">SWING</option>
                                <option value="SCALPER">SCALPER</option>
                            </select>
                            <InfoTip text="SAFE = Best for 15m+ higher quality swing trades.&#10;SWING = Balanced structure confirmation for 5m-15m.&#10;SCALPER = Fast SMC confirmation for 1m-5m entries." />
                        </label>

                        {Chk("enableAdvancedCrypto", "Advanced Crypto Mode", true)}

                    </div>
                </Group>

                {/* SYNC + DEVELOPER side by side */}
                <div style={twoCols}>

                    <Group title="Smart Trade Sync">
                        <label style={checkLabel}>
                            Sync Mode
                            <select
                                value={settings.syncMode}
                                onChange={e=>
                                    update({
                                        syncMode: e.target.value as AJIndicatorSettings["syncMode"]
                                    })
                                }
                                style={selectStyle}
                            >
                                <option value="NSE ↔ BN">NSE ↔ BN</option>
                                <option value="SPX ↔ BTC">SPX ↔ BTC</option>
                                <option value="NSE + SPX (ALL)">NSE + SPX (ALL)</option>
                                <option value="Sync OFF">Sync OFF</option>
                            </select>
                            <InfoTip text="NSE ↔ BN = NIFTY/SENSEX with BANKNIFTY sync.&#10;SPX ↔ BTC = BTC with S&amp;P500 sync.&#10;NSE + SPX (ALL) = both sync engines enabled.&#10;Sync OFF = local chart execution only." />
                        </label>
                    </Group>

                    <Group title="🛠 Developer Testing Mode">
                        {Chk("developerRuntimeOverride", "Developer Runtime Override", true)}
                    </Group>

                </div>

                {/* VISIBILITY */}
                <Group title="📊 Visibility">
                    <div style={rowWrap}>
                        {Chk("showZones", "Zones")}
                        {Chk("showRRPosition", "RR Position")}
                    </div>
                </Group>

            </div>

        </SettingsPopupFrame>

    );

}

//======================================================
// INFO TOOLTIP
//======================================================

function InfoTip({ text }: { text: string }) {

    return (
        <span
            title={text.replace(/&#10;/g, "\n").replace(/&amp;/g, "&")}
            style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 15,
                height: 15,
                borderRadius: "50%",
                border: "1px solid var(--border-primary)",
                color: "var(--text-muted)",
                fontSize: 10,
                cursor: "help",
                userSelect: "none"
            }}
        >
            i
        </span>
    );
}

//======================================================
// NUMBER FIELD
//======================================================

function NumberInput({
    label,
    value,
    set
}:{
    label:string;
    value:number;
    set:(v:number)=>void;
}) {

    return (
        <label
            style={{
                display:"flex",
                flexDirection:"column",
                gap:2,
                fontSize:11,
                minWidth:0,
                color:"var(--text-primary)"
            }}
        >
            {label}
            <input
                type="number"
                value={value}
                onChange={e=>
                    set(
                        Number(
                            e.target.value
                        )
                    )
                }
                style={{
                    width:"100%",
                    boxSizing:"border-box",
                    background:"var(--bg-input)",
                    color:"var(--text-primary)",
                    border:"1px solid var(--border-primary)",
                    borderRadius:4,
                    padding:"3px 6px",
                    fontSize:12
                }}
            />
        </label>
    );
}
