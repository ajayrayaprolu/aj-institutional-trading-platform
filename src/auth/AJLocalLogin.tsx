//=====================================
// File : src/auth/AJLocalLogin.tsx
//=====================================
import { useEffect, useState, type FormEvent } from "react";
import logoImg from "../visuals/AJ_Institutional_AlgoHomes_Logo_Dark_706x91.png";
import fyersLogo from "../visuals/fyers.png";
import indLogo from "../visuals/ind.png";
import aliceblueLogo from "../visuals/aliceblue.png";
import zerodhaLogo from "../visuals/kite.png";
import dhanLogo from "../visuals/dhan.png";
import AJAuthHero from "./AJAuthHero";
import ForgotPasswordModal from "./ForgotPasswordModal";

type Props = { onAuthenticated: () => void; welcomeBack?: boolean };
type Broker = "fyers" | "indstocks" | "aliceblue" | "zerodha" | "dhan";
type Mode = "login" | "register" | "bootstrap"; // AJ_FIRST_RUN_UI_V4

const validPassword = (pw: string) => pw.length >= 8;

const BROKERS: Broker[] = ["fyers", "indstocks", "aliceblue", "zerodha", "dhan"];
const BROKER_LABELS: Record<Broker, string> = {
  fyers: "Fyers",
  indstocks: "Indstocks",
  aliceblue: "Aliceblue",
  zerodha: "Zerodha",
  dhan: "Dhan"
};

const BROKER_LOGOS: Record<Broker, string> = {
  fyers: fyersLogo,
  indstocks: indLogo,
  aliceblue: aliceblueLogo,
  zerodha: zerodhaLogo,
  dhan: dhanLogo
};

export default function AJLocalLogin({ onAuthenticated, welcomeBack = false }: Props) {
  const [mode, setMode] = useState<Mode>("login");
  const [setupToken, setSetupToken] = useState("");
  const [, setRegistrationRequired] = useState(false);
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [form, setForm] = useState({
    fullName: "",
    email: "",
    password: "",
    confirmPassword: "",
    companyName: "",
    selectedBrokers: ["fyers", "indstocks", "aliceblue", "zerodha", "dhan"] as Broker[]
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/auth/status", { cache: "no-store", credentials: "include" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok || !data.success) return;
        if (!active) return;
        setRegistrationRequired(Boolean(data.registrationRequired));
        const token = new URLSearchParams(window.location.search).get("aj_setup") || "";
        if (token && data.firstRun && data.configuredEmail) {
          setSetupToken(token);
          setForm(prev => ({ ...prev, email: data.configuredEmail }));
          setMode("bootstrap");
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm(prev => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const toggleBroker = (broker: Broker) => {
    setForm(prev => ({
      ...prev,
      selectedBrokers: prev.selectedBrokers.includes(broker)
        ? prev.selectedBrokers.filter(b => b !== broker)
        : [...prev.selectedBrokers, broker]
    }));
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");

    if (mode === "register" || mode === "bootstrap") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) { setMessage("Enter a valid email address."); setBusy(false); return; }
      if (!validPassword(form.password)) { setMessage("Password must be at least 8 characters."); setBusy(false); return; }
      if (form.password !== form.confirmPassword) { setMessage("Passwords do not match."); setBusy(false); return; }
      if (mode === "register" && form.selectedBrokers.length === 0) { setMessage("Select at least one broker."); setBusy(false); return; }
    }

    try {
      const endpoint = mode === "bootstrap" ? "/api/auth/register-first" : mode === "register" ? "/api/auth/register-request" : "/api/auth/login";
      const body = mode === "bootstrap" ? { email: form.email.trim(), password: form.password, confirmPassword: form.confirmPassword, setupToken } : mode === "register" ? {
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        password: form.password,
        confirmPassword: form.confirmPassword,
        companyName: form.companyName.trim() || null,
        selectedBrokers: form.selectedBrokers
      } : { email: form.email.trim(), password: form.password };

      const res = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });

      const result = await res.json();
      if (!res.ok || !result.success) {
        setMessage(result.message || "Request failed.");
        setBusy(false);
        return;
      }

      // The first SuperAdmin is created directly by /register-first. The backend
      // has already created the protected primary_admin role and session cookie.
      // Never send this bootstrap result through the ordinary approval message.
      if (mode === "bootstrap") {
        if (result.authenticated !== true) {
          setMessage("SuperAdmin was created, but the login session was not confirmed. Please sign in.");
          setBusy(false);
          return;
        }
        window.history.replaceState({}, document.title, window.location.pathname);
        onAuthenticated();
        return;
      }

      if (mode === "register") {
        setMessage("Registration request submitted. It will be available for administrator review.");
        setBusy(false);
        return;
      }

      onAuthenticated();
    } catch {
      setMessage("Service unavailable.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="aj-auth-shell aj-auth-split">
      <AJAuthHero />
      <div className="aj-auth-side">
      <section className="aj-auth-card">
        <header className="aj-auth-brand">
          <img src={logoImg} alt="AJ Institutional" className="aj-brand-logo" />
        </header>

        <div className="aj-auth-tabs" style={mode === "bootstrap" ? { display: "none" } : undefined}>
          <button type="button" className={`aj-auth-tab ${mode === "login" ? "active" : ""}`} onClick={() => setMode("login")}>Log in</button>
          <button type="button" className={`aj-auth-tab ${mode === "register" ? "active" : ""}`} onClick={() => setMode("register")}>Register</button>
        </div>

        <div className="aj-auth-heading">
          <p className="aj-auth-eyebrow">Your multi-broker trading secure workspace</p>
          <h1>{mode === "bootstrap" ? "Set up SuperAdmin" : mode === "register" ? "Create your account" : welcomeBack ? "Welcome back" : "Welcome"}</h1>
          <p>{mode === "bootstrap" ? "Create the primary administrator account for this installation." : mode === "register" ? "Register for approval by an administrator." : "Sign in to manage your trading accounts."}</p>
        </div>

        <form onSubmit={submit} className="aj-auth-form">
          {mode === "register" || mode === "bootstrap" ? (
            <div className={`register-grid${mode === "bootstrap" ? " bootstrap-stack" : ""}`}>
              {mode === "register" && <div className="field">
                <label>Name (optional)</label>
                <input name="fullName" value={form.fullName} onChange={handleChange} placeholder="Full name" />
              </div>}
              <div className="field">
                <label>Email address</label>
                <input name="email" type="email" value={form.email} onChange={handleChange} placeholder="Email" readOnly={mode === "bootstrap"} required />
              </div>
              {mode === "register" && <div className="field full-width">
                <label>Company Name (optional)</label>
                <input name="companyName" value={form.companyName} onChange={handleChange} placeholder="Company / Tenant Name" />
              </div>}
              <div className="field">
                <label>Password</label>
                <input name="password" type="password" value={form.password} onChange={handleChange} placeholder="Password" required />
              </div>
              <div className="field">
                <label>Confirm</label>
                <input name="confirmPassword" type="password" value={form.confirmPassword} onChange={handleChange} placeholder="Confirm" required />
              </div>

              {mode === "register" && <div className="field full-width">
                <label className="section-label">Broker Access Required:</label>
                <div className="broker-row">
                  {BROKERS.map(b => (
                    <div key={b} className={`broker-tile ${form.selectedBrokers.includes(b) ? 'active' : ''}`} onClick={() => toggleBroker(b)}>
                      <div className="broker-checkbox" aria-hidden="true">
                        <img src={BROKER_LOGOS[b]} alt="" className="broker-logo" />
                      </div>
                      <span className="broker-name">{BROKER_LABELS[b]}</span>
                    </div>
                  ))}
                </div>
              </div>}
            </div>
          ) : (
            <>
              <div className="field">
                <label>Email address</label>
                <input name="email" type="email" value={form.email} onChange={handleChange} placeholder="you@example.com" required />
              </div>
              <div className="field">
                <label>Password</label>
                <input name="password" type="password" value={form.password} onChange={handleChange} placeholder="Enter your password" required />
              </div>
            </>
          )}

          {message && <div className="aj-auth-message">{message}</div>}

          <button type="submit" disabled={busy} className="submit-btn">
            {busy ? "Please wait..." : mode === "bootstrap" ? "Create SuperAdmin" : mode === "register" ? "Request access" : "Sign in securely"}
          </button>
        </form>

        <div className="footer-links" style={mode === "bootstrap" ? { display: "none" } : undefined}>
          {mode === "login" && (
            <p><button type="button" className="link" onClick={() => setShowForgotModal(true)}>Forgot password?</button></p>
          )}
          {mode === "login" ? (
            <p>New here? <button type="button" className="link" onClick={() => setMode("register")}>Register for an account</button></p>
          ) : (
            <p>Already have an account? <button type="button" className="link" onClick={() => setMode("login")}>Log in</button></p>
          )}
          <p className="footer-warning">Your AJ password is separate from your broker credentials. | AJ Institutional © 2026</p>
        </div>
      </section>
      </div>
      {showForgotModal && (
        <ForgotPasswordModal
          onClose={() => setShowForgotModal(false)}
          onSuccess={() => { setShowForgotModal(false); setMode("login"); }}
        />
      )}

      <style>{`
        .aj-auth-shell { min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #0b1020; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #eef2ff; padding: 32px 16px; box-sizing: border-box; }
        .aj-auth-card { width: 100%; max-width: 480px; padding: 24px 28px; background: #111a2b; border-radius: 14px; border: 1px solid #29344a; box-shadow: 0 20px 50px rgba(0,0,0,0.5); box-sizing: border-box; }

        .aj-auth-brand { display: flex; flex-direction: column; align-items: flex-start; margin-bottom: 16px; }
        .aj-brand-logo { height: 52px; width: auto; object-fit: contain; }

        .aj-auth-tabs { display: flex; border-bottom: 1px solid #243044; margin-bottom: 16px; }
        .aj-auth-tab { flex: 1; text-align: center; padding: 10px 0; border: none; background: transparent; color: #94a3b8; font-weight: 600; cursor: pointer; border-bottom: 2px solid transparent; font-size: 13px; }
        .aj-auth-tab.active { color: white; border-bottom-color: #3b82f6; }

        .aj-auth-heading h1 { font-size: 18px; margin: 4px 0; }
        .aj-auth-heading p { font-size: 11px; color: #94a3b8; margin: 0; line-height: 1.4; }
        .aj-auth-eyebrow { font-size: 9px; color: #60a5fa; font-weight: 700; letter-spacing: 1px; margin: 0; }

        .aj-auth-form { margin-top: 12px; }
        .register-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .full-width { grid-column: span 2; }
        .register-grid.bootstrap-stack { grid-template-columns: 1fr; }

        .field { margin-bottom: 8px; }
        .field label { display: block; font-size: 11px; font-weight: 600; color: #d1d5db; margin-bottom: 4px; }
        .field input { width: 100%; height: 34px; background: #0d1527; border: 1px solid #27354a; border-radius: 6px; padding: 0 10px; color: white; font-size: 12px; box-sizing: border-box; outline: none; }
        .field input:focus { border-color: #3b82f6; box-shadow: 0 0 0 1px #3b82f6; }

        .section-label { margin-top: 8px !important; }
        .broker-row { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; margin-top: 4px; }
        .broker-tile { min-width: 0; min-height: 88px; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 7px 2px; border: 1px solid #243044; border-radius: 7px; background: #0d1527; cursor: pointer; user-select: none; transition: 0.1s; box-sizing: border-box; }
        .broker-tile:hover { border-color: #3b82f6; }
        .broker-tile.active { border-color: #3b82f6; background: #112240; }
        /* Circular badge centered inside each square broker tile. */
        .broker-checkbox { width: 38px; height: 38px; flex: 0 0 38px; box-sizing: border-box; background: #0b1020; border: 1px solid #31415f; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin-bottom: 5px; overflow: hidden; }
        .broker-tile.active .broker-checkbox { border-color: #456da8; }
        .broker-logo { display: block; width: 32px; height: 32px; max-width: 100%; max-height: 100%; object-fit: contain; object-position: center; border-radius: 50%; }
        :is(html[data-theme="light"], body[data-theme="light"], html.light, body.light, .theme-light) .broker-checkbox { background: #ffffff; border-color: #cbd5e1; }
        :is(html[data-theme="light"], body[data-theme="light"], html.light, body.light, .theme-light) .broker-tile { background: #f1f5f9; border-color: #cbd5e1; }
        :is(html[data-theme="light"], body[data-theme="light"], html.light, body.light, .theme-light) .broker-tile.active { background: #eaf2ff; border-color: #3b82f6; }
        :is(html[data-theme="light"], body[data-theme="light"], html.light, body.light, .theme-light) .broker-name { color: #1e293b; }
        .check { color: white; font-size: 14px; font-weight: bold; }
        .broker-name { font-size: 9px; font-weight: 600; color: #e2e8f0; }

        .submit-btn { width: 100%; height: 36px; background: #2563eb; border: none; border-radius: 6px; color: white; font-weight: 600; font-size: 13px; cursor: pointer; margin-top: 8px; }
        .submit-btn:hover { background: #1d4ed8; }

        .aj-auth-message { margin-top: 6px; padding: 6px; border: 1px solid #8b6c35; border-radius: 4px; color: #f5d38b; font-size: 10px; text-align: center; }
        .footer-links { text-align: center; margin-top: 8px; font-size: 10px; }
        .footer-warning { font-size: 8px; color: #64748b; margin-top: 8px; }
        .link { background: none; border: none; color: #60a5fa; cursor: pointer; text-decoration: underline; font: inherit; padding: 0; }
      
        /* AJ_SPLIT_LAYOUT_V1: marketing hero on the left, auth card on the right */
        .aj-auth-shell.aj-auth-split { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(440px, 560px); align-items: center; justify-content: stretch; padding: 0; min-height: 100vh; }
        .aj-auth-split .aj-auth-side { display: flex; align-items: center; justify-content: center; padding: 32px 28px; background: #0b1020; border-left: 1px solid #1c2740; width: 100%; height: 100%; box-sizing: border-box; }
        .aj-auth-split .aj-auth-card { max-width: 500px; }
        .aj-auth-split .aj-auth-brand { display: none; }
        @media (max-width: 960px) {
          .aj-auth-shell.aj-auth-split { grid-template-columns: 1fr; }
          .aj-auth-split .aj-auth-side { order: -1; border-left: 0; padding: 24px 16px; }
          .aj-auth-split .aj-auth-brand { display: flex; }
        }
      
        /* AJ_SPLIT_LAYOUT_V2: fixed screen height; hero scrolls on its own, auth card always centered in view */
        @media (min-width: 961px) {
          .aj-auth-shell.aj-auth-split { height: 100vh; height: 100dvh; min-height: 0; overflow: hidden; grid-template-rows: minmax(0, 1fr); }
          .aj-auth-split .aj-hero { overflow-x: hidden; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #25334f transparent; }
          .aj-auth-split .aj-auth-side { overflow-y: auto; align-items: center; padding: 24px 28px; }
          .aj-auth-split .aj-auth-card { margin: auto; }
        }
      `}</style>
    </main>
  );
}


