//==================================================
// src/components/MasterDataAlerts.tsx
//==================================================
// Broker master-contract update alerts for the shared master header.
//
//  - One shared store polls GET /api/master-data-alerts (every 60 s and on
//    window focus) no matter how many components use it.
//  - MasterDataBrokerLine  : small status line inside each broker card.
//  - MasterDataAlertSection: list shown inside the bell dropdown.
//  - MasterDataAlertToasts : ONE-TIME popup per update (remembered in
//    localStorage, so a page reload never shows it again).
//==================================================

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, X } from "lucide-react";

//--------------------------------------------------
// Types
//--------------------------------------------------

export type MasterDataAlert = {
  id: string;
  broker: string;
  label: string;
  message: string;
  count?: number | null;
  sources?: Record<string, number>;
  firstAt: string;
  updatedAt: string;
};

type StoreState = {
  alerts: MasterDataAlert[];
  toasts: MasterDataAlert[];
  read: ReadonlySet<string>;
  loaded: boolean;
  todayKey: string;
};

//--------------------------------------------------
// IST formatting helpers (pure)
//--------------------------------------------------

const IST = "Asia/Kolkata";

function istDateKey(ms: number): string {
  return new Date(ms).toLocaleDateString("en-CA", { timeZone: IST });
}

function istTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-GB", {
    timeZone: IST,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function istDay(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", {
    timeZone: IST,
    day: "2-digit",
    month: "short",
  });
}

function istFull(ms: number): string {
  return `${new Date(ms).toLocaleString("en-GB", {
    timeZone: IST,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })} IST`;
}

function describeCount(alert: MasterDataAlert): string | null {
  const entries = Object.entries(alert.sources ?? {});
  if (entries.length > 1) {
    return entries.map(([name, value]) => `${name} ${value.toLocaleString("en-IN")}`).join(" · ");
  }
  if (typeof alert.count === "number") return `${alert.count.toLocaleString("en-IN")} contracts`;
  return null;
}

//--------------------------------------------------
// Shared store
//--------------------------------------------------

const ENDPOINT = "/api/master-data-alerts";
const POLL_MS = 60_000;
const FETCH_TIMEOUT_MS = 10_000;
const TOAST_MS = 12_000;
const TOAST_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const READ_KEY = "aj.masterData.read.v1";
const POPUP_KEY = "aj.masterData.popup.v1";

let state: StoreState = {
  alerts: [],
  toasts: [],
  read: new Set<string>(),
  loaded: false,
  todayKey: "",
};
let signature = "";
let timer: number | undefined;
let inFlight = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function loadIds(key: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

function saveIds(key: string, ids: Set<string>) {
  try {
    window.localStorage.setItem(key, JSON.stringify([...ids].slice(-100)));
  } catch {
    /* storage may be unavailable; alerts simply may show again */
  }
}

function isAlert(value: unknown): value is MasterDataAlert {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.id === "string" &&
    typeof r.broker === "string" &&
    typeof r.label === "string" &&
    typeof r.message === "string" &&
    typeof r.firstAt === "string" &&
    typeof r.updatedAt === "string"
  );
}

async function poll() {
  if (inFlight) return;
  inFlight = true;
  const controller = new AbortController();
  const abortTimer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(ENDPOINT, {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) return; // signed out / temporary error: keep what we have

    const data: unknown = await response.json();
    const payload = data as { success?: unknown; alerts?: unknown };
    if (payload?.success !== true || !Array.isArray(payload.alerts)) return;

    const alerts = payload.alerts.filter(isAlert);
    const todayKey = istDateKey(Date.now());
    const nextSignature = JSON.stringify(alerts);

    // One-time popup: any alert id never popped before in this browser.
    const popped = loadIds(POPUP_KEY);
    const fresh = alerts.filter((a) => !popped.has(a.id));
    let toasts = state.toasts;
    if (fresh.length > 0) {
      fresh.forEach((a) => popped.add(a.id));
      saveIds(POPUP_KEY, popped);
      const cutoff = Date.now() - TOAST_MAX_AGE_MS;
      const show = fresh.filter((a) => Date.parse(a.updatedAt) >= cutoff);
      if (show.length > 0) toasts = [...toasts, ...show];
    }

    if (!state.loaded || nextSignature !== signature || toasts !== state.toasts || todayKey !== state.todayKey) {
      signature = nextSignature;
      state = { ...state, alerts, toasts, loaded: true, todayKey };
      emit();
    }
  } catch {
    /* network error: keep the previous snapshot */
  } finally {
    window.clearTimeout(abortTimer);
    inFlight = false;
  }
}

function onFocus() {
  void poll();
}

function onVisibility() {
  if (document.visibilityState === "visible") void poll();
}

function start() {
  state = { ...state, read: loadIds(READ_KEY) };
  void poll();
  timer = window.setInterval(() => void poll(), POLL_MS);
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisibility);
}

function stop() {
  if (timer !== undefined) window.clearInterval(timer);
  timer = undefined;
  window.removeEventListener("focus", onFocus);
  document.removeEventListener("visibilitychange", onVisibility);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

function getSnapshot(): StoreState {
  return state;
}

function markAllRead() {
  const ids = new Set(state.read);
  let changed = false;
  for (const alert of state.alerts) {
    if (!ids.has(alert.id)) {
      ids.add(alert.id);
      changed = true;
    }
  }
  if (changed || state.toasts.length > 0) {
    if (changed) saveIds(READ_KEY, ids);
    state = { ...state, read: ids, toasts: [] };
    emit();
  }
}

function dismissToast(id: string) {
  if (!state.toasts.some((t) => t.id === id)) return;
  state = { ...state, toasts: state.toasts.filter((t) => t.id !== id) };
  emit();
}

//--------------------------------------------------
// Hook
//--------------------------------------------------

function brokerKey(brokerIds?: readonly string[]): string {
  return brokerIds ? brokerIds.join(",") : "*";
}

function allowedSet(key: string): Set<string> | null {
  return key === "*" ? null : new Set(key.split(",").filter(Boolean));
}

/** Alerts (one per broker), optionally limited to the brokers shown in the header. */
export function useMasterDataAlerts(brokerIds?: readonly string[]) {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const key = brokerKey(brokerIds);

  return useMemo(() => {
    const allowed = allowedSet(key);
    const alerts = allowed ? snapshot.alerts.filter((a) => allowed.has(a.broker)) : snapshot.alerts;
    return {
      alerts,
      loaded: snapshot.loaded,
      todayKey: snapshot.todayKey,
      unreadCount: alerts.filter((a) => !snapshot.read.has(a.id)).length,
      markAllRead,
    };
  }, [snapshot, key]);
}

//--------------------------------------------------
// Broker card line  ("Master ✓ 08:30")
//--------------------------------------------------

/** Renders a <small> that inherits the broker card's existing status-line styling. */
export function MasterDataBrokerLine({ broker }: { broker: string }) {
  const { alerts, todayKey } = useMasterDataAlerts();
  const alert = alerts.find((a) => a.broker === broker);
  const ms = alert ? Date.parse(alert.updatedAt) : Number.NaN;
  const known = alert !== undefined && Number.isFinite(ms);
  const today = known && istDateKey(ms) === todayKey;

  const text = !known ? "Master · no update" : today ? `Master ✓ ${istTime(ms)}` : `Master · ${istDay(ms)}`;
  const color = !known ? undefined : today ? "#17d99a" : "#eab308";
  const title = known
    ? `${alert.message} · ${istFull(ms)}${describeCount(alert) ? ` · ${describeCount(alert)}` : ""}`
    : "No master contract download has been recorded since alerts were enabled";

  return (
    <small data-master-data-broker={broker} title={title} style={color ? { color } : undefined}>
      {text}
    </small>
  );
}

//--------------------------------------------------
// Bell dropdown section
//--------------------------------------------------

export function MasterDataAlertSection({ alerts }: { alerts: MasterDataAlert[] }) {
  if (alerts.length === 0) return null;

  return (
    <section aria-label="Broker master contract data" style={{ display: "grid", gap: 8, marginBottom: 10 }}>
      <div
        style={{
          padding: "4px 6px 0",
          fontSize: 10,
          fontWeight: 800,
          letterSpacing: ".08em",
          textTransform: "uppercase",
          color: "#91a8c7",
        }}
      >
        Master contract data
      </div>
      {alerts.map((alert) => {
        const ms = Date.parse(alert.updatedAt);
        const detail = describeCount(alert);
        return (
          <article
            key={alert.id}
            style={{
              padding: 12,
              border: "1px solid rgba(23,217,154,.35)",
              borderRadius: 10,
              background: "rgba(10,32,40,.7)",
              display: "grid",
              gap: 6,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <strong style={{ fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6 }}>
                <CheckCircle2 size={14} color="#17d99a" />
                {alert.message}
              </strong>
              <span style={{ fontSize: 10, color: "#91a8c7", whiteSpace: "nowrap" }}>
                {Number.isFinite(ms) ? istFull(ms) : ""}
              </span>
            </div>
            {detail && <p style={{ margin: 0, fontSize: 12, color: "#cbd5e1", lineHeight: 1.5 }}>{detail}</p>}
          </article>
        );
      })}
    </section>
  );
}

//--------------------------------------------------
// One-time popup
//--------------------------------------------------

function MasterDataToast({ item, onOpen }: { item: MasterDataAlert; onOpen?: () => void }) {
  const id = item.id;

  useEffect(() => {
    const handle = window.setTimeout(() => dismissToast(id), TOAST_MS);
    return () => window.clearTimeout(handle);
  }, [id]);

  const ms = Date.parse(item.updatedAt);
  const detail = describeCount(item);

  return (
    <div
      role="status"
      style={{
        display: "grid",
        gap: 6,
        padding: "12px 14px",
        border: "1px solid #263b58",
        borderLeft: "4px solid #17d99a",
        borderRadius: 12,
        background: "#0b1424",
        color: "#e8eef9",
        boxShadow: "0 18px 55px #0009",
        fontFamily: "inherit",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
        <strong style={{ fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6 }}>
          <CheckCircle2 size={15} color="#17d99a" />
          {item.message}
        </strong>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => dismissToast(id)}
          style={{ display: "grid", placeItems: "center", width: 22, height: 22, padding: 0, border: 0, background: "transparent", color: "#91a8c7", cursor: "pointer" }}
        >
          <X size={14} />
        </button>
      </div>
      <div style={{ fontSize: 11, color: "#91a8c7" }}>
        {Number.isFinite(ms) ? istFull(ms) : ""}
        {detail ? ` · ${detail}` : ""}
      </div>
      {onOpen && (
        <button
          type="button"
          onClick={() => {
            dismissToast(id);
            onOpen();
          }}
          style={{ justifySelf: "start", padding: "4px 10px", borderRadius: 6, border: 0, background: "#1e3a5f", color: "#93c5fd", fontSize: 11, cursor: "pointer" }}
        >
          View in notifications
        </button>
      )}
    </div>
  );
}

export function MasterDataAlertToasts({
  brokerIds,
  onOpen,
}: {
  brokerIds?: readonly string[];
  onOpen?: () => void;
}) {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const key = brokerKey(brokerIds);

  const visible = useMemo(() => {
    const allowed = allowedSet(key);
    return allowed ? snapshot.toasts.filter((t) => allowed.has(t.broker)) : snapshot.toasts;
  }, [snapshot.toasts, key]);

  if (visible.length === 0 || typeof document === "undefined") return null;

  return createPortal(
    <div
      aria-label="Master contract data updates"
      style={{
        position: "fixed",
        top: 76,
        right: 20,
        zIndex: 20002,
        width: 380,
        maxWidth: "calc(100vw - 24px)",
        display: "grid",
        gap: 8,
      }}
    >
      {visible.map((item) => (
        <MasterDataToast key={item.id} item={item} onOpen={onOpen} />
      ))}
    </div>,
    document.body
  );
}
