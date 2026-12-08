async function __id__Account(scope) {
  // AJ_BROKER_ORCHESTRATOR:__id__ - read-only account snapshot (GET /v2/fundlimit + /v2/positions) for the current tenant/user scope only.
  let token = "", scopedTokenError = null;
  try { token = await get__Pascal__AccessToken(scope); } catch (error) { scopedTokenError = error; }
  if (!token) {
    throw Object.assign(new Error(scopedTokenError?.message || "__UPPER__ login required for the current account."), { code: "BROKER_NOT_AUTHENTICATED", httpStatus: 401 });
  }
  const { getClientId } = await import("../__id__/token.js");
  const headers = { "access-token": token, "client-id": getClientId(scope), Accept: "application/json" };
  const [fundsPayload, positionsPayload] = await Promise.all([
    getJson("https://api.dhan.co/v2/fundlimit", headers),
    optionalJson("https://api.dhan.co/v2/positions", headers, "__UPPER__"),
  ]);
  if (fundsPayload?.errorCode) throw Object.assign(new Error(`__UPPER__ rejected the funds request (${fundsPayload.errorCode}).`), { code: "BROKER_API_REJECTED", httpStatus: 502 });
  const rows = Array.isArray(positionsPayload) ? positionsPayload : Array.isArray(positionsPayload?.data) ? positionsPayload.data : null;
  const balance = firstFinite(fundsPayload?.availabelBalance, fundsPayload?.availableBalance, fundsPayload?.withdrawableBalance);
  const positionsPnl = sumPositionPnl(rows, ["unrealizedProfit"]);
  return { broker: "__id__", apiVerified: true, account: { availableBalance: balance, unrealizedPnl: positionsPnl, unrealizedPnlSource: positionsPnl !== null ? "BROKER_REPORTED_POSITIONS" : null, positionPnl: positionsPnl, realizedPnl: sumPositionPnl(rows, ["realizedProfit"]), positionCount: rows?.length ?? null }, profile: { userId: fundsPayload?.dhanClientId ?? null }, source: "__UPPER___READ_ONLY_REST", verifiedAt: new Date().toISOString() };
}
