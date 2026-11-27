// File : src/indicators/_catalog/IndicatorCatalog.ts
//======================================================
// Auto-registration catalogue.
//
// Vite's import.meta.glob loads every .ts file directly inside
// src/indicators/ at build time. A file that exports a valid `meta` and
// `plot` (see IndicatorMeta.ts) becomes a catalogue entry - no manual
// registration. The existing hard-wired indicators are listed in
// LEGACY_INDICATORS until they get their own `meta`.
//======================================================
import {
    INDICATOR_CATEGORIES,
    type IndicatorCategory,
    type IndicatorMeta,
    type IndicatorModule,
    type IndicatorParam,
    type IndicatorParams
} from "./IndicatorMeta";

//--------------------------------------------------
// discovery
//--------------------------------------------------
export interface ModuleEntry {
    kind: "module";
    id: string;
    meta: IndicatorMeta;
    plot: IndicatorModule["plot"];
    source: string;
}

export interface LegacyEntry {
    kind: "legacy";
    id: string;                          // the ChartIndicators key, e.g. "ema"
    label: string;
    category: IndicatorCategory;
}

export type IndicatorEntry = ModuleEntry | LegacyEntry;

function validMeta(m: unknown): m is IndicatorMeta {
    if (!m || typeof m !== "object") return false;
    const x = m as Record<string, unknown>;
    return (
        typeof x.id === "string" && x.id.length > 0 &&
        typeof x.name === "string" && x.name.length > 0 &&
        (INDICATOR_CATEGORIES as readonly string[]).includes(String(x.category)) &&
        (x.pane === "overlay" || x.pane === "separate")
    );
}

/** Pure function so it can be tested without Vite. */
export function buildCatalog(
    found: Record<string, Record<string, unknown>>
): { entries: ModuleEntry[]; problems: string[] } {
    const entries: ModuleEntry[] = [];
    const problems: string[] = [];
    const seen = new Map<string, string>();

    for (const path of Object.keys(found).sort()) {
        const mod = found[path];
        if (!("meta" in mod)) continue;                     // helper / engine file: ignore silently
        if (!validMeta(mod.meta)) { problems.push(`${path}: invalid "meta" export`); continue; }
        if (typeof mod.plot !== "function") { problems.push(`${path}: "meta" found but no plot() function`); continue; }
        const dupOf = seen.get(mod.meta.id);
        if (dupOf) { problems.push(`${path}: duplicate indicator id "${mod.meta.id}" (already used by ${dupOf})`); continue; }
        seen.set(mod.meta.id, path);
        entries.push({
            kind: "module",
            id: mod.meta.id,
            meta: mod.meta,
            plot: mod.plot as IndicatorModule["plot"],
            source: path
        });
    }
    entries.sort((a, b) => a.meta.name.localeCompare(b.meta.name));
    return { entries, problems };
}

const found = import.meta.glob<Record<string, unknown>>("../*.ts", { eager: true });
const built = buildCatalog(found);
if (built.problems.length) console.warn("[IndicatorCatalog]", built.problems.join("\n"));

export const MODULE_INDICATORS: readonly ModuleEntry[] = built.entries;
export const CATALOG_PROBLEMS: readonly string[] = built.problems;

/** The indicators that are already hard-wired in ChartIndicatorMenu / ChartEngine. */
export const LEGACY_INDICATORS: readonly LegacyEntry[] = [
    { kind: "legacy", id: "ema", label: "EMA 9/21", category: "Trend" },
    { kind: "legacy", id: "vwap", label: "VWAP", category: "Volume" },
    { kind: "legacy", id: "supertrend", label: "SuperTrend", category: "Trend" },
    { kind: "legacy", id: "rsi", label: "RSI", category: "Momentum" },
    { kind: "legacy", id: "atr", label: "ATR", category: "Volatility" },
    { kind: "legacy", id: "adx", label: "ADX", category: "Trend" },
    { kind: "legacy", id: "ajindicator", label: "AJ-IND", category: "Custom" },
    { kind: "legacy", id: "ajspotsniper", label: "AJ-SPOT+SNIPER", category: "Custom" }
];

//--------------------------------------------------
// groups: All, Custom, Trend, Momentum, Volatility, Volume, Favorites
//--------------------------------------------------
export const CATALOG_GROUPS = ["All", "Custom", "Trend", "Momentum", "Volatility", "Volume", "Favorites"] as const;
export type CatalogGroup = typeof CATALOG_GROUPS[number];

export function entryLabel(e: IndicatorEntry): string {
    return e.kind === "module" ? e.meta.name : e.label;
}

export function entryCategory(e: IndicatorEntry): IndicatorCategory {
    return e.kind === "module" ? e.meta.category : e.category;
}

export function allEntries(): IndicatorEntry[] {
    return [...LEGACY_INDICATORS, ...MODULE_INDICATORS];
}

export function entriesForGroup(group: CatalogGroup, favorites: readonly string[]): IndicatorEntry[] {
    const all = allEntries();
    if (group === "All") return all;
    if (group === "Favorites") return all.filter(e => favorites.includes(e.id));
    return all.filter(e => entryCategory(e) === group);
}

//--------------------------------------------------
// parameters: defaults + validation from the meta schema
//--------------------------------------------------
export function resolveParams(
    schema: readonly IndicatorParam[] | undefined,
    stored?: Record<string, unknown>
): IndicatorParams {
    const out: IndicatorParams = {};
    for (const p of schema ?? []) {
        const raw = stored?.[p.key];
        if (p.type === "number") {
            const n = Number(raw);
            let v = Number.isFinite(n) && raw !== null && raw !== "" ? n : Number(p.default);
            if (p.min !== undefined) v = Math.max(p.min, v);
            if (p.max !== undefined) v = Math.min(p.max, v);
            const step = p.step ?? 1;
            out[p.key] = step >= 1 ? Math.round(v) : v;
        } else if (p.type === "boolean") {
            out[p.key] = typeof raw === "boolean" ? raw : Boolean(p.default);
        } else {
            const ok = typeof raw === "string" && (p.options ?? []).includes(raw);
            out[p.key] = ok ? (raw as string) : String(p.default);
        }
    }
    return out;
}

//--------------------------------------------------
// small persisted stores (useSyncExternalStore compatible)
//--------------------------------------------------
const FAV_KEY = "aj-indicator-favorites-v1";
const PARAMS_KEY = "aj-catalog-indicator-params-v1";

function readJson<T>(key: string, fallback: T): T {
    try {
        if (typeof window === "undefined") return fallback;
        const raw = window.localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as T) : fallback;
    } catch { return fallback; }
}

function writeJson(key: string, value: unknown): void {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* memory state stays usable */ }
}

let favorites: readonly string[] = (() => {
    const v = readJson<unknown>(FAV_KEY, []);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
})();
const favListeners = new Set<() => void>();

export const IndicatorFavoritesStore = {
    getSnapshot: (): readonly string[] => favorites,
    subscribe(listener: () => void) {
        favListeners.add(listener);
        return () => { favListeners.delete(listener); };
    },
    toggle(id: string) {
        favorites = favorites.includes(id) ? favorites.filter(x => x !== id) : [...favorites, id];
        writeJson(FAV_KEY, favorites);
        favListeners.forEach(l => l());
    }
};

let storedParams: Readonly<Record<string, Record<string, unknown>>> =
    readJson<Record<string, Record<string, unknown>>>(PARAMS_KEY, {});
const paramListeners = new Set<() => void>();

export const CatalogParamsStore = {
    getSnapshot: () => storedParams,
    subscribe(listener: () => void) {
        paramListeners.add(listener);
        return () => { paramListeners.delete(listener); };
    },
    /** Validated parameters for one indicator (defaults filled in). */
    get(entry: ModuleEntry): IndicatorParams {
        return resolveParams(entry.meta.params, storedParams[entry.id]);
    },
    update(entry: ModuleEntry, patch: Record<string, unknown>) {
        storedParams = { ...storedParams, [entry.id]: { ...storedParams[entry.id], ...patch } };
        writeJson(PARAMS_KEY, storedParams);
        paramListeners.forEach(l => l());
    },
    reset(entry: ModuleEntry) {
        const next = { ...storedParams };
        delete next[entry.id];
        storedParams = next;
        writeJson(PARAMS_KEY, storedParams);
        paramListeners.forEach(l => l());
    }
};

//--------------------------------------------------
// which catalogue indicators are switched on, per chart (kept apart from
// ChartIndicators / WorkspaceStore so saved workspaces are not touched)
//--------------------------------------------------
const ENABLED_KEY = "aj-catalog-enabled-v1";
const NO_IDS: readonly string[] = [];

let enabledByChart: Readonly<Record<string, readonly string[]>> = (() => {
    const v = readJson<unknown>(ENABLED_KEY, {});
    const out: Record<string, readonly string[]> = {};
    if (v && typeof v === "object") {
        for (const [chartId, ids] of Object.entries(v as Record<string, unknown>)) {
            if (Array.isArray(ids)) out[chartId] = ids.filter((x): x is string => typeof x === "string");
        }
    }
    return out;
})();
const enabledListeners = new Set<() => void>();

export const CatalogEnabledStore = {
    getSnapshot: () => enabledByChart,
    subscribe(listener: () => void) {
        enabledListeners.add(listener);
        return () => { enabledListeners.delete(listener); };
    },
    idsFor(chartId: string): readonly string[] {
        return enabledByChart[chartId] ?? NO_IDS;
    },
    toggle(chartId: string, id: string) {
        const cur = enabledByChart[chartId] ?? NO_IDS;
        const next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
        enabledByChart = { ...enabledByChart, [chartId]: next };
        writeJson(ENABLED_KEY, enabledByChart);
        enabledListeners.forEach(l => l());
    }
};

//--------------------------------------------------
// short status messages from indicators ("No volume data on this feed"), per chart
//--------------------------------------------------
let notices: Readonly<Record<string, Readonly<Record<string, string>>>> = {};
const noticeListeners = new Set<() => void>();

export const CatalogNoticeStore = {
    getSnapshot: () => notices,
    subscribe(listener: () => void) {
        noticeListeners.add(listener);
        return () => { noticeListeners.delete(listener); };
    },
    set(chartId: string, id: string, text: string | undefined) {
        const cur = notices[chartId]?.[id];
        if (cur === text) return;                       // no change -> no re-render
        const forChart = { ...notices[chartId] };
        if (text === undefined) delete forChart[id]; else forChart[id] = text;
        notices = { ...notices, [chartId]: forChart };
        noticeListeners.forEach(l => l());
    }
};
