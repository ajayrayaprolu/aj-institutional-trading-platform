// File : src/pages/AdminAccessPage-grouped-preview.tsx
//======================================
// src/pages/AdminAccessPage.tsx
//======================================

import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { LogOut, UserRound } from "lucide-react";
type Role = "admin" | "user"; // Server-backed platform roles are required before mapping Primary/Secondary Admin.
type Broker = "fyers" | "indstocks" | "aliceblue" | "zerodha" | "dhan";
type Feature = "algohome" | "terminal" | "strategies" | "positions" | "monitor" | "broker-config";
type Account = {
  id: string; email: string; role: Role; platform_role?: "primary_admin" | "secondary_admin" | null; disabled: number; tenant_id?: string | null; tenant_name?: string | null; membership_role?: string | null;
  access?: { brokers?: Broker[]; features?: Feature[] };
};
const brokers: { id: Broker; label: string }[] = [
  { id: "fyers", label: "FYERS" }, { id: "indstocks", label: "INDSTOCKS" },
  { id: "aliceblue", label: "AliceBlue" }, { id: "zerodha", label: "Zerodha" }
];
const features: { id: Feature; label: string }[] = [
  { id: "algohome", label: "AlgoHome / charts" }, { id: "terminal", label: "Terminal" },
  { id: "strategies", label: "Strategies" }, { id: "positions", label: "Positions / orders" },
  { id: "monitor", label: "Monitor" }
];
async function api(url: string, init: RequestInit = {}) {
  const response = await fetch(url, {
    credentials: "include", cache: "no-store",
    headers: { "Content-Type": "application/json", ...(init.headers || {}) }, ...init
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || `Request failed (${response.status})`);
  return data;
}
export default function AdminAccessPage({ isPlatformAdmin = false }: { isPlatformAdmin?: boolean }) {
  const [users, setUsers] = useState<Account[]>([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [selectedBrokers, setSelectedBrokers] = useState<Broker[]>(["fyers"]);
  const [selectedFeatures, setSelectedFeatures] = useState<Feature[]>(["algohome"]);
  const [editing, setEditing] = useState<Account | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // AJ_TENANT_CREATE_LIST_UI_V1
  const [tenants, setTenants] = useState<Array<{ id: string; name: string; status?: string }>>([]);
  const [tenantBusy, setTenantBusy] = useState(false);
  const [selectedTenantId, setSelectedTenantId] = useState("");
  const [loginEmail, setLoginEmail] = useState("");
  const [isPrimaryAdmin, setIsPrimaryAdmin] = useState(false);
  const [expandedTenants, setExpandedTenants] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;

    api("/api/auth/me")
      .then((result) => {
        if (active) {
          setLoginEmail(result.user?.email ?? "");
          setIsPrimaryAdmin(Boolean(result.user?.isPrimaryAdmin));
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);
  const load = useCallback(async () => {
    const result = await api("/api/auth/admin-access/users");
    setUsers(result.users || []);
  }, []);
  useEffect(() => { void Promise.resolve().then(load).catch(e => setMessage(e instanceof Error ? e.message : String(e))); }, [load]);
  useEffect(() => {
    if (isPlatformAdmin) void loadTenants();
  }, [isPlatformAdmin]);
  const toggle = <T extends string,>(values: T[], value: T, set: (next: T[]) => void) =>
    set(values.includes(value) ? values.filter(v => v !== value) : [...values, value]);
  function resetForm() {
    setEditing(null); setEmail(""); setPassword(""); setConfirmPassword("");
    setRole("user"); setSelectedBrokers(["fyers"]); setSelectedFeatures(["algohome"]);
    setSelectedTenantId("");
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      if (editing) {
        if (editing.platform_role === "secondary_admin") {
          if (!isPrimaryAdmin) throw new Error("Only the Primary Admin can edit Secondary Admin profiles.");
          await api(`/api/auth/admin-access/users/${encodeURIComponent(editing.id)}`, {
            method: "PUT", body: JSON.stringify({ email: email.trim() })
          });
          setMessage("Secondary Admin profile updated.");
        } else {
          await api(`/api/auth/admin-access/users/${encodeURIComponent(editing.id)}`, {
            method: "PUT", body: JSON.stringify({ tenantId: selectedTenantId, brokers: selectedBrokers, features: selectedFeatures })
          });
          setMessage("Permissions saved.");
        }
      } else {
        if (isPlatformAdmin && role === "user" && !selectedTenantId) {
          throw new Error("Select a tenant before creating the Tenant Admin.");
        }

        if (password.length < 12) throw new Error("Use a password of at least 12 characters.");
        if (password !== confirmPassword) throw new Error("Passwords do not match.");
        await api("/api/auth/admin-access/users", {
          method: "POST",
          body: JSON.stringify({ email, password, confirmPassword, role, tenantId: selectedTenantId, brokers: selectedBrokers, features: selectedFeatures })
        });
        setMessage("Account created.");
      }
      resetForm(); await load();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Request failed."); }
    finally { setBusy(false); }
  }
  async function disable(account: Account) {
    try {
      await api(`/api/auth/admin-access/users/${encodeURIComponent(account.id)}/disabled`, {
        method: "PATCH", body: JSON.stringify({ disabled: !account.disabled })
      });
      await load();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Request failed."); }
  }
  function edit(account: Account) {
    setEditing(account); setRole(account.role); setEmail(account.email);
    setSelectedTenantId(account.tenant_id || "");
    setSelectedBrokers(account.access?.brokers || []); setSelectedFeatures(account.access?.features || []);
    setPassword(""); setConfirmPassword(""); setMessage(account.platform_role === "secondary_admin" ? `Editing Secondary Admin profile: ${account.email}` : `Editing permissions for ${account.email}`);
  }
  async function loadTenants() {
    try {
      const result = await api("/api/auth/admin-access/tenants");
      setTenants(Array.isArray(result.tenants) ? result.tenants : []);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to load tenants.");
    }
  }

  async function createTenant() {
    const answer = window.prompt("Enter the new tenant name:");
    if (answer === null) return;

    const name = answer.trim();
    if (!name) {
      setMessage("Tenant name cannot be empty.");
      return;
    }
    if (name.length > 100) {
      setMessage("Tenant name must be 100 characters or fewer.");
      return;
    }

    setTenantBusy(true);
    setMessage("");
    try {
      await api("/api/auth/admin-access/tenants", {
        method: "POST",
        body: JSON.stringify({ name })
      });
      await loadTenants();
      setMessage(`Tenant "${name}" created successfully.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Tenant creation failed.");
    } finally {
      setTenantBusy(false);
    }
  }

  useEffect(() => {
    void loadTenants();
  }, []);
  const adminStyle: CSSProperties = { background: "#0b1020", color: "#e5e7eb", minHeight: "100vh", padding: 24, fontFamily: "Inter,system-ui,sans-serif" };
  const panel: CSSProperties = { maxWidth: 1050, margin: "0 auto 18px", padding: 22, border: "1px solid #334155", borderRadius: 14, background: "#111827" };
  const label: CSSProperties = { display: "flex", gap: 9, alignItems: "center", padding: "8px 0" };
  const field: CSSProperties = { display: "block", width: "100%", padding: 10, margin: "6px 0 12px", background: "#0b1220", color: "inherit", border: "1px solid #334155", borderRadius: 8 };
  const button: CSSProperties = { padding: "10px 14px", margin: "6px 8px 6px 0", border: 0, borderRadius: 8, background: "#4059c7", color: "white", cursor: "pointer" };
  return <main style={adminStyle}>
    <section style={panel}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0 }}>AJ User & Broker Access</h1>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            title={loginEmail || "Signed-in profile"}
            aria-label={loginEmail || "Signed-in profile"}
            style={{
              width: 46,
              height: 46,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              border: "1px solid #293449",
              borderRadius: 12,
              background: "#0b1020",
              color: "#94a3b8",
              flexShrink: 0,
            }}
          >
            <UserRound size={19} />
          </span>

          <span
            title={loginEmail || "Signed-in profile"}
            style={{ color: "#94a3b8", fontSize: 13 }}
          >
            {loginEmail || "Signed-in user"}
          </span>

          <button
            /* AJ_ADMIN_EXIT_ICON_V1 */
            type="button"
            title="Sign out"
            aria-label="Sign out"
            onClick={async () => {
              try {
                await fetch("/api/auth/logout", {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/json" },
                  body: "{}"
                });
              } finally {
                window.location.assign("/");
              }
            }}
            style={{
              width: 46, height: 46, display: "inline-flex", alignItems: "center", justifyContent: "center",
              border: "1px solid #293449", borderRadius: 12, background: "#0b1020",
              color: "#94a3b8", cursor: "pointer", flexShrink: 0
            }}
          >
            <LogOut size={17} />
          </button>
        </div>
      </div>
      <p>{isPlatformAdmin ? "Platform administrators manage tenants and tenant access. Tenant users are restricted to assigned brokers and features." : "Manage normal users and permissions only within your assigned tenant."}</p>
      {message && <p role="status">{message}</p>}
      <form onSubmit={submit}>
        <h2>{editing ? "Update Access" : "Create Account"}</h2>
        <label>Email address<input style={field} type="email" required disabled={!!editing && !(editing.platform_role === "secondary_admin" && isPrimaryAdmin)} value={email} onChange={e => setEmail(e.target.value)} /></label>
        {!editing && <><label>Password (minimum 12 characters)<input style={field} type="password" minLength={12} required value={password} onChange={e => setPassword(e.target.value)} /></label><label>Confirm password<input style={field} type="password" minLength={12} required value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} /></label>
          {isPlatformAdmin ? (
			<label>
				Role
				<select
				style={field}
				value={role}
				onChange={e => {
					setRole(e.target.value as Role);
					setSelectedTenantId("");
				}}
				>
				<option value="user">Tenant Admin</option>
				<option value="admin" disabled={!isPrimaryAdmin}>Secondary Admin</option>
				</select>
			</label>
			) : (
			<p>New accounts will be normal users in your assigned tenant.</p>
			)}</>}        
		{/* AJ_TENANT_ASSIGNMENT_UI_V1 */}
        {isPlatformAdmin && role === "user" && editing?.platform_role !== "secondary_admin" && <label>
          Tenant / company
          <select style={field} value={selectedTenantId} onChange={e => setSelectedTenantId(e.target.value)} required>
            <option value="">Select tenant</option>
            {tenants.map(tenant => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}
          </select>
        </label>}
        {/* AJ_ADMIN_THREE_COLUMN_LAYOUT_V2 */}
        {role === "user" && editing?.platform_role !== "secondary_admin" && <div style={{
          display: "grid",
          gridTemplateColumns: isPlatformAdmin ? "repeat(3, minmax(0, 1fr))" : "repeat(2, minmax(0, 1fr))",
          gap: 20,
          alignItems: "start",
          margin: "16px 0"
        }}>
          <section style={{ minWidth: 0 }}>
            <h3 style={{ marginTop: 0 }}>Allowed brokers</h3>
            {brokers.map(b => <label style={label} key={b.id}>
              <input type="checkbox" checked={selectedBrokers.includes(b.id)} onChange={() => toggle(selectedBrokers, b.id, setSelectedBrokers)} />
              {b.label}
            </label>)}
          </section>
          <section style={{ minWidth: 0 }}>
            <h3 style={{ marginTop: 0 }}>Allowed features</h3>
            {features.map(f => <label style={label} key={f.id}>
              <input type="checkbox" checked={selectedFeatures.includes(f.id)} onChange={() => toggle(selectedFeatures, f.id, setSelectedFeatures)} />
              {f.label}
            </label>)}
          </section>
          {isPlatformAdmin && !editing && <section style={{
            minWidth: 0,
            padding: 14,
            border: "1px solid #334155",
            borderRadius: 10,
            background: "#0b1220"
          }}>
            <h3 style={{ marginTop: 0 }}>Manage Tenants</h3>
            <button style={button} type="button" disabled={tenantBusy} onClick={() => void createTenant()}>Create Tenant</button>
            <h4 style={{ marginBottom: 8 }}>Existing tenants</h4>
            <button style={button} type="button" disabled={tenantBusy} onClick={() => void loadTenants()}>Refresh Tenants</button>
            {tenants.length === 0 ? <p style={{ color: "#94a3b8", marginBottom: 0 }}>No tenants created yet.</p> :
              <ul style={{ margin: "8px 0 0", paddingLeft: 20 }}>
                {tenants.map(tenant => <li key={tenant.id} style={{ padding: "5px 0" }}>{tenant.name}</li>)}
              </ul>}
          </section>}
        </div>}
        {(role === "admin" || editing?.platform_role === "secondary_admin") && <p>{editing?.platform_role === "secondary_admin" ? "Update the Secondary Admin profile email. Platform access is managed by the server." : "Administrator accounts receive all brokers and features automatically."}</p>}
        <button style={button} disabled={busy} type="submit">{busy ? "Saving…" : editing ? "Save Access" : "Create Account"}</button>
        {editing && <button style={{ ...button, background: "#334155" }} type="button" onClick={resetForm}>Cancel</button>}
      </form>
    </section>
    <section style={panel}>
      <h2>Manage Users</h2>
      <p style={{ color: "#94a3b8" }}>Platform accounts are listed first. Expand a tenant to view its Tenant Admin and Tenant Users. Use Edit to update access; the server remains responsible for authorization.</p>
      <div style={{ display: "grid", gap: 12 }}>
        <section style={{ border: "1px solid #334155", borderRadius: 10, overflow: "hidden" }}>
          <h3 style={{ margin: 0, padding: "12px 14px", background: "#0b1220" }}>Platform accounts</h3>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", minWidth: 1120, borderCollapse: "collapse", whiteSpace: "nowrap" }}>
              <thead><tr>{["Email", "Role", "Tenant", "Brokers", "Features", "Status", "Actions"].map(x => <th key={x} style={{ textAlign: "left", padding: 10, borderBottom: "1px solid #334155" }}>{x}</th>)}</tr></thead>
              <tbody>{users.filter(u => !!u.platform_role).map(u => <tr key={u.id}>
                <td style={{ padding: 10 }}>{u.email}</td>
                <td style={{ padding: 10, fontWeight: 700, color: "#f87171" }}>{u.platform_role === "primary_admin" ? "Primary Admin" : "Secondary Admin"}</td>
                <td style={{ padding: 10 }}>—</td><td style={{ padding: 10 }}>All brokers</td><td style={{ padding: 10 }}>All features</td><td style={{ padding: 10 }}>{u.disabled ? "Disabled" : "Active"}</td>
                <td style={{ padding: 10 }}>
                  {u.platform_role === "secondary_admin" && isPrimaryAdmin && <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <button style={button} type="button" onClick={() => edit(u)}>Edit Profile</button>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}><input type="checkbox" checked={!!u.disabled} onChange={() => { if (window.confirm(u.disabled ? `Enable access for ${u.email}?` : `Disable access for ${u.email}?`)) void disable(u); }} />{u.disabled ? "Enable access" : "Disable access"}</label>
                    <button style={{ ...button, background: "#991b1b" }} disabled={busy} type="button" onClick={async () => { if (!window.confirm(`Permanently delete Secondary Admin ${u.email}? This cannot be undone.`)) return; setBusy(true); try { await api(`/api/auth/admin-access/users/${encodeURIComponent(u.id)}`, { method: "DELETE" }); setMessage("Secondary Admin deleted."); await load(); } catch (e) { setMessage(e instanceof Error ? e.message : "Delete failed."); } finally { setBusy(false); } }}>Delete</button>
                  </div>}
                </td>
              </tr>)}</tbody>
            </table>
          </div>
        </section>
        {Array.from(users.filter(u => !u.platform_role).reduce((groups, u) => {
          const key = u.tenant_id || "__unassigned__";
          const name = u.tenant_name || "Unassigned / no active tenant";
          if (!groups.has(key)) groups.set(key, { key, name, users: [] as Account[] });
          groups.get(key)!.users.push(u);
          return groups;
        }, new Map<string, { key: string; name: string; users: Account[] }>()).values()).sort((a, b) => a.name.localeCompare(b.name)).map(group => {
          const expanded = expandedTenants[group.key] ?? false;
          return <section key={group.key} style={{ border: "1px solid #334155", borderRadius: 10, overflow: "hidden" }}>
            <button type="button" aria-expanded={expanded} onClick={() => setExpandedTenants(prev => ({ ...prev, [group.key]: !expanded }))} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, textAlign: "left", padding: "13px 14px", background: "#0b1220", color: "#e5e7eb", border: 0, cursor: "pointer", fontWeight: 700 }}>
              <span aria-hidden="true" style={{ width: 20, fontSize: 20 }}>{expanded ? "−" : "+"}</span><span>{group.name}</span><span style={{ marginLeft: "auto", color: "#94a3b8", fontWeight: 400 }}>{group.users.length} account{group.users.length === 1 ? "" : "s"}</span>
            </button>
            {expanded && <div style={{ overflowX: "auto" }}><table style={{ width: "100%", minWidth: 1120, borderCollapse: "collapse", whiteSpace: "nowrap" }}>
              <thead><tr>{["Email", "Role", "Tenant", "Brokers", "Features", "Status", "Actions"].map(x => <th key={x} style={{ textAlign: "left", padding: 10, borderBottom: "1px solid #334155", background: "#111827" }}>{x}</th>)}</tr></thead>
              <tbody>{group.users.slice().sort((a, b) => (a.membership_role === "tenant_admin" ? 0 : 1) - (b.membership_role === "tenant_admin" ? 0 : 1) || a.email.localeCompare(b.email)).map(u => <tr key={u.id}>
                <td style={{ padding: 10 }}>{u.email}</td><td style={{ padding: 10, fontWeight: 600 }}>{u.membership_role === "tenant_admin" ? "Tenant Admin" : "Tenant User"}</td><td style={{ padding: 10 }}>{u.tenant_name || "—"}</td><td style={{ padding: 10 }}>{(u.access?.brokers || []).join(", ") || "—"}</td><td style={{ padding: 10 }}>{(u.access?.features || []).join(", ") || "—"}</td><td style={{ padding: 10 }}>{u.disabled ? "Disabled" : "Active"}</td>
                <td style={{ padding: 10 }}><div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button style={button} type="button" onClick={() => edit(u)}>Edit</button>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}><input type="checkbox" checked={!!u.disabled} onChange={() => { if (window.confirm(u.disabled ? `Enable access for ${u.email}?` : `Disable access for ${u.email}?`)) void disable(u); }} />{u.disabled ? "Enable access" : "Disable access"}</label>
                  <button style={{ ...button, background: "#991b1b" }} disabled={busy} type="button" onClick={async () => { if (!window.confirm(`Permanently delete account ${u.email}? This cannot be undone.`)) return; setBusy(true); try { await api(`/api/auth/admin-access/users/${encodeURIComponent(u.id)}`, { method: "DELETE" }); setMessage("Account deleted."); await load(); } catch (e) { setMessage(e instanceof Error ? e.message : "Delete failed."); } finally { setBusy(false); } }}>Delete Account</button>
                </div></td>
              </tr>)}</tbody>
            </table></div>}
          </section>;
        })}
      </div>
      <button style={{ ...button, marginTop: 12 }} type="button" onClick={() => void load()}>Refresh</button><a style={{ color: "#93c5fd", marginLeft: 12 }} href="/">Back to AlgoHome</a>
    </section>
  </main>;
}








