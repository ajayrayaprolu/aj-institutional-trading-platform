// AJ_CALLBACK_RELAY_V1
// Origin of the page that opened a broker login popup. Used as the postMessage target
// on broker callback pages, so it follows whatever domain the app is served from.
export function resolveOpenerOrigin(req) {
  const first = (v) => String(v || "").split(",")[0].trim();
  const valid = (v) => { try { const u = new URL(v); return ["http:", "https:"].includes(u.protocol) ? u.origin : ""; } catch { return ""; } };
  const fromHeader = valid(first(req?.headers?.origin));
  if (fromHeader) return fromHeader;
  const configured = valid(String(process.env.AJ_PUBLIC_ORIGIN || "").trim());
  if (configured) return configured;
  const host = first(req?.headers?.["x-forwarded-host"]) || first(req?.headers?.host);
  const proto = first(req?.headers?.["x-forwarded-proto"]) || (req?.socket?.encrypted ? "https" : "http");
  return (host && valid(proto + "://" + host)) || "/";
}
