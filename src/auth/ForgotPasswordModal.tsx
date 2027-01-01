//=====================================
// File : src/auth/ForgotPasswordModal.tsx
//=====================================
import { useState, type FormEvent, useRef, useEffect, useCallback } from "react";

type Step = "email" | "reset" | "done";

export default function ForgotPasswordModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState<"info" | "error" | "success">("info");

  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (step === "email") {
      emailInputRef.current?.focus();
    } else if (step === "reset") {
      passwordInputRef.current?.focus();
    }
  }, [step]);

  const validPassword = (pw: string) => pw.length >= 8 && pw.length <= 1024;

  const showMessage = useCallback((msg: string, type: "info" | "error" | "success" = "info") => {
    setMessage(msg);
    setMessageType(type);
  }, []);

  const verifyEmail = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    showMessage("");

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showMessage("Enter a valid email address.", "error");
      setBusy(false);
      return;
    }

    try {
      const res = await fetch("/api/auth/password-reset/request", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email })
      });
      const result = await res.json();
      if (!res.ok || !result.success) {
        showMessage(result.message || "Email address not found in the database.", "error");
        setBusy(false);
        return;
      }
      if (result.token) {
        setToken(result.token);
      }
      setStep("reset");
      showMessage("Email verified successfully. Set your new password.", "success");
    } catch {
      showMessage("Service unavailable.", "error");
    } finally {
      setBusy(false);
    }
  }, [email, showMessage]);

  const saveNewPassword = useCallback(async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    showMessage("");

    if (!validPassword(password)) {
      showMessage("Password must be at least 8 characters.", "error");
      setBusy(false);
      return;
    }
    if (password !== confirmPassword) {
      showMessage("Passwords do not match.", "error");
      setBusy(false);
      return;
    }

    try {
      const res = await fetch("/api/auth/password-reset", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password, confirmPassword })
      });
      const result = await res.json();
      if (!res.ok || !result.success) {
        showMessage(result.message || "Password reset failed.", "error");
        setBusy(false);
        return;
      }
      showMessage("New password saved successfully.", "success");
      setStep("done");
      onSuccess();
      setTimeout(onClose, 2000);
    } catch {
      showMessage("Service unavailable.", "error");
    } finally {
      setBusy(false);
    }
  }, [token, password, confirmPassword, onClose, onSuccess, showMessage]);

  return (
    <div className="forgot-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="forgot-title">
      <div className="forgot-modal-card">
        <h2 id="forgot-title" className="forgot-modal-title">Reset Password</h2>
        <p className="forgot-modal-subtitle">
          {step === "email"
            ? "Enter your email address to verify your account"
            : `Verified email: <strong>${email}</strong>. Enter your new password below.`}
        </p>

        {step === "email" && (
          <form onSubmit={verifyEmail} className="forgot-modal-form">
            <div className="field">
              <label>Email address</label>
              <input
                ref={emailInputRef}
                name="email"
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
                autoComplete="email"
                disabled={busy}
                placeholder="user@example.com"
              />
            </div>
            {message && <div className={`aj-auth-message ${messageType}`}>{message}</div>}
            <div className="forgot-modal-buttons">
              <button type="button" className="cancel-btn" onClick={onClose} disabled={busy}>Cancel</button>
              <button type="submit" disabled={busy} className="submit-btn">{busy ? "Please wait..." : "Reset Password"}</button>
            </div>
          </form>
        )}

        {step === "reset" && (
          <form onSubmit={saveNewPassword} className="forgot-modal-form">
            <div className="field">
              <label>New password</label>
              <input
                ref={passwordInputRef}
                name="password"
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                autoComplete="new-password"
                disabled={busy}
                placeholder="At least 8 characters"
              />
            </div>
            <div className="field">
              <label>Confirm password</label>
              <input
                name="confirmPassword"
                type="password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                required
                autoComplete="new-password"
                disabled={busy}
                placeholder="Confirm new password"
              />
            </div>
            {message && <div className={`aj-auth-message ${messageType}`}>{message}</div>}
            <div className="forgot-modal-buttons">
              <button type="button" className="cancel-btn" onClick={() => { setStep("email"); setMessage(""); }} disabled={busy}>Back</button>
              <button type="submit" disabled={busy} className="submit-btn">{busy ? "Saving..." : "Save"}</button>
            </div>
          </form>
        )}

        {step === "done" && (
          <div style={{ textAlign: "center", padding: "16px 0" }}>
            <div style={{ fontSize: 32, color: "var(--success)", marginBottom: 8 }}>✓</div>
            <p style={{ color: "var(--success)", fontWeight: 600, fontSize: 13 }}>New password saved successfully.</p>
            <p style={{ color: "var(--text-muted)", fontSize: 11, marginTop: 4 }}>Redirecting to login...</p>
          </div>
        )}
      </div>
      <style>{modalStyles}</style>
    </div>
  );
}

const modalStyles = `
  .forgot-modal-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0,0,0,0.6);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
    padding: 16px;
    box-sizing: border-box;
    animation: fadeIn 0.15s ease;
  }
  .forgot-modal-card {
    background: var(--bg-panel);
    border: 1px solid var(--border-primary);
    border-radius: 12px;
    padding: 24px 28px;
    width: 100%;
    max-width: 420px;
    box-shadow: var(--shadow);
    animation: slideUp 0.2s ease;
  }
  @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
  @keyframes slideUp { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
  .forgot-modal-title {
    font-size: 18px;
    margin-bottom: 4px;
    color: var(--text-primary);
  }
  .forgot-modal-subtitle {
    font-size: 12px;
    color: var(--text-muted);
    margin-bottom: 16px;
    line-height: 1.4;
  }
  .forgot-modal-form .field { margin-bottom: 8px; }
  .forgot-modal-form .field label { display: block; font-size: 11px; font-weight: 600; color: var(--text-secondary); margin-bottom: 4px; }
  .forgot-modal-form .field input { width: 100%; height: 34px; background: var(--bg-input); border: 1px solid var(--border-primary); border-radius: 6px; padding: 0 10px; color: var(--text-primary); font-size: 12px; box-sizing: border-box; }
  .forgot-modal-form .field input:focus { outline: none; border-color: var(--border-focus); box-shadow: 0 0 0 1px var(--border-focus); }
  .forgot-modal-form .field input:disabled { opacity: 0.6; cursor: not-allowed; }
  .forgot-modal-buttons { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
  .cancel-btn { background: none; border: none; color: var(--accent-primary); cursor: pointer; font: inherit; padding: 8px 0; }
  .cancel-btn:hover { text-decoration: underline; }
  .cancel-btn:disabled { opacity: 0.6; cursor: not-allowed; }
  .submit-btn { background: var(--accent-primary); border: none; border-radius: 6px; color: white; font-weight: 600; font-size: 13px; padding: 8px 16px; cursor: pointer; }
  .submit-btn:hover { background: var(--accent-hover); }
  .submit-btn:disabled { opacity: 0.6; cursor: not-allowed; }
  .aj-auth-message { margin-top: 6px; padding: 8px 10px; border-radius: 6px; font-size: 11px; text-align: center; }
  .aj-auth-message.error { background: var(--danger-bg); border: 1px solid var(--danger-border); color: var(--danger-text); }
  .aj-auth-message.success { background: var(--success-bg); border: 1px solid var(--success-border); color: var(--success-text); }
  .aj-auth-message.info { background: var(--accent-bg); border: 1px solid var(--accent-border); color: var(--text-primary); }
`;