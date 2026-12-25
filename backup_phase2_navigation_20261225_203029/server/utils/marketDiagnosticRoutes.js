// File : server/utils/marketDiagnosticRoutes.js
import express from "express";
import authRoutes from "../uiauth/authRoutes.js";

const router = express.Router();
const buckets = new Map();

router.post("/", authRoutes.requireAuth, (req, res) => {
  const userId = String(req.ajUser?.id || "anon");
  const now = Date.now();
  const bucket = buckets.get(userId) || { start: now, count: 0 };

  if (now - bucket.start > 60_000) {
    bucket.start = now;
    bucket.count = 0;
  }

  bucket.count += 1;
  buckets.set(userId, bucket);
  if (bucket.count > 120) {
    res.status(429).end();
    return;
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const clean = {};
  for (const [key, value] of Object.entries(body).slice(0, 30)) {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(key)) continue;
    if (typeof value === "number" || typeof value === "boolean") clean[key] = value;
    else if (typeof value === "string") clean[key] = value.slice(0, 200);
  }

  console.info("[MARKET DIAG] " + JSON.stringify(clean));
  res.status(204).end();
});

export default router;
