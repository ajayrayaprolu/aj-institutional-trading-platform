//===========================================================
// server/zerodha/ZerodhaFeed.js
// Production, account-scoped Zerodha Kite WebSocket adapter.
//===========================================================
import WebSocket from "ws";
import { parseTicks } from "./kiteBinaryParser.js";
import { getScopedApiKey, getScopedAccessToken, isScopedLoggedIn } from "./token.js";
import { getAllInstruments, getByTradingSymbol, getInstrument } from "./instruments/instruments.js";

const ROOTS = { "NIFTY 50": "NIFTY", NIFTY50: "NIFTY", "NIFTY BANK": "BANKNIFTY", "BANK NIFTY": "BANKNIFTY", NIFTYBANK: "BANKNIFTY", "BSE SENSEX": "SENSEX" };
const canonical = value => { const s=String(value||"").trim().toUpperCase().replace(/^(NSE|BSE|NFO|BFO):/, "").replace(/\s+/g," "); return ROOTS[s] || s; };
const scopeId = scope => `${scope?.tenantId||""}:${scope?.userId||""}:${scope?.accountKey||"primary"}`;

export class ZerodhaFeed {
  constructor() { this.name="zerodha"; this.sessions=new Map(); }
  resolveInstrument(symbol) {
    const raw=String(symbol||"").trim().toUpperCase();
    if (!raw) throw new Error("Zerodha symbol is required.");
    let row=null;
    if (raw.includes(":")) { const [ex,ts]=raw.split(":",2); row=getInstrument(ex,ts); }
    if (!row) row=getByTradingSymbol(raw);
    if (!row) {
      const root=canonical(raw);
      const aliases = root==="NIFTY" ? ["NIFTY 50","NIFTY50"] : root==="BANKNIFTY" ? ["NIFTY BANK","BANK NIFTY"] : root==="SENSEX" ? ["SENSEX","BSE SENSEX"] : [raw];
      row=getAllInstruments().find(x => aliases.includes(String(x.name||"").toUpperCase()) && String(x.instrument_type||"").toUpperCase()==="INDEX" && Number(x.instrument_token)>0)
        || getAllInstruments().find(x => aliases.includes(String(x.tradingsymbol||"").toUpperCase()) && Number(x.instrument_token)>0);
    }
    if (!row || !Number(row.instrument_token)) throw new Error(`Zerodha instrument token not found in instrument master for ${raw}.`);
    return { key: row.tradingsymbol, symbol: row.tradingsymbol, tradingsymbol: row.tradingsymbol, exchange: row.exchange, token: Number(row.instrument_token), instrumentToken: Number(row.instrument_token), instrument_type: row.instrument_type, strike: Number(row.strike)||undefined, expiry: row.expiry||undefined, option_type: row.option_type||undefined };
  }
  async start(onTick, context={}) {
    const scope=context.scope; const id=scopeId(scope);
    if (!scope?.tenantId || !scope?.userId) throw new Error("Authenticated Zerodha account scope missing.");
    const apiKey=getScopedApiKey(scope), accessToken=getScopedAccessToken(scope);
    if (!isScopedLoggedIn(scope) || !apiKey || !accessToken) throw new Error("Zerodha is not logged in for this account. Please reconnect Zerodha.");
    let state=this.sessions.get(id);
    if (state) { state.onTick=onTick; return; }
    state={id,scope,apiKey,accessToken,onTick,ws:null,tokens:new Map(),closed:false,retry:0,reconnectTimer:null};
    this.sessions.set(id,state); this.connect(state);
  }
  connect(state) {
    if (state.closed) return;
    const ws=new WebSocket(`wss://ws.kite.trade?api_key=${encodeURIComponent(state.apiKey)}&access_token=${encodeURIComponent(state.accessToken)}`);
    state.ws=ws;
    ws.on("open",()=>{ state.retry=0; if(state.tokens.size) ws.send(JSON.stringify({a:"subscribe",v:[...state.tokens.keys()]})); if(state.tokens.size) ws.send(JSON.stringify({a:"mode",v:["full",[...state.tokens.keys()]]})); });
    ws.on("message",data=>{ if(!Buffer.isBuffer(data)) { const msg=String(data); if(/error|unauthorized|invalid/i.test(msg)) console.warn("[ZERODHA FEED] Kite message rejected for scoped session."); return; }
      let ticks=[]; try { ticks=parseTicks(data); } catch(e) { console.warn("[ZERODHA FEED] Binary tick parse failed:",e?.message); return; }
      for(const tick of ticks){ const row=state.tokens.get(Number(tick.instrument_token)); if(!row) continue; const ltp=Number(tick.last_price); if(!Number.isFinite(ltp)||ltp<=0) continue;
        state.onTick?.({provider:"zerodha",feedSource:"zerodha",symbol:row.tradingsymbol,providerSymbol:row.tradingsymbol,tradingSymbol:row.tradingsymbol,exchange:row.exchange,token:Number(row.instrument_token),instrumentToken:Number(row.instrument_token),instrumentKey:`${row.exchange}:${row.tradingsymbol}`,ltp,lastPrice:ltp,price:ltp,timestamp:tick.exchange_timestamp?new Date(tick.exchange_timestamp).getTime():Date.now(),ohlc:tick.ohlc,change:tick.change,volume:tick.volume_traded,raw:undefined}); }
    });
    ws.on("close",()=>{ if(state.closed)return; state.ws=null; const delay=Math.min(30000,1000*Math.pow(2,state.retry++)); state.reconnectTimer=setTimeout(()=>this.connect(state),delay); });
    ws.on("error",err=>console.warn("[ZERODHA FEED] WebSocket error:",err?.message||err));
  }
  async subscribe(symbol,context={}) {
    const id=context.scopeKey||scopeId(context.scope); const state=this.sessions.get(id);
    if(!state) throw new Error("Zerodha scoped feed is not started.");
    const row=context.instrument || this.resolveInstrument(symbol); const token=Number(row.token||row.instrumentToken);
    if(!Number.isSafeInteger(token)||token<=0) throw new Error(`Invalid Zerodha instrument token for ${symbol}.`);
    state.tokens.set(token,{...row,instrument_token:token});
    if(state.ws?.readyState===WebSocket.OPEN){state.ws.send(JSON.stringify({a:"subscribe",v:[token]}));state.ws.send(JSON.stringify({a:"mode",v:["full",[token]]}));}
    return {...row,token,instrumentToken:token};
  }
  async unsubscribe(symbol,context={}) {
    const id=context.scopeKey||scopeId(context.scope); const state=this.sessions.get(id); if(!state)return false;
    const row=context.instrument || this.resolveInstrument(symbol); const token=Number(row.token||row.instrumentToken||row.instrument_token);
    if(token) state.tokens.delete(token);
    if(token&&state.ws?.readyState===WebSocket.OPEN) state.ws.send(JSON.stringify({a:"unsubscribe",v:[token]}));
    // Keep the account-scoped session alive when its last symbol is removed.
    // FeedManager retains this provider scope as running; stop(context) closes it on logout.
    return true;
  }
  async stop(context={}) { const id=context.scopeKey||scopeId(context.scope); const state=this.sessions.get(id); if(!state)return; state.closed=true;clearTimeout(state.reconnectTimer);try{state.ws?.close();}catch{}this.sessions.delete(id); }
}
export function createZerodhaFeed(){ return new ZerodhaFeed(); }
