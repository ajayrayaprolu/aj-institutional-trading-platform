// File : src/auth/AJAuthGate.tsx
import { useEffect, useState } from "react";
import type { CSSProperties, FormEvent, ReactNode } from "react";

type AuthUser = { id: string; email: string; role?: string };
type AuthState = { loading: boolean; registrationRequired: boolean; authenticated: boolean; user: AuthUser | null; error: string };

async function authRequest(path: string, body?: Record<string, string>) {
  const response = await fetch(`/api/auth/${path}`, {
    method: body ? "POST" : "GET",
    credentials: "include",
    cache: "no-store",
    headers: body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success === false) throw new Error(payload?.message || `Authentication request failed (${response.status}).`);
  return payload;
}

export default function AJAuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ loading: true, registrationRequired: false, authenticated: false, user: null, error: "" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    try {
      const [status, me] = await Promise.all([authRequest("status"), authRequest("me")]);
      setState({ loading: false, registrationRequired: Boolean(status.registrationRequired), authenticated: Boolean(me.authenticated), user: me.user ?? null, error: "" });
    } catch (error) {
      setState(previous => ({ ...previous, loading: false, error: error instanceof Error ? error.message : "Authentication service unavailable." }));
    }
  };

  useEffect(() => { void refresh(); }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setState(previous => ({ ...previous, error: "" }));
    try {
      const body: Record<string, string> = state.registrationRequired ? { email, password, confirmPassword }
        : { email, password };
      await authRequest(state.registrationRequired ? "register-first" : "login", body);
      await refresh();
      setPassword("");
      setConfirmPassword("");
    } catch (error) {
      setState(previous => ({ ...previous, error: error instanceof Error ? error.message : "Authentication failed." }));
    } finally {
      setBusy(false);
    }
  };

  if (state.loading) return <div style={shell}><div style={panel}>Checking AJ account session…</div></div>;
  if (state.authenticated) return <>{children}</>;

  return <div style={shell}><form onSubmit={submit} style={panel}>
    <div style={{ fontSize: 12, letterSpacing: 2, opacity: .7, marginBottom: 10 }}>AJ INSTITUTIONAL</div>
    <h1 style={{ fontSize: 25, margin: "0 0 8px" }}>{state.registrationRequired ? "Create administrator account" : "Sign in to AJ"}</h1>
    <p style={{ fontSize: 13, opacity: .72, margin: "0 0 22px" }}>{state.registrationRequired ? "First registration creates the initial administrator account." : "Sign in to access broker account data and the trading workspace."}</p>
    <label style={label}>Email<input autoComplete="username" type="email" required value={email} onChange={e => setEmail(e.target.value)} style={field} /></label>
    <label style={label}>Password<input autoComplete={state.registrationRequired ? "new-password" : "current-password"} type="password" minLength={state.registrationRequired ? 12 : 1} required value={password} onChange={e => setPassword(e.target.value)} style={field} /></label>
    {state.registrationRequired && <label style={label}>Confirm password<input autoComplete="new-password" type="password" minLength={12} required value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} style={field} /></label>}
    {state.error && <div role="alert" style={{ color: "#f87171", fontSize: 13, margin: "12px 0" }}>{state.error}</div>}
    <button type="submit" disabled={busy} style={primaryButton}>{busy ? "Please wait…" : state.registrationRequired ? "Create account" : "Sign in"}</button>
  </form></div>;
}

const shell: CSSProperties = { minHeight: "100vh", display: "grid", placeItems: "center", background: "#0b1020", color: "#e5e7eb", padding: 20, fontFamily: "Inter, system-ui, sans-serif" };
const panel: CSSProperties = { width: "min(100%, 410px)", boxSizing: "border-box", padding: 28, border: "1px solid #293449", borderRadius: 16, background: "#111827", boxShadow: "0 18px 60px #0005" };
const label: CSSProperties = { display: "grid", gap: 7, marginBottom: 14, fontSize: 13 };
const field: CSSProperties = { boxSizing: "border-box", width: "100%", padding: "11px 12px", borderRadius: 8, border: "1px solid #374151", background: "#0b1020", color: "#f9fafb", fontSize: 14 };
const primaryButton: CSSProperties = { width: "100%", marginTop: 8, padding: 12, border: 0, borderRadius: 8, background: "#2563eb", color: "white", fontWeight: 700, cursor: "pointer" };
