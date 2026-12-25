//======================================================
// server/oiProfile/__id__Oi.js   (OI-PROFILE-PROVIDER-__UPPER__-V1)
// AJ_BROKER_ORCHESTRATOR:__id__  (generated from scripts/broker-orchestrator/templates/oiProfile/Oi.js)
//
// Dhan has a native option-chain API that already carries open interest per strike:
//   POST https://api.dhan.co/v2/optionchain/expirylist  { UnderlyingScrip, UnderlyingSeg }
//   POST https://api.dhan.co/v2/optionchain             { UnderlyingScrip, UnderlyingSeg, Expiry }
//   headers: access-token, client-id.  Limit: 1 request / 3 seconds per underlying, so results are cached.
// Response: data.oc["<strike>"].ce|pe = { oi, previous_oi, last_price, ... }.
//======================================================
import axios from "axios";
import { getAccessToken, getClientId, refreshToken } from "../__id__/token.js";
import { get__Pascal__ContractBySymbol } from "../__id__/symbolMaster.js";
import { reasonError, canonicalIndexUnderlying, istDateKey, toNumber, clampStrikes, windowAroundSpot } from "./common.js";

const BASE = process.env.__UPPER___API_BASE_URL || "https://api.dhan.co/v2";
const TIMEOUT_MS = 15000;
const CACHE_TTL_MS = 15000;
const EXPIRY_TTL_MS = 10 * 60 * 1000;
const SUPPORTED_UNDERLYINGS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"];
const defaultDeps = { http: axios, getAccessToken, getClientId, refreshToken, now: () => Date.now(), today: () => istDateKey() };

function mapError(error) {
  const status = error?.response?.status, data = error?.response?.data;
  const code = String(data?.errorCode ?? "");
  const text = [data?.errorMessage, data?.message, error?.message].filter((v) => typeof v === "string").join(" ");
  if (status === 401 || ["DH-901", "DH-906"].includes(code)) return reasonError("Dhan rejected the access token. Reconnect Dhan, then retry.", "SESSION_EXPIRED", 401);
  if (status === 429 || code === "DH-904") return reasonError("Dhan option-chain rate limit (1 request / 3s) reached; it retries on the next refresh.", "RATE_LIMITED", 429);
  if (code === "DH-902" || status === 403) return reasonError("Dhan Data API is not enabled for this account.", "DATA_API_NOT_SUBSCRIBED", 403);
  if (status === 400) return reasonError(`Dhan rejected the option-chain request: ${text || "invalid request"}`, "REQUEST_REJECTED", 422);
  return reasonError(`Dhan option-chain request failed: ${text || "unknown error"}`, "REQUEST_FAILED", 502);
}

async function post(deps, scope, path, body) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await deps.getAccessToken(scope);
    try {
      const response = await deps.http.post(`${BASE}${path}`, body, {
        headers: { "access-token": token, "client-id": deps.getClientId(scope), "Content-Type": "application/json", Accept: "application/json" }, timeout: TIMEOUT_MS,
      });
      return response?.data;
    } catch (error) {
      const mapped = mapError(error);
      if (mapped.oiReason === "SESSION_EXPIRED" && attempt === 0) { try { await deps.refreshToken(scope); } catch { throw mapped; } continue; }
      throw mapped;
    }
  }
  throw reasonError("Dhan option-chain request failed.", "REQUEST_FAILED", 502);
}

const cache = new Map(), expiryCache = new Map();

export async function get__Pascal__OiProfile({ underlying, strikeCount, spot }, scope, deps = defaultDeps) {
  const root = canonicalIndexUnderlying(underlying);
  if (!SUPPORTED_UNDERLYINGS.includes(root)) {
    throw reasonError(`Dhan OI is available for ${SUPPORTED_UNDERLYINGS.join(", ")} only. Got "${underlying}".`, "UNSUPPORTED_UNDERLYING", 400);
  }
  if (!scope?.tenantId || !scope?.userId || !scope?.accountKey) throw reasonError("Authenticated Dhan tenant/user/account scope is required.", "SCOPE_REQUIRED", 401);
  const spotValue = Number(spot);
  if (!(spotValue > 0)) throw reasonError("Dhan OI needs the chart's index price (spot), but none was sent.", "SPOT_REQUIRED", 400);

  const strikes = clampStrikes(strikeCount);
  const cacheKey = `${scope.tenantId}:${scope.userId}:${scope.accountKey}:${root}:${strikes}`;
  const hit = cache.get(cacheKey);
  if (hit && deps.now() - hit.at < CACHE_TTL_MS) return hit.value;

  const index = get__Pascal__ContractBySymbol(root, root === "SENSEX" ? "BSEIDX" : "NSEIDX");
  if (!index?.securityId) throw reasonError(`Dhan instrument master has no ${root} index. Refresh the Dhan symbol master.`, "NO_CONTRACTS", 503);
  const base = { UnderlyingScrip: Number(index.securityId), UnderlyingSeg: "IDX_I" };

  const expKey = `${scope.tenantId}:${scope.userId}:${root}`;
  let expiries = expiryCache.get(expKey);
  if (!expiries || deps.now() - expiries.at > EXPIRY_TTL_MS) {
    const list = await post(deps, scope, "/optionchain/expirylist", base);
    expiries = { at: deps.now(), list: (Array.isArray(list?.data) ? list.data : []).map(String).sort() };
    expiryCache.set(expKey, expiries);
  }
  const today = deps.today();
  const expiry = expiries.list.find((e) => e >= today);
  if (!expiry) throw reasonError(`Dhan returned no upcoming ${root} expiry.`, "NO_CONTRACTS", 503);

  const body = await post(deps, scope, "/optionchain", { ...base, Expiry: expiry });
  const oc = body?.data?.oc;
  if (!oc || typeof oc !== "object") throw reasonError(`Dhan option chain came back empty (${String(body?.status ?? "unknown").slice(0, 60)}).`, "NO_OI_FIELD", 502);

  const allStrikes = Object.keys(oc).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const window = windowAroundSpot(allStrikes, spotValue, strikes);
  const rows = window.map((strike) => {
    const entry = oc[Object.keys(oc).find((k) => Number(k) === strike)] ?? {};
    const ce = entry.ce ?? {}, pe = entry.pe ?? {};
    const ceOi = toNumber(ce.oi), peOi = toNumber(pe.oi);
    return { strike, ceOi, ceOiChg: ceOi - toNumber(ce.previous_oi), peOi, peOiChg: peOi - toNumber(pe.previous_oi) };
  });
  const value = { underlying: root, expiry, spot: spotValue, strikeCount: strikes, rows };
  cache.set(cacheKey, { at: deps.now(), value });
  return value;
}
