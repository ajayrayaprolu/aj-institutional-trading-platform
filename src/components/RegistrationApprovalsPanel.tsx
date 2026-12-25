import { useCallback, useEffect, useState } from "react";

type RegistrationRequest = {
  id: string;
  fullName: string;
  email: string;
  companyName: string | null;
  requestedBrokers: string[];
  createdAt: number;
};
type Tenant = { id: string; name: string; };
type ApiResult = {
  success?: boolean;
  message?: string;
  requests?: RegistrationRequest[];
  tenants?: Tenant[];
  platformAdmin?: boolean;
};
const BROKERS = ["fyers", "indstocks", "aliceblue", "zerodha", "dhan"];
const FEATURES = ["algohome", "terminal", "strategies", "positions", "monitor", "broker-config", "messaging-config"];

const BROKER_LABELS: Record<string, string> = {
  fyers: "FYERS",
  indstocks: "INDSTOCKS",
  aliceblue: "AliceBlue",
  zerodha: "Zerodha",
  dhan: "Dhan"
};

const FEATURE_LABELS: Record<string, string> = {
  algohome: "AlgoHome",
  terminal: "Live Charts & Signals",
  strategies: "Strategies & Builder",
  positions: "Positions & Orders",
  monitor: "Algo Monitor",
  "broker-config": "Integrations & Settings",
  "messaging-config": "Messaging & Notifications"
};

export default function RegistrationApprovalsPanel() {
  const [requests, setRequests] = useState<RegistrationRequest[]>([]);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [platformAdmin, setPlatformAdmin] = useState(false);
  const [tenantIds, setTenantIds] = useState<Record<string, string>>({});
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [brokers, setBrokers] = useState<Record<string, string[]>>({});
  const [features, setFeatures] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/registration-requests", {
        credentials: "include", cache: "no-store", headers: { Accept: "application/json" }
      });
      const data = await response.json() as ApiResult;
      if (!response.ok || !data.success) throw new Error(data.message || `Unable to load requests (HTTP ${response.status}).`);
      const list = data.requests || [];
      setRequests(list);
      setTenants(data.tenants || []);
      setPlatformAdmin(Boolean(data.platformAdmin));

      // Try to match company_name to tenant name for better default selection
      // Match exact, case-insensitive, or fuzzy (domain/company name parts)
      const tenantsList = data.tenants || [];
      const tenantMapExact = new Map(tenantsList.map(t => [t.name.toLowerCase(), t.id]));
      const tenantMapPartial = new Map(tenantsList.map(t => [t.name.toLowerCase().replace(/[^a-z0-9]/g, ''), t.id]));

      setTenantIds(old => {
        const next = { ...old };
        for (const request of list) {
          if (!next[request.id] && request.companyName) {
            const companyLower = request.companyName.toLowerCase();
            const companyClean = companyLower.replace(/[^a-z0-9]/g, '');

            // Try exact match first
            if (tenantMapExact.has(companyLower)) {
              next[request.id] = tenantMapExact.get(companyLower)!;
            }
            // Try partial match (e.g., "nvidia.in" matches "NVIDIA-Inc" -> "nvidiainc")
            else if (tenantMapPartial.has(companyClean)) {
              next[request.id] = tenantMapPartial.get(companyClean)!;
            }
            // Try fuzzy: check if company name is contained in tenant name or vice versa
            else {
              for (const tenant of tenantsList) {
                const tenantLower = tenant.name.toLowerCase();
                const tenantClean = tenantLower.replace(/[^a-z0-9]/g, '');
                if (tenantClean.includes(companyClean) || companyClean.includes(tenantClean)) {
                  next[request.id] = tenant.id;
                  break;
                }
              }
            }
          }
        }
        return next;
      });
      setBrokers(old => {
        const next = { ...old };
        for (const request of list) if (!next[request.id]) next[request.id] = request.requestedBrokers.filter(value => BROKERS.includes(value));
        return next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load registration requests.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  // Auto-refresh every 30 seconds so all admins see updates when any admin approves/rejects
  useEffect(() => {
    const timer = window.setInterval(() => void load(), 30000);
    window.addEventListener("focus", () => void load());
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", () => void load());
    };
  }, [load]);

  const toggle = (map: Record<string, string[]>, setter: (v: Record<string, string[]>) => void, id: string, value: string) => {
    setter({ ...map, [id]: (map[id] || []).includes(value) ? (map[id] || []).filter(v => v !== value) : [...(map[id] || []), value] });
  };

  async function review(request: RegistrationRequest, action: "approve" | "reject") {
    if (action === "approve" && (!tenantIds[request.id] || !(brokers[request.id] || []).length || !(features[request.id] || []).length)) {
      setError("Approval requires a tenant, at least one broker, and at least one feature.");
      return;
    }
    const verb = action === "approve" ? "approve this registration and activate its account" : "reject this registration";
    if (!window.confirm(`Are you sure you want to ${verb}?`)) return;
    setBusyId(request.id); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/auth/registration-requests/${encodeURIComponent(request.id)}/${action}`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(action === "approve" ? {
          tenantId: tenantIds[request.id],
          membershipRole: roles[request.id] || "tenant_user",
          brokers: brokers[request.id] || [],
          features: features[request.id] || []
        } : {})
      });
      const data = await response.json() as ApiResult;
      if (!response.ok || !data.success) throw new Error(data.message || `Unable to ${action} request.`);
      setNotice(action === "approve" ? `Approved ${request.email}. The account is active.` : `Rejected ${request.email}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : `Unable to ${action} request.`);
    } finally {
      setBusyId("");
    }
  }

  const labelStyle: React.CSSProperties = { display: "flex", alignItems: "center", gap: 7, fontSize: 12, color: "inherit" };
  const inputStyle: React.CSSProperties = { accentColor: "#3b82f6" };
  return <section style={{ border: "1px solid rgba(123,151,190,.22)", borderRadius: 16, padding: 18, background: "rgba(12,22,40,.72)", color: "inherit" }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <div><h2 style={{ margin: 0, fontSize: 19 }}>Registration approvals</h2><p style={{ margin: "6px 0 0", opacity: .72, fontSize: 12 }}>Review pending account requests. Broker and feature access becomes active only after approval.</p></div>
      <button type="button" onClick={() => void load()} disabled={loading || Boolean(busyId)} style={{ padding: "8px 12px", borderRadius: 9, cursor: "pointer" }}>↻ Refresh</button>
    </div>
    {error && <p role="alert" style={{ color: "#f87171", fontSize: 12 }}>{error}</p>}
    {notice && <p role="status" style={{ color: "#34d399", fontSize: 12 }}>{notice}</p>}
    {loading ? <p style={{ opacity: .7, fontSize: 13 }}>Loading pending requests…</p> :
      requests.length === 0 ? <p style={{ opacity: .7, fontSize: 13 }}>There are no pending registration requests in your approval scope.</p> :
        <div style={{ display: "grid", gap: 14, marginTop: 16 }}>
          {requests.map(request => <article key={request.id} style={{ border: "1px solid rgba(123,151,190,.2)", borderRadius: 12, padding: 14, display: "grid", gap: 12 }}>
            <div><strong>{request.fullName}</strong><div style={{ fontSize: 12, opacity: .8 }}>{request.email} · {request.companyName || "No company supplied"}</div><div style={{ fontSize: 11, opacity: .65 }}>Requested brokers: {request.requestedBrokers.join(", ") || "None"}</div></div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10 }}>
              <label style={{ display: "grid", gap: 5, fontSize: 11 }}>Assign tenant
                <select value={tenantIds[request.id] || ""} disabled={!platformAdmin || busyId === request.id} onChange={e => setTenantIds(old => ({ ...old, [request.id]: e.target.value }))} style={{ minHeight: 36, padding: 7, borderRadius: 8 }}>
                  <option value="">Select tenant</option>{tenants.map(tenant => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}
                </select>
              </label>
              <label style={{ display: "grid", gap: 5, fontSize: 11 }}>Tenant role
                <select value={roles[request.id] || "tenant_user"} disabled={busyId === request.id} onChange={e => setRoles(old => ({ ...old, [request.id]: e.target.value }))} style={{ minHeight: 36, padding: 7, borderRadius: 8 }}>
                  <option value="tenant_user">Tenant User</option><option value="tenant_admin">Tenant Admin</option>
                </select>
              </label>
            </div>
            <div><strong style={{ fontSize: 11 }}>Broker permissions</strong><div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 7 }}>{BROKERS.map(value => <label key={value} style={labelStyle}><input style={inputStyle} type="checkbox" checked={(brokers[request.id] || []).includes(value)} onChange={() => toggle(brokers, setBrokers, request.id, value)} disabled={busyId === request.id} />{BROKER_LABELS[value] || value}</label>)}</div></div>
            <div><strong style={{ fontSize: 11 }}>Feature permissions</strong><div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 7 }}>{FEATURES.map(value => <label key={value} style={labelStyle}><input style={inputStyle} type="checkbox" checked={(features[request.id] || []).includes(value)} onChange={() => toggle(features, setFeatures, request.id, value)} disabled={busyId === request.id} />{FEATURE_LABELS[value] || value}</label>)}</div></div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
              <button type="button" disabled={busyId === request.id} onClick={() => void review(request, "reject")} style={{ padding: "9px 13px", borderRadius: 9, cursor: "pointer" }}>Reject</button>
              <button type="button" disabled={busyId === request.id} onClick={() => void review(request, "approve")} style={{ padding: "9px 13px", borderRadius: 9, cursor: "pointer", background: "#166534", color: "white", border: 0 }}>{busyId === request.id ? "Processing…" : "Approve & activate"}</button>
            </div>
          </article>)}
        </div>}
  </section>;
}
