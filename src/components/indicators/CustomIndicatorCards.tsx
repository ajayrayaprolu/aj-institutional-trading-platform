import { useEffect, useState, type CSSProperties } from "react";
import { api } from "./aiProviderLatency";
import CustomIndicatorPopup from "./CustomIndicatorPopup";

interface Mine { id: string; name: string; description: string; category: string }
interface Props { light: boolean; search: string; card: CSSProperties; border: string; muted: string }

/** The "Bring your indicator" card followed by the signed-in user's indicators. */
export default function CustomIndicatorCards({ light, search, card, border, muted }: Props) {
  const [mine, setMine] = useState<Mine[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");

  const refresh = () => {
    api<{ custom: Mine[] }>("/api/custom-indicators")
      .then(data => { setMine(data.custom ?? []); setError(""); })
      .catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  };
  useEffect(refresh, []);

  const icon: CSSProperties = { width: 42, height: 42, display: "grid", placeItems: "center", borderRadius: 11, background: light ? "#dbeafe" : "rgba(37,99,235,.18)", color: light ? "#1d4ed8" : "#bfdbfe", fontSize: 17 };
  const badge: CSSProperties = { border: `1px solid ${border}`, borderRadius: 99, padding: "5px 8px", color: muted, fontSize: 10 };
  const text: CSSProperties = { color: muted, margin: "0 0 12px", fontSize: 13, lineHeight: 1.65 };
  const foot: CSSProperties = { borderTop: `1px solid ${border}`, paddingTop: 10, fontSize: 11, color: muted };
  const button: CSSProperties = { border: `1px solid ${border}`, borderRadius: 7, padding: "5px 10px", background: "transparent", color: "inherit", cursor: "pointer", fontSize: 12, marginRight: 8 };

  const remove = async (id: string, name: string) => {
    if (!window.confirm(`Delete ${name}?`)) return;
    try {
      await api(`/api/custom-indicators/${encodeURIComponent(id)}`, { method: "DELETE" });
      refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const query = search.trim().toLowerCase();
  const shown = mine.filter(item => `${item.name} ${item.category} ${item.description} custom`.toLowerCase().includes(query));

  return (
    <>
      <article style={{ ...card, padding: 16, borderStyle: "dashed", borderColor: "#3b82f6" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div style={icon}>+</div>
          <span style={badge}>Custom</span>
        </div>
        <h3 style={{ margin: "14px 0 7px", fontSize: 16 }}>Bring your indicator (custom)</h3>
        <p style={text}>Add your own .ts indicator, check it and fix it with AI.</p>
        <div style={foot}>
          <button type="button" style={button} onClick={() => setOpen("")}>Add indicator</button>
          {error && <span role="status">{error}</span>}
        </div>
      </article>

      {shown.map(item => (
        <article key={item.id} style={{ ...card, padding: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
            <div style={icon}>⌁</div>
            <span style={badge}>My indicator</span>
          </div>
          <h3 style={{ margin: "14px 0 7px", fontSize: 16 }}>{item.name}</h3>
          <p style={text}>{item.description}</p>
          <div style={foot}>
            <button type="button" style={button} onClick={() => setOpen(item.id)}>Edit</button>
            <button type="button" style={button} onClick={() => void remove(item.id, item.name)}>Delete</button>
          </div>
        </article>
      ))}

      {open !== null && <CustomIndicatorPopup indicatorId={open} onClose={() => setOpen(null)} onSaved={refresh} />}
    </>
  );
}
