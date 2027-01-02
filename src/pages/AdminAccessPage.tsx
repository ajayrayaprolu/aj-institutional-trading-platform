//======================================
// File : src/pages/AdminAccessPage.tsx
//======================================
import { useCallback, useEffect, useState, useRef, type CSSProperties, type FormEvent } from "react";
import { useTheme } from "../theme/useTheme";
import AJInstitutionalMasterHeader, { type AJBrokerState } from "../components/AJInstitutionalMasterHeader";
import { clearNavigationState, navigateToPage, navigateToWorkspacePage, setNavigationUser } from "../core/navigation/navigationController";
type Role = "admin" | "user" | "aiops_user"; // Server-backed platform roles are required before mapping Primary/Admin.
type MembershipRole = "tenant_admin" | "tenant_user";
type Broker = "fyers" | "indstocks" | "aliceblue" | "zerodha" | "dhan";
type Feature = "algohome" | "terminal" | "strategies" | "positions" | "monitor" | "broker-config" | "messaging-config";
type Account = {
  id: string; email: string; role: Role; platform_role?: "primary_admin" | "secondary_admin" | "aiops_user" | null; disabled: number; tenant_id?: string | null; tenant_name?: string | null; membership_role?: string | null;
  access?: { brokers?: Broker[]; features?: Feature[]; };
};
const brokers: { id: Broker; label: string; }[] = [
  { id: "fyers", label: "FYERS" }, { id: "indstocks", label: "INDSTOCKS" },
  { id: "aliceblue", label: "AliceBlue" }, { id: "zerodha", label: "Zerodha" }, { id: "dhan", label: "Dhan" }
];
const features: { id: Feature; label: string; }[] = [
  { id: "algohome", label: "AlgoHome" },
  { id: "terminal", label: "Live Charts & Signals" },
  { id: "strategies", label: "Strategies & Builder" },
  { id: "positions", label: "Positions & Orders" },
  { id: "monitor", label: "Algo Monitor" },
  { id: "broker-config", label: "Integrations & Settings" },
  { id: "messaging-config", label: "Messaging & Notifications" }
];

const featureLabels: Record<Feature, string> = {
  algohome: "AlgoHome",
  terminal: "Live Charts & Signals",
  strategies: "Strategies & Builder",
  positions: "Positions & Orders",
  monitor: "Algo Monitor",
  "broker-config": "Integrations & Settings",
  "messaging-config": "Messaging & Notifications"
};

function featureLabel(feature: string): string {
  return featureLabels[feature as Feature] ?? features.find(item => item.id === feature)?.label ?? feature;
}
async function api(url: string, init: RequestInit = {}) {
  const response = await fetch(url, {
    credentials: "include", cache: "no-store",
    headers: { "Content-Type": "application/json", ...(init.headers || {}) }, ...init
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || `Request failed (${response.status})`);
  return data;
}
export default function AdminAccessPage({ isPlatformAdmin = false, isAIOpsUser = false, brokerCards }: { isPlatformAdmin?: boolean; isAIOpsUser?: boolean; brokerCards: AJBrokerState[]; }) {
  const [users, setUsers] = useState<Account[]>([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [membershipRole, setMembershipRole] = useState<MembershipRole>("tenant_user");
  const [selectedBrokers, setSelectedBrokers] = useState<Broker[]>(["fyers"]);
  const [selectedFeatures, setSelectedFeatures] = useState<Feature[]>(["algohome"]);
  const [editing, setEditing] = useState<Account | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [accountSaveSuccess, setAccountSaveSuccess] = useState("");
  const [policySaveSuccess, setPolicySaveSuccess] = useState("");
  const [tenantSaveSuccess, setTenantSaveSuccess] = useState("");
  const [tenants, setTenants] = useState<Array<{ id: string; name: string; status?: string; }>>([]);
  const [tenantBusy, setTenantBusy] = useState(false);
  const [selectedTenantId, setSelectedTenantId] = useState("");
  const [loginEmail, setLoginEmail] = useState("");
  const [isPrimaryAdmin, setIsPrimaryAdmin] = useState(false);
  const [expandedTenants, setExpandedTenants] = useState<Record<string, boolean>>({});
  
  const [policyTenantId, setPolicyTenantId] = useState("");
  const [policyBrokers, setPolicyBrokers] = useState<Broker[]>([]);
  const [policyFeatures, setPolicyFeatures] = useState<Feature[]>([]);
  const [policyLoading, setPolicyLoading] = useState(false);
  const [policySaving, setPolicySaving] = useState(false);
  const [accountDefaultsLoading, setAccountDefaultsLoading] = useState(false);
  const [accountDefaultsReady, setAccountDefaultsReady] = useState(false);
  const accountDefaultsRequest = useRef(0);
  const accountFormRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let active = true;

    api("/api/auth/me")
      .then((result) => {
        if (active) {
          setLoginEmail(result.user?.email ?? "");
          setIsPrimaryAdmin(Boolean(result.user?.isPrimaryAdmin));
        }
      })
      .catch(() => { });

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
    if (isPlatformAdmin || isAIOpsUser) void loadTenants();
  }, [isPlatformAdmin, isAIOpsUser]);
  const toggle = <T extends string,>(values: T[], value: T, set: (next: T[]) => void) =>
    set(values.includes(value) ? values.filter(v => v !== value) : [...values, value]);
  function resetForm() {
	setEditing(null); setEmail(""); setPassword(""); setConfirmPassword("");
	setRole("user"); setMembershipRole("tenant_user"); setSelectedBrokers(["fyers"]); setSelectedFeatures(["algohome"]);
	setSelectedTenantId("");
	
	accountDefaultsRequest.current += 1;
	setAccountDefaultsLoading(false);
	setAccountDefaultsReady(false);
	}
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setAccountSaveSuccess("");
	if (
	  !editing &&
	  isPlatformAdmin &&
	  role === "user" &&
	  selectedTenantId &&
	  (accountDefaultsLoading || !accountDefaultsReady)
    ) {
      setBusy(false);
      setMessage("Wait until the selected tenant's default permissions have loaded successfully.");
      return;
    }
    try {
      if (editing) {
        if (editing.platform_role === "primary_admin") {
          if (!isPrimaryAdmin || editing.id === "") {
            throw new Error("Only the signed-in SuperAdmin can change this tenant assignment.");
          }
          await api(`/api/auth/admin-access/users/${encodeURIComponent(editing.id)}`, {
            method: "PUT",
            body: JSON.stringify({ tenantId: selectedTenantId })
          });
          setMessage("SuperAdmin tenant group updated.");
        } else if (editing.platform_role === "secondary_admin" || editing.platform_role === "aiops_user") {
          if (!isPlatformAdmin) throw new Error("Only platform administrators can edit platform-account profiles.");
          await api(`/api/auth/admin-access/users/${encodeURIComponent(editing.id)}`, {
            method: "PUT", body: JSON.stringify({ email: email.trim() })
          });
          setMessage(`${editing.platform_role === "aiops_user" ? "AIOpsUser" : "Admin"} profile updated.`);
        } else {
          await api(`/api/auth/admin-access/users/${encodeURIComponent(editing.id)}`, {
            method: "PUT", body: JSON.stringify({ tenantId: selectedTenantId, membershipRole, brokers: selectedBrokers, features: selectedFeatures })
          });
          setMessage("Account role and permissions saved.");
        }
      } else {
        if ((isPlatformAdmin || isAIOpsUser) && role !== "admin" && !selectedTenantId) {
          throw new Error("Select a tenant before creating this account.");
        }
        if (role === "aiops_user" && !isPlatformAdmin) {
          throw new Error("Only platform administrators can create AIOpsUsers.");
        }

		if (password.length < 6) {
		throw new Error("Use a password of at least 6 characters.");
		}
		if (password !== confirmPassword) throw new Error("Passwords do not match.");
		
        await api("/api/auth/admin-access/users", {
          method: "POST",
          body: JSON.stringify({
			email,
			password,
			confirmPassword,
			role,
			tenantId: selectedTenantId,
			...(
				isAIOpsUser
				? {}
				: {
					brokers: selectedBrokers,
					features: selectedFeatures
					}
			   )
		    })
        });
        setMessage("Account created.");
      }
      resetForm();
      await load();
      setAccountSaveSuccess(editing ? "Changes saved successfully." : "Account created successfully.");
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
	  accountDefaultsRequest.current += 1;
	  setAccountDefaultsLoading(false);
	  setAccountDefaultsReady(false);
  
	  setEditing(account); setRole(account.role); setMembershipRole(account.membership_role === "tenant_admin" ? "tenant_admin" : "tenant_user"); setEmail(account.email);
	  setSelectedTenantId(account.tenant_id || "");
	  setSelectedBrokers(account.access?.brokers || []); setSelectedFeatures(account.access?.features || []);
	  setPassword(""); setConfirmPassword(""); setMessage(account.platform_role === "primary_admin" ? `Editing SuperAdmin tenant group: ${account.email}` : account.platform_role === "secondary_admin" ? `Editing Admin profile: ${account.email}` : account.platform_role === "aiops_user" ? `Editing AIOpsUser profile: ${account.email}` : `Editing permissions for ${account.email}`);
	  setAccountSaveSuccess("");
	  accountFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  
  async function loadTenants() {
    try {
      const result = await api("/api/auth/admin-access/tenants");
      setTenants(Array.isArray(result.tenants) ? result.tenants : []);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to load tenants.");
    }
  }

  async function loadAccountTenantDefaults(tenantId: string) {
    const requestId = ++accountDefaultsRequest.current;
  
    setSelectedBrokers([]);
    setSelectedFeatures([]);
    setAccountDefaultsReady(false);
    setAccountDefaultsLoading(Boolean(tenantId));
    setMessage("");
  
    if (!tenantId) {
      return;
    }
  
    try {
      const result = await api(
        `/api/auth/admin-access/tenants/${encodeURIComponent(tenantId)}/policy`
      );
  
      if (requestId !== accountDefaultsRequest.current) return;
  
      if (
        !Array.isArray(result.brokers) ||
        !Array.isArray(result.features) ||
        result.brokers.length === 0 ||
        result.features.length === 0
      ) {
        throw new Error("The selected tenant has invalid default permissions.");
      }
  
      setSelectedBrokers(result.brokers as Broker[]);
      setSelectedFeatures(result.features as Feature[]);
      setAccountDefaultsReady(true);
    } catch (error) {
      if (requestId !== accountDefaultsRequest.current) return;
  
      setSelectedBrokers([]);
      setSelectedFeatures([]);
      setAccountDefaultsReady(false);
  
      setMessage(
        error instanceof Error
          ? error.message
          : "Unable to load tenant defaults."
      );
    } finally {
      if (requestId === accountDefaultsRequest.current) {
        setAccountDefaultsLoading(false);
      }
    }
  }

  async function loadTenantPolicy(tenantId: string) {
    setPolicyTenantId(tenantId);
    setPolicyBrokers([]);
    setPolicyFeatures([]);

    if (!tenantId) {
      setPolicyLoading(false);
      return;
    }

    setPolicyLoading(true);
    setMessage("");

    try {
      const result = await api(
        `/api/auth/admin-access/tenants/${encodeURIComponent(tenantId)}/policy`
      );

      setPolicyBrokers(
        Array.isArray(result.brokers) ? result.brokers as Broker[] : []
      );
      setPolicyFeatures(
        Array.isArray(result.features) ? result.features as Feature[] : []
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to load tenant policy.");
    } finally {
      setPolicyLoading(false);
    }
  }

  async function saveTenantPolicy() {
    if (!policyTenantId) {
      setMessage("Select a tenant before saving its default permissions.");
      return;
    }

    if (policyBrokers.length === 0 || policyFeatures.length === 0) {
      setMessage("Select at least one broker and one feature.");
      return;
    }

    setPolicySaving(true);
    setMessage("");
    setPolicySaveSuccess("");

    try {
      const result = await api(
        `/api/auth/admin-access/tenants/${encodeURIComponent(policyTenantId)}/policy`,
        {
          method: "PUT",
          body: JSON.stringify({
            brokers: policyBrokers,
            features: policyFeatures
          })
        }
      );

      if (Array.isArray(result.brokers)) {
        setPolicyBrokers(result.brokers as Broker[]);
      }
      if (Array.isArray(result.features)) {
        setPolicyFeatures(result.features as Feature[]);
      }

setMessage("Tenant default permissions saved successfully. Existing users' individual permissions were not changed.");
setPolicySaveSuccess("Tenant permissions saved successfully.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to save tenant policy.");
    } finally {
      setPolicySaving(false);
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
    setTenantSaveSuccess("");
    try {
      await api("/api/auth/admin-access/tenants", {
        method: "POST",
        body: JSON.stringify({ name })
      });
      await loadTenants();
      setMessage(`Tenant "${name}" created successfully.`);
      setTenantSaveSuccess("Tenant created successfully.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Tenant creation failed.");
    } finally {
      setTenantBusy(false);
    }
  }
  async function deleteTenant(tenant: { id: string; name: string }) {
    // Count active memberships from users state
    const activeMembershipCount = users.filter(
      u => u.tenant_id === tenant.id && u.membership_role && u.disabled === 0
    ).length;

    const confirmed = window.confirm(
      `This tenant has ${activeMembershipCount} assigned user${activeMembershipCount !== 1 ? 's' : ''}. ` +
      `Archiving it will revoke their active tenant memberships. ` +
      `Their user accounts will remain, but they will need to be assigned to another tenant if they require tenant access.\n\n` +
      `Archive tenant "${tenant.name}"?`
    );

    if (!confirmed) return;

    setTenantBusy(true);
    setMessage("");
    setTenantSaveSuccess("");

    try {
      const result = await api(
        `/api/auth/admin-access/tenants/${encodeURIComponent(tenant.id)}`,
        { method: "DELETE" }
      );

      await loadTenants();
      const revokedCount = result.tenant?.revokedMemberships ?? activeMembershipCount;
      setMessage(`Tenant "${tenant.name}" archived successfully. ${revokedCount} active membership${revokedCount !== 1 ? 's were' : ' was'} revoked.`);
      setTenantSaveSuccess("Tenant archived successfully.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Tenant archive failed."
      );
    } finally {
      setTenantBusy(false);
    }
  }

  useEffect(() => {
    void loadTenants();
  }, []);
  const { theme, toggleTheme } = useTheme();
  const light = theme === "light";
  const dark = !light;

  const palette = {
    bg: dark ? "#050b16" : "#eef3f9",
    panel: dark ? "#0b1423" : "#ffffff",
    panel2: dark ? "#101c2e" : "#f8fafc",
    line: dark ? "#243247" : "#d7e1ed",
    text: dark ? "#eaf2ff" : "#15243a",
    muted: dark ? "#91a3bc" : "#61728a"
  };
  const muted = palette.muted;

  const panel: CSSProperties = {
    maxWidth: 1050,
    margin: "0 auto 18px",
    padding: 22,
    border: `1px solid ${palette.line}`,
    borderRadius: 14,
    background: palette.panel,
    color: palette.text
  };

  const label: CSSProperties = {
    display: "flex",
    gap: 9,
    alignItems: "center",
    padding: "8px 0"
  };

  const field: CSSProperties = {
    display: "block",
    width: "100%",
    padding: 10,
    margin: "6px 0 12px",
    background: palette.panel2,
    color: palette.text,
    border: `1px solid ${palette.line}`,
    borderRadius: 8
  };

  const button: CSSProperties = {
    padding: "10px 14px",
    margin: "6px 8px 6px 0",
    border: 0,
    borderRadius: 8,
    background: light ? "#4059c7" : "#1d4ed8",
    color: "#ffffff",
    cursor: "pointer"
  };

  return (
    <div className="aj-workspace-shell aj-workspace-shared-header">
      <AJInstitutionalMasterHeader
        activePage="admin"
        brokers={brokerCards}
        canManageUsers={true}
        onNavigate={(page) => {
          if (page === "admin") {
            navigateToPage("admin-users");
          } else if (page === "charts") {
            navigateToPage("livecharts");
          } else {
            navigateToWorkspacePage(page);
          }
        }}
        onHome={() => navigateToPage("home")}
        onToggleTheme={toggleTheme}
        theme={theme}
        onSignOut={() => {
          void fetch("/api/auth/logout", {
            method: "POST",
            credentials: "include"
          }).finally(() => {
            clearNavigationState();
            setNavigationUser(null);
            window.location.assign("/");
          });
        }}
        profileLabel={loginEmail || "Account"}
        showProfileControls={true}
      />
      <main style={{
        minHeight: "100vh",
        boxSizing: "border-box",
        padding: "0 22px 36px",
        color: palette.text,
        background: palette.bg,
        fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
      }}>
        <header style={{ display: "flex", justifyContent: "flex-start", alignItems: "flex-start", gap: 18, flexWrap: "wrap", marginBottom: 12 }}>
          <div><h1 style={{ margin: "0 0 8px", fontSize: "clamp(27px, 3vw, 38px)", letterSpacing: "-.045em", lineHeight: 1.12, fontWeight: 850 }}>AJ User & Broker Access</h1><p style={{ margin: 0, maxWidth: 800, color: muted, fontSize: 13, lineHeight: 1.7 }}>Platform administrators manage tenants, platform accounts, and tenant access.</p></div>
        </header>

        <section ref={accountFormRef} style={{ ...panel, maxWidth: 1500, width: "100%", scrollMarginTop: 100 }}>
          <p>{isAIOpsUser ? "Manage normal Tenant Users across tenant groups. AIOpsUsers cannot manage tenant records or platform accounts." : isPlatformAdmin ? "Platform administrators manage tenants, platform accounts, and tenant access." : "Manage users and permissions only within your assigned tenant."}</p>
          {message && <p role="status">{message}</p>}
          <form onSubmit={submit} autoComplete="off">
            <h2>{editing ? "Update Access" : "Create Account"}</h2>
            <div style={{
              display: "grid",
              gridTemplateColumns: editing ? "repeat(3, minmax(0, 1fr))" : "repeat(5, minmax(0, 1fr))",
              gap: 12,
              alignItems: "start"
            }}>
              <label style={{ display: "grid", gridTemplateRows: "40px auto", minWidth: 0, textAlign: "center" }}>
                Email address
                <input
                  style={field}
                  type="email"
                  name="new-account-email"
                  autoComplete="off"
                  placeholder="john.doe@example.com"
                  required
                  disabled={!!editing && !((editing.platform_role === "secondary_admin" && isPrimaryAdmin) || (editing.platform_role === "aiops_user" && isPlatformAdmin))}
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                />
              </label>
              {!editing && <>
			  
			<label style={{ display: "grid", gridTemplateRows: "40px auto", minWidth: 0, textAlign: "center" }}>Password (min 6 characters)<input style={field} type="password" name="new-account-password" autoComplete="new-password" minLength={6} required value={password} onChange={e => setPassword(e.target.value)} /></label>
			<label style={{ display: "grid", gridTemplateRows: "40px auto", minWidth: 0, textAlign: "center" }}>Confirm password<input style={field} type="password" name="confirm-new-account-password" autoComplete="new-password" minLength={6} required value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} /></label>
				
                {isPlatformAdmin ? (
                  <label style={{ display: "grid", gridTemplateRows: "40px auto", minWidth: 0, textAlign: "center" }}>Role
                    <select
                      style={field}
                      value={role}
                      onChange={e => {
                        setRole(e.target.value as Role);
                        setSelectedTenantId("");
                      }}
                    >
                      <option value="user">Tenant Admin</option>
                      <option value="admin" disabled={!isPrimaryAdmin}>Admin</option>
                      <option value="aiops_user">AIOpsUser</option>
                    </select>
                  </label>
                ) : (
                  <p>New accounts will be normal users in your assigned tenant.</p>
                )}
              </>}
              {editing && !editing.platform_role && !isAIOpsUser && <label style={{ display: "grid", gridTemplateRows: "40px auto", minWidth: 0, textAlign: "center" }}>
                Account role
                <select
                  style={field}
                  value={membershipRole}
                  onChange={e => setMembershipRole(e.target.value as MembershipRole)}
                >
                  <option value="tenant_user">Tenant User</option>
                  <option value="tenant_admin" disabled={!isPlatformAdmin && editing.membership_role === "tenant_admin"}>Tenant Admin</option>
                </select>
              </label>}
              {(isPlatformAdmin || isAIOpsUser) &&
                ((role !== "admin" && editing?.platform_role !== "secondary_admin" && editing?.platform_role !== "aiops_user") ||
                  (editing?.platform_role === "primary_admin" && isPrimaryAdmin)) && <label style={{ display: "grid", gridTemplateRows: "40px auto", minWidth: 0, textAlign: "center" }}>
                  Tenant / company
                  <select
                    style={field}
                    value={selectedTenantId}
					  onChange={e => {
					    const tenantId = e.target.value;
					    setSelectedTenantId(tenantId);
					    
					    if (!editing && role === "user" && isPlatformAdmin) {
					 	   void loadAccountTenantDefaults(tenantId);
					    }
					  }}
                    required={editing?.platform_role !== "primary_admin"}
                  >
                    <option value="">{editing?.platform_role === "primary_admin" ? "No tenant group" : "Select tenant"}</option>
                    {tenants.map(tenant => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}
                  </select>
                </label>}
            </div>
            {(
              role === "user" ||
              role === "aiops_user" ||
              (isPlatformAdmin && !isAIOpsUser && !editing)
            ) &&
              editing?.platform_role !== "secondary_admin" &&
              editing?.platform_role !== "aiops_user" && <div style={{
                display: "grid",
                gridTemplateColumns: isPlatformAdmin && !isAIOpsUser && !editing
                  ? "repeat(3, minmax(0, 1fr))"
                  : "repeat(2, minmax(0, 1fr))",
                gap: 2,
                alignItems: "start",
                margin: "16px 0"
              }}>
                {(role === "user" || role === "aiops_user") && <>
                  <section style={{
                    minWidth: 0,
                    padding: 14,
                    border: `1px solid ${palette.line}`,
                    borderRadius: 10,
                    background: palette.panel
                  }}>
                    <h3 style={{ marginTop: 0 }}>Allowed brokers</h3>
                    {brokers.map(b => <label style={label} key={b.id}>
                      <input type="checkbox" checked={selectedBrokers.includes(b.id)} onChange={() => toggle(selectedBrokers, b.id, setSelectedBrokers)} />
                      {b.label}
                    </label>)}
{!editing && (role === "user" || role === "aiops_user") && (
<button
				style={button}
				disabled={
					busy ||
					(
					!editing &&
					isPlatformAdmin &&
					role === "user" &&
					Boolean(selectedTenantId) &&
					(accountDefaultsLoading || !accountDefaultsReady)
					)
				}
				type="submit"
			>{busy ? "Saving…" : editing ? "Save Access" : "Create Account"}</button>
)}

                  </section>
                  <section style={{
                    minWidth: 0,
                    padding: 14,
                    border: `1px solid ${palette.line}`,
                    borderRadius: 10,
                    background: palette.panel
                  }}>
                    <h3 style={{ marginTop: 0 }}>Allowed features</h3>
                    {features.map(f => <label style={label} key={f.id}>
                      <input type="checkbox" checked={selectedFeatures.includes(f.id)} onChange={() => toggle(selectedFeatures, f.id, setSelectedFeatures)} />
                      {f.label}
                    </label>)}
                  </section>
                </>}
                {isPlatformAdmin && !isAIOpsUser && !editing && <section style={{
      minWidth: 0,
      padding: 14,
      border: `1px solid ${palette.line}`,
      borderRadius: 10,
      background: palette.panel
    }}>
      <h3 style={{ marginTop: 0 }}>Manage Tenants</h3>

      <h4 style={{ marginBottom: 8 }}>Existing tenants</h4>

      {tenants.length === 0 ? (
        <p style={{ color: palette.muted, marginBottom: 0 }}>
          No tenants created yet.
        </p>
      ) : (
        <div style={{ marginTop: 8 }}>
          {tenants.map(tenant => (
            <div
              key={tenant.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                padding: "6px 0",
              }}
            >
              <span style={{
                minWidth: 0,
                overflowWrap: "anywhere"
              }}>
                {tenant.name}
              </span>

              <button
                type="button"
                style={{
                  ...button,
                  padding: "4px 9px",
                  fontSize: 12,
                  flexShrink: 0
                }}
                disabled={tenantBusy}
                onClick={() => void deleteTenant(tenant)}
              >
                Delete
              </button>
            </div>
          ))}
        </div>
      )}

      <button
        style={{ ...button, marginTop: 12 }}
        type="button"
        disabled={tenantBusy}
        onClick={() => void createTenant()}
      >
        Create Tenant
      </button>

      {tenantSaveSuccess && (
        <span
          role="status"
          style={{
            display: "inline-block",
            margin: "6px 8px",
            color: "#16a34a",
            fontWeight: 700
          }}
        >
          {tenantSaveSuccess}
        </span>
      )}
    </section>}
            </div>}
            {(role === "admin" || editing?.platform_role === "secondary_admin") && <p>{editing?.platform_role === "secondary_admin" ? "Update the Admin profile email. Platform access is managed by the server." : "Administrator accounts receive all brokers and features automatically."}</p>}
            {(editing || (role !== "user" && role !== "aiops_user")) && (
<button
				style={button}
				disabled={
					busy ||
					(
					!editing &&
					isPlatformAdmin &&
					role === "user" &&
					Boolean(selectedTenantId) &&
					(accountDefaultsLoading || !accountDefaultsReady)
					)
				}
				type="submit"
			>{busy ? "Saving…" : editing ? "Save Access" : "Create Account"}</button>
)}
             {accountSaveSuccess && <span role="status" style={{ display: "inline-block", margin: "6px 8px", color: "#16a34a", fontWeight: 700 }}>{accountSaveSuccess}</span>}
            {editing && <button style={{ ...button, background: palette.line }} type="button" onClick={resetForm}>Cancel</button>}
          </form>
        </section>
        <section style={{ ...panel, maxWidth: 1500, width: "100%" }}>
		
		 {isPlatformAdmin && (
		 <section style={{ ...panel, maxWidth: 1500, width: "100%" }}>
			 <h2>Tenant Default Permissions</h2>
			 <p style={{ color: muted }}>
			 Select a tenant to view and update its default broker access and page permissions.
			 Saving this policy does not change existing users' individual permissions.
			 </p>
		 
			 <label style={{ display: "block", maxWidth: 500 }}>
			 Select tenant
			 <select
				 style={field}
				 value={policyTenantId}
				 onChange={e => void loadTenantPolicy(e.target.value)}
			 >
				 <option value="">Select tenant</option>
				 {tenants.map(tenant => (
				 <option key={tenant.id} value={tenant.id}>
					 {tenant.name}
				 </option>
				 ))}
			 </select>
			 </label>
		 
			 {policyLoading && <p>Loading tenant permissions…</p>}
		 
			 {policyTenantId && !policyLoading && (
			 <>
				 <div style={{
				 display: "grid",
				 gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
				 gap: 24,
				 marginTop: 18
				 }}>
				 <section>
					 <h3>Default allowed brokers</h3>
					 {brokers.map(broker => (
					 <label style={label} key={broker.id}>
						 <input
						 type="checkbox"
						 checked={policyBrokers.includes(broker.id)}
						 onChange={() => toggle(
							 policyBrokers,
							 broker.id,
							 setPolicyBrokers
						 )}
						 />
						 {broker.label}
					 </label>
					 ))}
				 </section>
		 
				 <section>
					 <h3>Default allowed pages and features</h3>
					 {features.map(feature => (
					 <label style={label} key={feature.id}>
						 <input
						 type="checkbox"
						 checked={policyFeatures.includes(feature.id)}
						 onChange={() => toggle(
							 policyFeatures,
							 feature.id,
							 setPolicyFeatures
						 )}
						 />
						 {feature.label}
					 </label>
					 ))}
				 </section>
				 </div>
		 
				 <button
				 style={button}
				 type="button"
				 disabled={policySaving || policyLoading}
				 onClick={() => void saveTenantPolicy()}
				 >
				 {policySaving ? "Saving…" : "Save Tenant Permissions"}
				 </button>
                            {policySaveSuccess && <span role="status" style={{ display: "inline-block", margin: "6px 8px", color: "#16a34a", fontWeight: 700 }}>{policySaveSuccess}</span>}
			 </>
			 )}
		 </section>
		 )}

          <h2>Manage Users</h2>
          <p style={{ color: palette.muted }}>Platform accounts are listed first. Expand a tenant to view its Tenant Admin and Tenant Users. Use Edit to update access; the server remains responsible for authorization.</p>
          <div style={{ display: "grid", gap: 12 }}>
            <section style={{ border: `1px solid ${palette.line}`, borderRadius: 10, overflow: "hidden" }}>
              <h3 style={{ margin: 0, padding: "12px 14px", background: palette.panel }}>Platform accounts</h3>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", minWidth: 0, tableLayout: "fixed", borderCollapse: "collapse" }}>
                  <colgroup>
                    <col style={{ width: "16%" }} />
                    <col style={{ width: "13%" }} />
                    <col style={{ width: "10%" }} />
                    <col style={{ width: "12%" }} />
                    <col style={{ width: "16%" }} />
                    <col style={{ width: "7%" }} />
                    <col style={{ width: "26%" }} />
                  </colgroup>
                  <thead><tr>{["Email", "Role", "Tenant", "Brokers", "Features", "Status", "Actions"].map(x => <th key={x} style={{ textAlign: "left", padding: "6px 4px", borderBottom: `1px solid ${palette.line}`, whiteSpace: "normal", overflowWrap: "anywhere" }}>{x}</th>)}</tr></thead>
                  <tbody>{users.filter(u => !!u.platform_role).map(u => <tr key={u.id}>
                    <td style={{ padding: "6px 4px", whiteSpace: "normal", overflowWrap: "anywhere", wordBreak: "normal" }}>
                      <span>{u.email.split("@")[0]}</span><br />
                      <span style={{ color: palette.muted }}>@{u.email.split("@")[1] || ""}</span>
                    </td>
                    <td style={{ padding: "6px 4px", verticalAlign: "middle", fontWeight: 700, color: light ? "#b91c1c" : "#f87171", overflowWrap: "anywhere" }}>{u.platform_role === "primary_admin" ? "SuperAdmin" : u.platform_role === "secondary_admin" ? "Admin" : "AIOpsUser"}</td>
                    <td style={{ padding: "6px 4px", overflowWrap: "anywhere" }}>{u.tenant_name || "—"}</td><td style={{ padding: "6px 4px", verticalAlign: "middle", whiteSpace: "normal", overflowWrap: "anywhere" }}>
                      {u.platform_role === "aiops_user" ? (
                        <div style={{ display: "grid", gap: 4 }}>
                          {(u.access?.brokers || []).length ? (u.access?.brokers || []).map(broker => <div key={broker}>• {broker}</div>) : <span>—</span>}
                        </div>
                      ) : "All brokers"}
                    </td><td style={{ padding: "6px 4px", verticalAlign: "middle", whiteSpace: "normal", overflowWrap: "anywhere" }}>
                      {u.platform_role === "aiops_user" ? (
                        <div style={{ display: "grid", gap: 4 }}>
                          {(u.access?.features || []).length
                            ? (u.access?.features || []).map(feature => <div key={feature}>• {featureLabel(feature)}</div>)
                            : <span>—</span>}
                        </div>
                      ) : "All features"}
                    </td><td style={{ padding: "6px 4px", whiteSpace: "normal" }}>{u.disabled ? "Disabled" : "Active"}</td>
                    <td style={{ padding: "6px 4px", verticalAlign: "middle", whiteSpace: "normal", overflowWrap: "anywhere" }}>
                      {(u.platform_role === "primary_admin" && isPrimaryAdmin || u.platform_role === "secondary_admin" && isPrimaryAdmin || u.platform_role === "aiops_user" && isPlatformAdmin) && <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", whiteSpace: "normal" }}>
                        <button style={{ ...button, padding: "7px 9px", margin: "3px 0", fontSize: 11, lineHeight: 1.2, flexShrink: 0 }} type="button" onClick={() => edit(u)}>Edit Profile</button>
                        {u.platform_role !== "primary_admin" && <>
                          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer", fontSize: 11, lineHeight: 1.2, flexShrink: 0 }}><input type="checkbox" checked={!!u.disabled} onChange={() => { if (window.confirm(u.disabled ? `Enable access for ${u.email}?` : `Disable access for ${u.email}?`)) void disable(u); }} />{u.disabled ? "Enable" : "Disable"}</label>
                          <button style={{ ...button, padding: "7px 9px", margin: "3px 0", fontSize: 12, background: "#991b1b", flexShrink: 0 }} disabled={busy} type="button" onClick={async () => { if (!window.confirm(`Permanently delete ${u.platform_role === "aiops_user" ? "AIOpsUser" : "Admin"} ${u.email}? This cannot be undone.`)) return; setBusy(true); try { await api(`/api/auth/admin-access/users/${encodeURIComponent(u.id)}`, { method: "DELETE" }); setMessage(`${u.platform_role === "aiops_user" ? "AIOpsUser" : "Admin"} deleted.`); await load(); } catch (e) { setMessage(e instanceof Error ? e.message : "Delete failed."); } finally { setBusy(false); } }}>Delete</button>
                        </>}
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
            }, new Map<string, { key: string; name: string; users: Account[]; }>()).values()).sort((a, b) => a.name.localeCompare(b.name)).map(group => {
              const expanded = expandedTenants[group.key] ?? false;
              return <section key={group.key} style={{ border: `1px solid ${palette.line}`, borderRadius: 10, overflow: "hidden" }}>
                <button type="button" aria-expanded={expanded} onClick={() => setExpandedTenants(prev => ({ ...prev, [group.key]: !expanded }))} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, textAlign: "left", padding: "13px 14px", background: palette.panel, color: palette.text, border: 0, cursor: "pointer", fontWeight: 700 }}>
                  <span aria-hidden="true" style={{ width: 20, fontSize: 20 }}>{expanded ? "−" : "+"}</span><span>{group.name}</span><span style={{ marginLeft: "auto", color: palette.muted, fontWeight: 400 }}>{group.users.length} account{group.users.length === 1 ? "" : "s"}</span>
                </button>
                {expanded && <div style={{ overflowX: "auto" }}><table style={{ width: "100%", minWidth: 0, tableLayout: "fixed", borderCollapse: "collapse" }}>
                  <colgroup>
                    <col style={{ width: "16%" }} />
                    <col style={{ width: "13%" }} />
                    <col style={{ width: "10%" }} />
                    <col style={{ width: "12%" }} />
                    <col style={{ width: "16%" }} />
                    <col style={{ width: "7%" }} />
                    <col style={{ width: "26%" }} />
                  </colgroup>
                  <thead><tr>{["Email", "Role", "Tenant", "Brokers", "Features", "Status", "Actions"].map(x => <th key={x} style={{ textAlign: "left", padding: "6px 4px", borderBottom: `1px solid ${palette.line}`, background: palette.panel2, whiteSpace: "normal", overflowWrap: "anywhere" }}>{x}</th>)}</tr></thead>
                  <tbody>{group.users.slice().sort((a, b) => (a.membership_role === "tenant_admin" ? 0 : 1) - (b.membership_role === "tenant_admin" ? 0 : 1) || a.email.localeCompare(b.email)).map(u => <tr key={u.id}>
                    <td style={{ padding: "6px 4px", whiteSpace: "normal", overflowWrap: "anywhere", wordBreak: "normal" }}>
                      <span>{u.email.split("@")[0]}</span><br />
                      <span style={{ color: palette.muted }}>@{u.email.split("@")[1] || ""}</span>
                    </td><td style={{ padding: "6px 4px", verticalAlign: "middle", fontWeight: 600 }}>{u.membership_role === "tenant_admin" ? "Tenant Admin" : "Tenant User"}</td><td style={{ padding: "6px 4px", overflowWrap: "anywhere" }}>{u.tenant_name || "—"}</td><td style={{ padding: "6px 4px", verticalAlign: "middle", whiteSpace: "normal", overflowWrap: "anywhere" }}>
                      {(u.access?.brokers || []).length ? <div style={{ display: "grid", gap: 4 }}>{(u.access?.brokers || []).map(broker => <div key={broker}>• {broker}</div>)}</div> : "—"}
                    </td><td style={{ padding: "6px 4px", verticalAlign: "middle", whiteSpace: "normal", overflowWrap: "anywhere" }}>
                      {(u.access?.features || []).length
                        ? <div style={{ display: "grid", gap: 3 }}>{(u.access?.features || []).map(feature => <div key={feature}>• {featureLabel(feature)}</div>)}</div>
                        : "—"}
                    </td><td style={{ padding: "6px 4px", whiteSpace: "normal" }}>{u.disabled ? "Disabled" : "Active"}</td>
                    <td style={{ padding: "6px 4px", verticalAlign: "middle", whiteSpace: "normal", overflowWrap: "anywhere" }}><div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", whiteSpace: "normal" }}>
                      {(!isAIOpsUser || u.membership_role === "tenant_user") && <button style={{ ...button, padding: "7px 9px", margin: "3px 0", fontSize: 11, lineHeight: 1.2, flexShrink: 0 }} type="button" onClick={() => edit(u)}>Edit</button>}
                      {(!isAIOpsUser || u.membership_role === "tenant_user") && (isPlatformAdmin || isAIOpsUser || u.membership_role === "tenant_user") && <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer", fontSize: 11, lineHeight: 1.2, flexShrink: 0 }}><input type="checkbox" checked={!!u.disabled} onChange={() => { if (window.confirm(u.disabled ? `Enable access for ${u.email}?` : `Disable access for ${u.email}?`)) void disable(u); }} />{u.disabled ? "Enable" : "Disable"}</label>}
                      {(!isAIOpsUser || u.membership_role === "tenant_user") && (isPlatformAdmin || isAIOpsUser || u.membership_role === "tenant_user") && <button style={{ ...button, padding: "7px 9px", margin: "3px 0", fontSize: 12, background: "#991b1b", flexShrink: 0 }} disabled={busy} type="button" onClick={async () => { if (!window.confirm(`Permanently delete account ${u.email}? This cannot be undone.`)) return; setBusy(true); try { await api(`/api/auth/admin-access/users/${encodeURIComponent(u.id)}`, { method: "DELETE" }); setMessage("Account deleted."); await load(); } catch (e) { setMessage(e instanceof Error ? e.message : "Delete failed."); } finally { setBusy(false); } }}>Delete</button>}
                    </div></td>
                  </tr>)}</tbody>
                </table></div>}
              </section>;
            })}
          </div>

        </section>
      </main>
    </div>
  );
}
