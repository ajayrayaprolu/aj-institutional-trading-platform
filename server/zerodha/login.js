//======================================================
// server/zerodha/login.js
//======================================================
// Zerodha OAuth Login Responsibilities:
//   1. Generate Login URL
//   2. Receive request_token
//   3. Exchange request_token
//      for access_token
//   4. Persist session
//   5. Synchronize Zerodha instrument master
//      after successful authentication
//======================================================

import { resolveBrokerCallbackUrl } from "../utils/publicOrigin.js";
import dotenv from "dotenv";
dotenv.config();

import fs from "fs";
import path from "path";

import axios from "axios";
import { resolveOpenerOrigin } from "../utils/requestOrigin.js";
import { requireScopedBrokerCallback, saveScopedBrokerSession, getScopedBrokerSession, resolveBrokerSessionScope } from "../brokerexecution/scopedBrokerSessions.js";
import { getSettings } from "../uiauth/sqliteUserSettings.js";

import {
    refreshInstrumentCache
}
from "./instruments/instruments.js";

import {
    synchronizeInstrumentMaster,
    setInstrumentRefreshScope
}
from "./instruments/InstrumentSynchronizer.js";


function writeZerodhaBackendLog(level, message) {
    try {
        const logDirectory = path.join(process.cwd(), ".logs");
        fs.mkdirSync(logDirectory, { recursive: true });
        const record = {
            timestamp: new Date().toISOString(),
            service: "zerodha-login",
            level,
            event: "instrument_master_sync",
            message: String(message)
        };
        fs.appendFileSync(
            path.join(logDirectory, "backend.log"),
            JSON.stringify(record) + "\n",
            { encoding: "utf8", flag: "a" }
        );
    } catch {
        // Do not fall back to console output; logging must not break login.
    }
}

//======================================================
// CONFIG
//======================================================

function credentialScope(scope) {
    if (!scope?.userId || !scope?.tenantId) return { type: "platform", id: "platform" };
    return scope?.credentialScope || { type: "user", id: String(scope.userId) };
}

function savedBrokerValue(scope, name) {
    if (!scope?.userId || !scope?.tenantId) return "";
    const values = getSettings(credentialScope(scope), "broker");
    return typeof values?.[name] === "string" ? values[name].trim() : "";
}

function getApiKey(scope = null) {
    if (scope?.userId) {
        const saved = savedBrokerValue(scope, "ZERODHA_API_KEY");
        if (saved) return saved;
    }
    return mayUsePlatformEnv(scope) ? (process.env.ZERODHA_API_KEY ?? "") : "";
}
function getApiSecret(scope = null) {
    if (scope?.userId) {
        const saved = savedBrokerValue(scope, "ZERODHA_API_SECRET");
        if (saved) return saved;
    }
    return mayUsePlatformEnv(scope) ? (process.env.ZERODHA_API_SECRET ?? "") : "";
}
function getCallbackUrl(scope = null) {
    if (scope?.userId) {
        const saved = savedBrokerValue(scope, "ZERODHA_CALLBACK_URL");
        if (saved) return saved;
    }
    return resolveBrokerCallbackUrl("zerodha", mayUsePlatformEnv(scope) ? (process.env.ZERODHA_CALLBACK_URL ?? "") : "");
}

//======================================================
// LOGIN URL
//======================================================

//======================================================
// CREDENTIAL SOURCE POLICY
// Environment credentials belong to the platform only. Tenant and user scopes must use their own saved values.
//======================================================
function mayUsePlatformEnv(scope) {
    return !scope || scope.credentialScope?.type === "platform";
}
function notConfiguredError() {
    return Object.assign(
        new Error("Zerodha is not configured for your account. Open Integrations & Settings and save your Zerodha API key, API secret and callback URL first."),
        { code: "BROKER_NOT_CONFIGURED", httpStatus: 409 }
    );
}
export function getLoginUrl(scope = null) {
    const apiKey =
        getApiKey(scope);
    if (!apiKey || !getApiSecret(scope)) {
        throw notConfiguredError();
    }
    const callbackUrl = getCallbackUrl(scope);
    if (!callbackUrl) {
        throw notConfiguredError();
    }
    return `https://kite.zerodha.com/connect/login?v=3&api_key=${apiKey}&redirect_uri=${encodeURIComponent(callbackUrl)}`;
}

//======================================================
// REGISTER ROUTES
//======================================================

export function registerLoginRoutes(app, requireAuth = null) {
    //==================================================
    // STATUS (authenticated, scoped, read-only)
    //==================================================
    if (typeof requireAuth === "function") {
        app.get("/api/zerodha/status", (req, res) => requireAuth(req, res, () => {
            try {
                const scope = resolveBrokerSessionScope(req, "zerodha");
                const configured = Boolean(getApiKey(scope) && getApiSecret(scope) && getCallbackUrl(scope));
                const loggedIn = configured && Boolean(getScopedBrokerSession(scope, "zerodha")?.accessToken);
                return res.json({
                    success: true,
                    provider: "zerodha",
                    configured,
                    loggedIn,
                    status: !configured ? "credentials_not_configured" : (loggedIn ? "connected" : "not_logged_in")
                });
            } catch (error) {
                return res.status(Number(error?.httpStatus ?? 403)).json({
                    success: false,
                    provider: "zerodha",
                    code: String(error?.code ?? "ZERODHA_STATUS_SCOPE_FAILED"),
                    message: error?.message || "Unable to read the Zerodha session."
                });
            }
        }));
    }

    //==================================================
    // CALLBACK
    //==================================================

    app.get(
        "/api/zerodha/callback",
        async (req, res) => {
            try {
                const scopedAttempt = requireScopedBrokerCallback(req.query.aj_state, "zerodha");
                console.log(
                    "[ZERODHA CALLBACK] Scoped callback received."
                );
                const requestToken =
                    req.query.request_token;

                //--------------------------------------------------
                // REQUEST TOKEN
                //--------------------------------------------------
                if (!requestToken) {
                    return res
                        .status(400)
                        .json({
                            success: false,
                            error:
                                "Missing request_token."
                        });
                }

                //--------------------------------------------------
                // GENERATE SESSION
                //--------------------------------------------------
                const callbackScope = scopedAttempt.scope;
                const scopedApiKey = getApiKey(callbackScope);
                const scopedApiSecret = getApiSecret(callbackScope);
                const response =
                    await axios.post(
                        "https://api.kite.trade/session/token",
                        new URLSearchParams({
                            api_key:
                                scopedApiKey,
                            request_token:
                                requestToken,
                            checksum:
                                createChecksum(
                                    scopedApiKey,
                                    requestToken,
                                    scopedApiSecret
                                )
                        }),

                        {
                            headers: {
                                "Content-Type":
                                    "application/x-www-form-urlencoded"
                            }
                        }
                    );

                console.log(
                    "[ZERODHA CALLBACK] Token exchange response received.",
                    {
                        httpStatus: response.status,
                        providerStatus:
                            response.data?.status ?? null,
                        hasSessionData:
                            Boolean(response.data?.data),
                        hasAccessToken:
                            Boolean(response.data?.data?.access_token),
                        hasPublicToken:
                            Boolean(response.data?.data?.public_token),
                        hasRefreshToken:
                            Boolean(response.data?.data?.refresh_token),
                        hasUserId:
                            Boolean(response.data?.data?.user_id)
                    }
                );

                //--------------------------------------------------
                // RESPONSE DATA
                //--------------------------------------------------
                const data =
                    response.data.data;
                if (!data?.access_token || !data?.user_id) {
                    throw new Error("Zerodha token exchange did not return a valid access token and user identity.");
                }

                //--------------------------------------------------
                // SAVE SESSION
                //--------------------------------------------------

                const session = {
                    apiKey:
                        scopedApiKey,
                    accessToken:
                        data.access_token,
                    publicToken:
                        data.public_token,
                    refreshToken:
                        data.refresh_token,
                    userId:
                        data.user_id,
                    loginTime:
                        new Date()
                            .toISOString()
                };

				saveScopedBrokerSession(scopedAttempt, "zerodha", session);

                console.log(
                    "[ZERODHA CALLBACK] Session saved.",
                    {
                        hasAccessToken:
                            Boolean(session.accessToken),
                        hasPublicToken:
                            Boolean(session.publicToken),
                        hasRefreshToken:
                            Boolean(session.refreshToken),
                        hasUserId:
                            Boolean(session.userId)
                    }
                );

                //==================================================
                // LOGIN SUCCESS
                //==================================================
                console.log();
                console.log(
                    "======================================"
                );
                console.log(
                    "ZERODHA LOGIN SUCCESS"
                );
                //==================================================
                // INSTRUMENT MASTER SYNCHRONIZATION
                //
                // The access token is now available, so this is
                // the correct point to download the Zerodha
                // instrument master and populate SQLite.
                //
                // IMPORTANT:
                // A synchronization failure must NOT invalidate
                // an otherwise successful Zerodha login.
                //==================================================

                // LOGIN RESPONSE
                //==================================================

                const openerOrigin = resolveOpenerOrigin(req);
                res.send(`
                <!DOCTYPE html>
                <html>
                <head>
                    <title>Zerodha Login</title>
                </head>
                <body>
                <h2>Zerodha Login Successful</h2>
                <p>You can close this window.</p>

				<script>
				(function () {
					try {
						if (window.opener && !window.opener.closed) {
							window.opener.postMessage(
								{
									type: "AJALGOHOMES_BROKER_AUTH",
									provider: "zerodha",
									status: "success"
								},
								${JSON.stringify(openerOrigin)}
							);
						}
					} catch (error) {
						console.error(
							"[ZERODHA LOGIN] Failed to notify opener:",
							error
						);
					}

					// Attempt to close even when window.opener is unavailable.
					setTimeout(function () {
						window.close();
					}, 300);
				})();
				</script>

                </body>
                </html>
                `);
                // AJ_ZERODHA_ASYNC_MASTER_SYNC_V1
                setImmediate(() => {
                    void (async () => {
                        try {
                            console.log("[ZERODHA] Background master contract synchronization started.");
                            setInstrumentRefreshScope(callbackScope);
                            await refreshInstrumentCache(callbackScope);
                            const count = synchronizeInstrumentMaster();
                            console.log("[ZERODHA] Background master contract synchronized:", count);
                        } catch (syncError) {
                            writeZerodhaBackendLog(
                                "error",
                                "[ZERODHA] Background master contract synchronization failed: " +
                                    (syncError?.message || String(syncError))
                            );
                            writeZerodhaBackendLog(
                                "warn",
                                "[ZERODHA] Login succeeded; background master synchronization did not complete."
                            );
                        }
                    })();
                });
            }

            catch (err) {

                //--------------------------------------------------
                // EXTRACT ERROR MESSAGE
                //--------------------------------------------------

				const errorMessage =
					err.response?.data?.message
						? "Zerodha rejected the authentication request."
						: "Zerodha authentication failed.";

                //--------------------------------------------------
                // SAVE AUTH STATUS
                //--------------------------------------------------

				// Fail closed: never mutate the shared Zerodha session file on callback failure.

                //--------------------------------------------------
                // LOG
                //--------------------------------------------------

				console.error("[ZERODHA CALLBACK] Authentication failed.", {
					message: errorMessage,
					httpStatus: err.response?.status ?? null,
					providerStatus:
						typeof err.response?.data?.status === "string"
							? err.response.data.status
							: null,
					responseKeys:
						err.response?.data &&
						typeof err.response.data === "object"
							? Object.keys(err.response.data)
							: []
				});

                //--------------------------------------------------
                // RESPONSE
                //--------------------------------------------------

				const providerMessage =
					typeof err.response?.data?.message === "string"
						? err.response.data.message
						: null;
				
				const providerErrorType =
					typeof err.response?.data?.error_type === "string"
						? err.response.data.error_type
						: null;
				
				// Log the actual rejection reason without logging credentials or tokens.
				try {
					fs.appendFileSync(
						path.join(process.cwd(), ".logs", "backend.log"),
						JSON.stringify({
							timestamp: new Date().toISOString(),
							service: "zerodha-login",
							event: "token_exchange_failed",
							httpStatus: err.response?.status ?? null,
							providerMessage,
							providerErrorType
						}) + "\n",
						"utf8"
					);
				} catch {}
				
				const openerOrigin = resolveOpenerOrigin(req);
				
				return res.status(500).type("html").send(`
				<!DOCTYPE html>
				<html>
				<head>
					<meta charset="utf-8">
					<title>Zerodha Login Failed</title>
				</head>
				<body>
					<h2>Zerodha Login Failed</h2>
					<p>${errorMessage}</p>
					<p>This window will close automatically.</p>
				
					<script>
					(function () {
						try {
							if (window.opener && !window.opener.closed) {
								window.opener.postMessage(
									{
										type: "AJALGOHIMES_BROKER_AUTH",
										provider: "zerodha",
										status: "error",
										message: ${JSON.stringify(errorMessage)}
									},
									${JSON.stringify(openerOrigin)}
								);
							}
						} catch (error) {}
				
						setTimeout(function () {
							window.close();
						}, 1200);
					})();
					</script>
				</body>
				</html>
				`);
            }
        }
    );
}

//======================================================
// SHA256 CHECKSUM
//======================================================

import crypto from "crypto";
function createChecksum(
    apiKey,
    requestToken,
    apiSecret
) {
    return crypto
        .createHash("sha256")
        .update(
            apiKey +
            requestToken +
            apiSecret
        )
        .digest("hex");
}