// File : src/auth/AJLocalLogin.tsx
import { useEffect, useState, type FormEvent } from "react";

type Props = { onAuthenticated: () => void; welcomeBack?: boolean }; // AJ_WELCOME_BACK_CONTEXT_V4
type Mode = "login" | "register";

export default function AJLocalLogin({ onAuthenticated, welcomeBack = false }: Props) {
  const [mode, setMode] = useState<Mode>("login");
  const [registrationRequired, setRegistrationRequired] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/auth/status", { cache: "no-store", credentials: "include" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error("Could not check setup status.");
        if (!active) return;
        setRegistrationRequired(Boolean(data.registrationRequired));
        if (data.registrationRequired) setMode("register");
      })
      .catch(() => {
        if (active) setMessage("Cannot reach the AJ authentication service. Check the backend.");
      });
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");

    try {
      const endpoint = mode === "register"
        ? "/api/auth/register-first"
        : "/api/auth/login";

      const body = mode === "register"
        ? { email: email.trim(), password, confirmPassword }
        : { email: email.trim(), password };

      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(body)
      });

      const result = await response.json();
      if (!response.ok || !result.success) {
        setMessage(result.message || "Request failed. Please try again.");
        if (response.status === 409 && mode === "register") {
          setRegistrationRequired(false);
          setMode("login");
        }
        return;
      }

      const sessionResponse = await fetch("/api/auth/me", {
        credentials: "include",
        cache: "no-store"
      });
      const session = await sessionResponse.json();
      if (!sessionResponse.ok || !session.authenticated) {
        setMessage("The server did not confirm your authenticated session.");
        return;
      }

      onAuthenticated();
    } catch {
      setMessage("Authentication service is unavailable. Check that the AJ backend is running.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="aj-auth-shell">
      <section className="aj-auth-card" aria-labelledby="aj-auth-title">
        <header className="aj-auth-brand">
          <div className="aj-auth-logo" aria-hidden="true">AJ</div>
          <div>
            <strong>AJ Institutional</strong>
            <span>Multi-broker trading workspace</span>
          </div>
        </header>

        <div className="aj-auth-heading">
          <p className="aj-auth-eyebrow">SECURE WORKSPACE</p>
          <h1 id="aj-auth-title">
            {mode === "register" ? "Create administrator account" : welcomeBack ? "Welcome back" : "Welcome"}
          </h1>
          <p>
            {mode === "register"
              ? "Set up the first AJ administrator with your email and a secure password."
              : "Sign in to manage your connected trading accounts."}
          </p>
        </div>

        <form onSubmit={submit}>
          <label htmlFor="aj-auth-email">Email address</label>
          <input
            id="aj-auth-email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            required
            maxLength={254}
          />

          <label htmlFor="aj-auth-password">Password</label>
          <input
            id="aj-auth-password"
            type="password"
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={mode === "register" ? "At least 12 characters" : "Enter your password"}
            required
            minLength={mode === "register" ? 12 : 1}
            maxLength={1024}
          />

          {mode === "register" && (
            <>
              <label htmlFor="aj-auth-confirm">Re-enter password</label>
              <input
                id="aj-auth-confirm"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="Confirm your password"
                required
                minLength={12}
                maxLength={1024}
              />
            </>
          )}

          {message && <div className="aj-auth-message" role="status" aria-live="polite">{message}</div>}

          <button type="submit" disabled={busy}>
            {busy ? "Please wait…" : mode === "register" ? "Create administrator" : "Sign in securely"}
          </button>
        </form>
        {!registrationRequired && mode === "login" && (
          <button
            /* AJ_LOGIN_FORGOT_PASSWORD_V1 */
            type="button"
            disabled={busy}
            style={{ display: "block", width: "100%", marginTop: 10, padding: 8, border: 0, background: "transparent", color: "#93c5fd", cursor: "pointer", textDecoration: "underline", fontSize: 13 }}
            onClick={async () => {
              setBusy(true);
              setMessage("");
              try {
                const response = await fetch("/api/auth/password-reset/request", {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/json", Accept: "application/json" },
                  body: JSON.stringify({ email: email.trim() })
                });
                const result = await response.json().catch(() => ({}));
                if (response.status === 503) {
                  setMessage(result.message || "Password reset is not configured yet. Contact your AJ administrator.");
                } else if (!response.ok) {
                  setMessage(result.message || "Password recovery is currently unavailable. Contact your AJ administrator.");
                } else {
                  setMessage(result.message || "If password recovery is configured for this account, instructions will be sent to the registered email.");
                }
              } catch {
                setMessage("Password recovery is currently unavailable. Contact your AJ administrator.");
              } finally {
                setBusy(false);
              }
            }}
          >
            Forgot password?
          </button>
        )}

        <footer>
          Your AJ password is separate from your broker credentials.
          Additional administrators must be created by an authenticated administrator.
        </footer>
      </section>

      <style>{`
        .aj-auth-shell {
          min-height:100vh; display:grid; place-items:center; padding:24px;
          box-sizing:border-box; background:var(--background,#0b1020);
          color:var(--foreground,#eef2ff); font-family:inherit;
        }
        .aj-auth-card {
          box-sizing:border-box; width:min(100%,440px); padding:32px;
          border:1px solid var(--border,#29344a); border-radius:18px;
          background:var(--card,#111a2b); box-shadow:0 24px 70px #0003;
        }
        .aj-auth-brand {display:flex; align-items:center; gap:12px}
        .aj-auth-logo {
          display:grid; place-items:center; width:46px; height:46px;
          border-radius:12px; background:#3349a8; color:white;
          font-size:20px; font-weight:800;
        }
        .aj-auth-brand strong,.aj-auth-brand span {display:block}
        .aj-auth-brand span {margin-top:4px; color:#94a3b8; font-size:12px}
        .aj-auth-heading {margin:30px 0 22px}
        .aj-auth-eyebrow {color:#8196ff; font-size:11px; letter-spacing:2px; font-weight:700}
        .aj-auth-heading h1 {margin:8px 0; font-size:25px; letter-spacing:-.5px}
        .aj-auth-heading p:last-child {color:#94a3b8; font-size:14px; line-height:1.6}
        .aj-auth-card form {display:grid; gap:10px}
        .aj-auth-card label {margin-top:8px; font-size:13px; font-weight:600}
        .aj-auth-card input {
          box-sizing:border-box; width:100%; min-height:46px; padding:12px;
          border:1px solid var(--border,#354158); border-radius:9px;
          background:var(--background,#0b1020); color:inherit; font:inherit;
        }
        .aj-auth-card input:focus {outline:2px solid #6278e8; outline-offset:1px}
        .aj-auth-card form button {
          min-height:46px; margin-top:12px; border:0; border-radius:9px;
          background:#4059c7; color:white; font-weight:700; cursor:pointer;
        }
        .aj-auth-card button:disabled {opacity:.6; cursor:wait}
        .aj-auth-link {
          display:block; margin:18px auto 0; padding:4px; border:0;
          background:transparent; color:#9eafff; cursor:pointer;
        }
        .aj-auth-message {
          padding:11px; border:1px solid #8b6c35; border-radius:8px;
          color:#f5d38b; font-size:13px; line-height:1.5;
        }
        .aj-auth-card footer {
          margin-top:24px; padding-top:16px; border-top:1px solid var(--border,#29344a);
          color:#94a3b8; font-size:11px; line-height:1.6; text-align:center;
        }
        @media(max-width:480px) {.aj-auth-card {padding:24px}}
      `}</style>
    </main>
  );
}


