// AJALGOHOMES_CALLBACK_RELAY_V4: completes broker OAuth when the broker redirects to the callback registered at the
// broker (localhost). The address is sent to the server, which validates it, and the popup is
// moved to the same callback on this app's own domain.
const PANEL_ID = "ajalgohomes-broker-callback-relay";
const SUPPORTED = ["aliceblue", "zerodha", "fyers"];
// The paste panel is only a fallback for brokers whose registered callback is still localhost.
// When the callback registered at the broker is this app's own public address, the broker
// redirects straight to the server and the panel is not needed, so it stays off by default.
const RELAY_PANEL_ENABLED = false;

// Recommended callback address for this deployment (public domain vs localhost), shown as a hint.
const CALLBACK_KEYS: Record<string, string> = { FYERS_REDIRECT_URI: "fyers", ALICEBLUE_REDIRECT_URI: "aliceblue", ZERODHA_CALLBACK_URL: "zerodha" };
let callbackDefaults: Record<string, string> = {};
export async function loadCallbackDefaults(): Promise<void> {
  try {
    const response = await fetch("/api/broker/callback-defaults", { credentials: "include", cache: "no-store" });
    if (!response.ok) return;
    const body = (await response.json()) as { callbacks?: Record<string, string> };
    if (body?.callbacks) callbackDefaults = body.callbacks;
  } catch { /* hint only */ }
}
export function callbackPlaceholder(key: string): string {
  const broker = CALLBACK_KEYS[key];
  return broker && callbackDefaults[broker] ? "Leave blank to use " + callbackDefaults[broker] : "";
}

export function offerBrokerCallbackRelay(provider: string, popup: Window | null): void {
  if (!RELAY_PANEL_ENABLED || !SUPPORTED.includes(provider)) return;
  document.getElementById(PANEL_ID)?.remove();

  const panel = document.createElement("div");
  panel.id = PANEL_ID;
  Object.assign(panel.style, {
    position: "fixed", right: "16px", bottom: "16px", zIndex: "2147483000", width: "380px", maxWidth: "calc(100vw - 32px)",
    background: "#111827", color: "#e5e7eb", border: "1px solid #374151", borderRadius: "12px", padding: "12px",
    font: "12px/1.5 system-ui, sans-serif", boxShadow: "0 8px 30px rgba(0,0,0,.45)",
  } as Partial<CSSStyleDeclaration>);
  const title = document.createElement("div"); title.style.fontWeight = "700"; title.textContent = provider.toUpperCase() + " sign-in";
  const help = document.createElement("div"); help.style.margin = "4px 0 8px";
  help.textContent = "After you sign in, if the broker window shows a localhost error page, press Ctrl+L then Ctrl+C in that window and come back here (or paste the address below).";
  const input = document.createElement("input"); input.type = "text"; input.placeholder = "http://localhost:3001/api/" + provider + "/callback?...";
  Object.assign(input.style, { width: "100%", boxSizing: "border-box", padding: "6px 8px", borderRadius: "8px", border: "1px solid #4b5563", background: "#0b1220", color: "#e5e7eb" } as Partial<CSSStyleDeclaration>);
  const note = document.createElement("div"); note.style.margin = "6px 0"; note.style.minHeight = "16px";
  const row = document.createElement("div"); row.style.display = "flex"; row.style.gap = "8px"; row.style.justifyContent = "flex-end";
  const cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "Cancel";
  const go = document.createElement("button"); go.type = "button"; go.textContent = "Complete sign-in";
  for (const b of [cancel, go]) Object.assign(b.style, { padding: "6px 10px", borderRadius: "8px", border: "1px solid #4b5563", background: "#1f2937", color: "#e5e7eb", cursor: "pointer" } as Partial<CSSStyleDeclaration>);
  go.style.background = "#2563eb"; go.style.borderColor = "#2563eb";
  row.append(cancel, go); panel.append(title, help, input, note, row); document.body.appendChild(panel);

  const close = () => { window.removeEventListener("message", onMessage); window.removeEventListener("focus", onFocus); window.clearTimeout(expiry); panel.remove(); };
  const onMessage = (event: MessageEvent) => {
    const d = event.data as { type?: string; provider?: string; status?: string } | null;
    if (event.origin === window.location.origin && d?.type === "AJTRADE_BROKER_AUTH" && d.provider === provider && d.status === "success") close();
  };
  // When the user returns to this tab, pick up a copied callback address automatically.
  const onFocus = async () => {
    if (go.disabled) return;
    try {
      if (!navigator.clipboard?.readText) return;
      const text = (await navigator.clipboard.readText()).trim();
      if (/^https?:\/\//i.test(text) && text.includes("/api/" + provider + "/callback")) { input.value = text; go.click(); }
    } catch { /* clipboard permission not granted: user can paste manually */ }
  };
  window.addEventListener("message", onMessage);
  window.addEventListener("focus", onFocus);
  const expiry = window.setTimeout(close, 10 * 60 * 1000);
  cancel.onclick = close;

  go.onclick = async () => {
    const url = input.value.trim();
    if (!url) { note.textContent = "Paste the address first."; return; }
    go.disabled = true; note.textContent = "Checking...";
    try {
      const response = await fetch("/api/broker/callback-relay", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ provider, url }),
      });
      const body = (await response.json().catch(() => null)) as { ok?: boolean; path?: string; error?: string } | null;
      if (!response.ok || !body?.ok || !body.path) { note.textContent = body?.error || "Could not complete sign-in."; go.disabled = false; return; }
      const target = window.location.origin + body.path;
      let navigated = false;
      if (popup && !popup.closed) { try { popup.location.href = target; navigated = true; } catch { navigated = false; } }
      if (!navigated) window.open(target, "aj-broker-auth-" + provider, "popup=yes,width=520,height=640");
      note.textContent = "Finishing sign-in...";
      window.setTimeout(close, 15000);
    } catch { note.textContent = "Network error. Try again."; go.disabled = false; }
  };
}

export function openBrokerLoginWithRelay(provider: string, loginPath: string): Window | null {
  const popup = window.open(loginPath, "aj-broker-auth-" + provider, "popup=yes,width=560,height=780,resizable=yes,scrollbars=yes");
  if (!popup) { window.alert("The broker login popup was blocked. Allow popups for this site and try again."); return null; }
  offerBrokerCallbackRelay(provider, popup);
  return popup;
}
