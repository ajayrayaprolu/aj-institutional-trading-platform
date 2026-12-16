//=====================================================================
// telegramRoute.js   (BACKEND)   v2
//
// Copy to:  C:\AI-Institutional\server\telegram\telegramRoute.js
// (Fix-MountTelegram.ps1 does the copy AND mounts it in server\index.js)
//
// Holds the Telegram bot token on the SERVER so it never ships in the
// browser bundle, and builds the message text itself.
//
// v2 adds:
//   - server-side de-duplication, so several browsers / tabs watching the
//     same option can never produce the same Telegram message twice
//     (ENTRY: once per contract per 15 min, TARGET n: once per 6 h)
//   - express.json() inside the router (no dependency on global middleware)
//   - optional `expiry` in the payload, `buildMessage` exported for tests
//
// Settings are PER USER and live in the encrypted SQLite settings store
// (group "telegram", scope = the logged-in user). Each user saves their own
// bot token + chat id from Integrations & Settings. No .env / JSON fallback.
//     TELEGRAM_BOT_TOKEN=123456:ABC...
//     TELEGRAM_CHAT_ID=-1001234567890      (or @channelname)
//
// Needs Node 18+ (global fetch). ESM (import/export).
//=====================================================================

import express, { Router } from "express";
import { getMarketState } from "../../src/core/MarketCalendar.ts";
import { getSettings } from "../uiauth/sqliteUserSettings.js";

const router = Router();

router.use(express.json({ limit: "10kb" }));

//---------------------------------------------------------------------
// Abuse cap: max 30 messages per minute per user.
//---------------------------------------------------------------------

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 30;
const sentByUser = new Map(); // userId -> send timestamps

function rateLimited(userId) {
    const now = Date.now();
    const times = (sentByUser.get(userId) || []).filter((t) => now - t < WINDOW_MS);
    if (times.length >= MAX_PER_WINDOW) { sentByUser.set(userId, times); return true; }
    times.push(now);
    sentByUser.set(userId, times);
    return false;
}

//---------------------------------------------------------------------
// De-duplication (in memory; resets when the server restarts)
//---------------------------------------------------------------------

const ENTRY_TTL_MS = 15 * 60_000;
const TARGET_TTL_MS = 6 * 60 * 60_000;
const recent = new Map(); // key -> { at, ttl }

function dedupeKey(p, userId) {
    if (p.type === "TEST") return null;
    // The source is part of the key: two indicators announcing the same
    // contract must not swallow each other's message.
    const contract = [p.underlying, p.expiry || "", p.strike, p.optionType].join("|");
    const who = (userId || "anon") + "|" + (p.source || "unknown");
    return p.type === "ENTRY"
        ? `ENTRY|${who}|${contract}`
        : `TARGET${p.targetIndex}|${who}|${contract}`;
}

function isDuplicate(key) {
    const now = Date.now();
    for (const [k, v] of recent) {
        if (now - v.at > v.ttl) recent.delete(k);
    }
    if (recent.has(key)) return true;
    recent.set(key, { at: now, ttl: key.startsWith("ENTRY") ? ENTRY_TTL_MS : TARGET_TTL_MS });
    return false;
}

//---------------------------------------------------------------------
// Payload validation (the endpoint can't push arbitrary text)
//---------------------------------------------------------------------

function positive(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
}

// Which indicator produced the alert. Unknown/absent values fall back to ""
// so older clients keep working and untagged messages look exactly as before.
function parseSource(v) {
    const s = String(v ?? "").trim().toLowerCase();
    return s === "ajindicator" || s === "ajspotsniper" ? s : "";
}

function parsePayload(body) {
    if (!body || typeof body !== "object") return null;

    const type = String(body.type ?? "");
    const source = parseSource(body.source);

    if (type === "TEST") return { type, source };
    if (type !== "ENTRY" && type !== "TARGET") return null;

    const underlying = String(body.underlying ?? "").toUpperCase();
    const optionType = String(body.optionType ?? "").toUpperCase();
    const expiryRaw = String(body.expiry ?? "").toUpperCase();
    const expiry = /^\d{1,2}[A-Z]{3}$/.test(expiryRaw) ? expiryRaw : "";
    const strike = positive(body.strike);
    const target = positive(body.target);

    if (!/^[A-Z0-9&-]{1,20}$/.test(underlying)) return null;
    if (optionType !== "CE" && optionType !== "PE") return null;
    if (strike == null || target == null) return null;

    if (type === "ENTRY") {
        const entry = positive(body.entry);
        const stopLoss = positive(body.stopLoss);
        if (entry == null || stopLoss == null) return null;
        return { type, source, underlying, expiry, optionType, strike, entry, stopLoss, target };
    }

    const targetIndex = Math.min(3, Math.max(1, Number(body.targetIndex) || 1));
    return { type, source, underlying, expiry, optionType, strike, target, targetIndex };
}

//---------------------------------------------------------------------
// MESSAGE FORMAT  (edit the text here)
//---------------------------------------------------------------------

// 160 -> "160"   95.35 -> "95.35"
function fmt(n) {
    return String(Number(Number(n).toFixed(2)));
}

// "AJ Indicator" / "AJ Spot+Sniper"; "" when the client sent no source.
function sourceLabel(source) {
    if (source === "ajindicator") return "AJ Indicator";
    if (source === "ajspotsniper") return "AJ Spot+Sniper";
    return "";
}

export function buildMessage(p) {

    const who = sourceLabel(p.source);
    const header = (who ? `📌 ${who}\n` : "") + "📊 F&O | ⚡️ INTRADAY";

    if (p.type === "TEST") {
        return who
            ? `✅ ${who} - Telegram connected`
            : "✅ AJ Institutional - Telegram connected";
    }

    const trade = `🟢 BUY ${p.underlying} ${p.strike} ${p.optionType}`;

    if (p.type === "ENTRY") {
        return [
            header,
            "",
            trade,
            "",
            `💰 Entry: ₹ ${fmt(p.entry)}`,
            `🎯 Target: ₹ ${fmt(p.target)}`,
            `🛑 Stop Loss: ₹ ${fmt(p.stopLoss)}`
        ].join("\n");
    }

    const label = p.targetIndex > 1 ? `Target ${p.targetIndex}` : "Target";

    return [
        header,
        "",
        trade,
        "",
        `🎯 ${label}: ₹ ${fmt(p.target)} Done ✅`
    ].join("\n");
}

//---------------------------------------------------------------------
// Per-user Telegram settings (encrypted SQLite, group "telegram").
// Saved from Integrations & Settings by each individual user.
//---------------------------------------------------------------------

// Channel/group ids are negative (-100xxxxxxxxxx). A saved "100xxxxxxxxxx" has
// lost its minus sign and Telegram answers "chat not found".
function normalizeChatId(v) {
    const s = String(v ?? "").trim();
    return /^100\d{9,}$/.test(s) ? "-" + s : s;
}

function readUserTelegram(req) {
    const user = (req && (req.ajUser || req.user)) || {};
    const userId = String(user.id ?? user.userId ?? "").trim();
    if (!userId) return { userId: "", token: "", chatId: "" };
    try {
        const saved = getSettings({ type: "user", id: userId }, "telegram");
        return {
            userId,
            token: String(saved.TELEGRAM_BOT_TOKEN || "").trim(),
            chatId: normalizeChatId(saved.TELEGRAM_CHAT_ID)
        };
    } catch (err) {
        console.warn("[telegram] could not read saved settings:", err?.message);
        return { userId, token: "", chatId: "" };
    }
}

// POST /api/telegram/signal
//---------------------------------------------------------------------

router.post("/signal", async (req, res) => {

    const { userId, token, chatId } = readUserTelegram(req);

    if (!userId) {
        return res.status(401).json({ ok: false, error: "Login required" });
    }

    if (!token || !chatId) {
        console.warn("[telegram] not configured for user", userId, "| tokenLen=", token.length, "chatId=", chatId || "(empty)");
        return res.status(503).json({ ok: false, error: "Telegram is not configured for your account. Save your bot token and chat id in Integrations & Settings." });
    }

    const payload = parsePayload(req.body);

    if (!payload) {
        console.warn("[telegram] invalid payload:", JSON.stringify(req.body));
        return res.status(400).json({ ok: false, error: "Invalid payload" });
    }

    const key = dedupeKey(payload, userId);

    if (key && isDuplicate(key)) {
        // 200 so the browser does not retry; nothing is sent to Telegram
        return res.json({ ok: true, deduped: true });
    }

    // Apply market-session check to ENTRY and TARGET alerts.
    // TEST messages bypass this check.
    if (payload.type !== "TEST") {
        const marketState = getMarketState(payload.underlying);

        if (marketState.market === "UNKNOWN") {
            console.warn("[telegram] blocked UNKNOWN market:", payload.type, payload.underlying, payload.source);
            if (key) recent.delete(key);
            return res.status(400).json({
                ok: false,
                error: "Trade alert blocked: unrecognized market symbol"
            });
        }

        if (marketState.open !== true) {
            console.warn("[telegram] blocked market closed:", payload.type, payload.underlying, JSON.stringify(marketState));
            if (key) recent.delete(key);
            return res.status(403).json({
                ok: false,
                error: "Trade alert blocked: market closed"
            });
        }
    }

    if (rateLimited(userId)) {
        if (key) recent.delete(key);
        return res.status(429).json({ ok: false, error: "Too many messages" });
    }

    try {
        const response = await fetch(
            `https://api.telegram.org/bot${token}/sendMessage`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    chat_id: chatId,
                    text: buildMessage(payload),
                    disable_web_page_preview: true
                })
            }
        );

        const data = await response.json().catch(() => ({}));

        if (!response.ok || data.ok === false) {
            console.warn("[telegram] rejected:", response.status, data.description, "user=", userId, "tokenLen=", token.length, "chatId=", chatId);
            if (key) recent.delete(key); // let the browser retry
            return res.status(502).json({ ok: false, error: data.description ?? "Telegram rejected the message" });
        }

        return res.json({ ok: true });

    } catch (err) {
        console.warn("[telegram] fetch failed:", err?.message);
        if (key) recent.delete(key);
        return res.status(502).json({ ok: false, error: "Could not reach Telegram" });
    }
});

export default router;
