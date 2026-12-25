//==================================================
// src/components/MasterDataAlerts.tsx        AJ_MASTER_DATA_ALERT_V2
//==================================================
// Broker master-contract update alerts for the shared master header.
//
//  - One shared store polls GET /api/master-data-alerts (every 60 s and on
//    window focus) no matter how many components use it.
//  - MasterDataAlertToasts : ONE-TIME popup per update, green like the
//    "Login successful" message; disappears by itself after a few seconds.
//    Remembered in localStorage, so a reload never shows it again.
//  - MasterDataAlertSection: the alerts inside the bell dropdown. Each one
//    is UNREAD until the user presses "Mark as read" (or the dropdown's
//    "Mark all read").
//  - Nothing is shown on the broker connection cards.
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
};

//--------------------------------------------------
// IST formatting helper (pure)
//--------------------------------------------------

const IST = "Asia/Kolkata";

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
const TOAST_MS = 6_000;
const TOAST_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const READ_KEY = "aj.masterData.read.v1";
const POPUP_KEY = "aj.masterData.popup.v1";

let state: StoreState = {
  alerts: [],
  toasts: [],
  read: new Set<string>(),
  loaded: false,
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
    const nextSignature = JSON.stringify(alerts);

    // One-time popup: any alert id never popped before in this browser.
    const popped = loadIds(POPUP_KEY);
    const fresh = alerts.filter((a) => !popped.has(a.id));
    let toasts = state.toasts;
    if (fresh.length > 0) {
      fresh.forEach((a) => popped.add(a.id));
      saveIds(POPUP_KEY, popped);
      const cutoff = Date.now() - TOAST_MAX_AGE_MS;
      const show = fresh.filter((a) => Date.parse(a.updatedAt) >= cutoff && !state.read.has(a.id));
      if (show.length > 0) toasts = [...toasts, ...show];
    }

    if (!state.loaded || nextSignature !== signature || toasts !== state.toasts) {
      signature = nextSignature;
      state = { ...state, alerts, toasts, loaded: true };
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

function markRead(ids: readonly string[]) {
  const next = new Set(state.read);
  let changed = false;
  for (const id of ids) {
    if (!next.has(id)) {
      next.add(id);
      changed = true;
    }
  }
  const toasts = state.toasts.filter((t) => !ids.includes(t.id));
  if (changed || toasts.length !== state.toasts.length) {
    if (changed) saveIds(READ_KEY, next);
    state = { ...state, read: next, toasts };
    emit();
  }
}

function markAllRead() {
  markRead(state.alerts.map((a) => a.id));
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
// This shared-store hook intentionally lives alongside its alert UI components.
// eslint-disable-next-line react-refresh/only-export-components
export function useMasterDataAlerts(brokerIds?: readonly string[]) {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const key = brokerKey(brokerIds);

  return useMemo(() => {
    const allowed = allowedSet(key);
    const alerts = allowed ? snapshot.alerts.filter((a) => allowed.has(a.broker)) : snapshot.alerts;
    return {
      alerts,
      loaded: snapshot.loaded,
      unreadCount: alerts.filter((a) => !snapshot.read.has(a.id)).length,
      markAllRead,
    };
  }, [snapshot, key]);
}

//--------------------------------------------------
// Bell dropdown section
//--------------------------------------------------

export function MasterDataAlertSection({ alerts }: { alerts: MasterDataAlert[] }) {
  const { read } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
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
          color: "var(--text-muted)",
        }}
      >
        Master contract data
      </div>
      {alerts.map((alert) => {
        const ms = Date.parse(alert.updatedAt);
        const detail = describeCount(alert);
        const unread = !read.has(alert.id);
        return (
          <article
            key={alert.id}
            style={{
              padding: 12,
              border: unread ? "1px solid rgba(23,217,154,.65)" : "1px solid var(--chart-border)",
              borderRadius: 10,
              background: "var(--bg-panel)",
              opacity: 1,
              display: "grid",
              gap: 6,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <strong style={{ fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6 }}>
                <CheckCircle2 size={14} color={unread ? "#17d99a" : "#91a8c7"} />
                {alert.message}
              </strong>
              <span style={{ fontSize: 10, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                {Number.isFinite(ms) ? istFull(ms) : ""}
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 12, color: "var(--text-heading)" }}>{detail ?? ""}</span>
              {unread ? (
                <button
                  type="button"
                  onClick={() => markRead([alert.id])}
                  style={{
                    padding: "4px 10px",
                    borderRadius: 6,
                    border: "1px solid var(--chart-border)",
                    background: "var(--bg-dropdown)",
                    color: "var(--text-heading)",
                    fontSize: 11,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  Mark as read
                </button>
              ) : (
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Read</span>
              )}
            </div>
          </article>
        );
      })}
    </section>
  );
}

//--------------------------------------------------
// One-time popup (green, like "Login successful")
//--------------------------------------------------

function MasterDataToast({ item, onOpen }: { item: MasterDataAlert; onOpen?: () => void }) {
  const id = item.id;

  useEffect(() => {
    const handle = window.setTimeout(() => dismissToast(id), TOAST_MS);
    return () => window.clearTimeout(handle);
  }, [id]);

  return (
    <div
      role="status"
      onClick={
        onOpen
          ? () => {
              dismissToast(id);
              onOpen();
            }
          : undefined
      }
      title={onOpen ? "Click to view in notifications" : undefined}
      style={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "14px 20px",
        border: "1px solid #bfe9d0",
        borderRadius: 14,
        background: "#eafbf1",
        color: "#16803c",
        boxShadow: "0 12px 32px rgba(0,0,0,.28)",
        fontFamily: "inherit",
        cursor: onOpen ? "pointer" : "default",
      }}
    >
      <CheckCircle2 size={20} />
      <span style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.3 }}>{item.message}</span>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={(event: { stopPropagation: () => void }) => {
          event.stopPropagation();
          dismissToast(id);
        }}
        style={{
          position: "absolute",
          top: -9,
          left: -9,
          display: "grid",
          placeItems: "center",
          width: 20,
          height: 20,
          padding: 0,
          border: "1px solid #bfe9d0",
          borderRadius: "50%",
          background: "#ffffff",
          color: "#16803c",
          cursor: "pointer",
        }}
      >
        <X size={12} />
      </button>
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
        top: 104,
        right: 24,
        zIndex: 20002,
        maxWidth: "calc(100vw - 48px)",
        display: "grid",
        justifyItems: "end",
        gap: 12,
      }}
    >
      {visible.map((item) => (
        <MasterDataToast key={item.id} item={item} onOpen={onOpen} />
      ))}
    </div>,
    document.body
  );
}

