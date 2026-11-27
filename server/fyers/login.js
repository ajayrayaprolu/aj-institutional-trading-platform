// File : server/fyers/login.js
// FYERS API v3 OAuth authentication.
// Provider-specific OAuth protocol with account-scoped encrypted SQLite sessions.

import crypto from "crypto";
import axios from "axios";

import {
    getAppId,
    getSecretId,
    getRedirectUri,
    getPin,
    loadSession,
    saveSession,
    clearSession,
    getTokenStatus
} from "./token.js";

const FYERS_AUTH_URL =
    "https://api-t1.fyers.in/api/v3/generate-authcode";

const FYERS_VALIDATE_AUTH_URL =
    "https://api-t1.fyers.in/api/v3/validate-authcode";

const FYERS_REFRESH_URL =
    "https://api-t1.fyers.in/api/v3/validate-refresh-token";

const REQUEST_TIMEOUT_MS = 15000;
const LOGIN_STATE_TTL_MS = 10 * 60 * 1000;
const pendingLoginStates = new Map();
const sessionEpochs = new Map();
function scopedSessionKey(scope) {
    if (!scope?.tenantId || !scope?.userId || !(scope?.accountKey ?? "primary")) {
        throw new Error("[FYERS LOGIN] Complete tenantId, userId and accountKey scope is required.");
    }
    return `${scope.tenantId}\0${scope.userId}\0${scope.accountKey ?? "primary"}`;
}
function sessionEpoch(scope) { return sessionEpochs.get(scopedSessionKey(scope)) || 0; }
function assertSessionEpoch(scope, expected) { if (sessionEpoch(scope) !== expected) throw new Error("[FYERS SESSION] Session was cleared while authentication was in progress."); }

//======================================================
// APP ID HASH
//======================================================

function createAppIdHash(appId, secretId) {
    return crypto
        .createHash("sha256")
        .update(`${appId}:${secretId}`)
        .digest("hex");
}

//======================================================
// CONFIGURATION VALIDATION
//======================================================

function getRequiredConfiguration(scope = null) {
    const appId = getAppId(scope);
    const secretId = getSecretId(scope);
    const redirectUri = getRedirectUri(scope);

    if (!appId) {
        throw new Error(
            "[FYERS LOGIN] FYERS_APP_ID is missing."
        );
    }

    if (!secretId) {
        throw new Error(
            "[FYERS LOGIN] FYERS_SECRET_ID or FYERS_SECRET_KEY is missing."
        );
    }

    if (!redirectUri) {
        throw new Error(
            "[FYERS LOGIN] FYERS_REDIRECT_URI is missing."
        );
    }

    return {
        appId,
        secretId,
        redirectUri
    };
}

//======================================================
// LOGIN URL
//======================================================

export function generateLoginUrl(scope = null) {
    const {
        appId,
        redirectUri
    } = getRequiredConfiguration(scope);

    const now = Date.now();
    for (const [pendingState, entry] of pendingLoginStates) {
        if (!entry || entry.expiresAt <= now) pendingLoginStates.delete(pendingState);
    }
    const state = crypto.randomBytes(32).toString("hex");
    const scopedKey = scopedSessionKey(scope);
    pendingLoginStates.set(state, { expiresAt: now + LOGIN_STATE_TTL_MS, scope: { userId: String(scope.userId), tenantId: String(scope.tenantId), accountKey: String(scope.accountKey || "primary"), credentialScope: scope.credentialScope ? { type: String(scope.credentialScope.type), id: String(scope.credentialScope.id) } : undefined } });

    return (
        `${FYERS_AUTH_URL}` +
        `?client_id=${encodeURIComponent(appId)}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        "&response_type=code" +
        `&state=${encodeURIComponent(state)}`
    );
}

//======================================================
// Consume a one-time state created by an authenticated login initiation.
export function consumeLoginState(state) {
    if (typeof state !== "string" || !state) return null;
    const entry = pendingLoginStates.get(state);
    pendingLoginStates.delete(state);
    if (!entry || !Number.isFinite(entry.expiresAt) || entry.expiresAt <= Date.now()) return null;
    return entry.scope || null;
}

// AUTH-CODE EXCHANGE
//======================================================

export async function exchangeAuthCode(authCode, scope = null) {
    const expectedEpoch=sessionEpoch(scope);
    if (
        typeof authCode !== "string" ||
        !authCode.trim()
    ) {
        throw new Error(
            "[FYERS LOGIN] A valid authCode is required."
        );
    }

    const {
        appId,
        secretId
    } = getRequiredConfiguration(scope);

    const appIdHash = createAppIdHash(
        appId,
        secretId
    );

    let response;

    try {
        response = await axios.post(
            FYERS_VALIDATE_AUTH_URL,
            {
                grant_type: "authorization_code",
                appIdHash,
                code: authCode.trim()
            },
            {
                headers: {
                    "Content-Type": "application/json"
                },
                timeout: REQUEST_TIMEOUT_MS
            }
        );
    } catch (error) {
        const status = error?.response?.status;
        console.error("[FYERS LOGIN] Auth-code exchange failed.", { status });
        throw new Error(`[FYERS LOGIN] Auth-code exchange failed${status ? ` (HTTP ${status})` : ""}.`);
    }

    
	const data = response?.data;
	
	console.log("[FYERS LOGIN] Auth response diagnostics:", {
		responseType: typeof data,
		responseKeys:
			data && typeof data === "object"
				? Object.keys(data)
				: [],
		hasAccessToken: Boolean(data?.access_token),
		hasRefreshToken: Boolean(
			data?.refresh_token ?? data?.refreshToken
		),
		status: data?.s ?? data?.status ?? null,
		code: data?.code ?? null
	});

    const success =
        String(data?.s ?? data?.status ?? "")
            .toLowerCase() === "ok";

    if (!success || !data?.access_token) {
        throw new Error(
            "[FYERS LOGIN] Token generation failed: " +
            "The provider rejected the request or returned no access token."
        );
    }

    assertSessionEpoch(scope,expectedEpoch);
    const previousSession =
        loadSession(scope) || {};

    const session = {
        ...previousSession,
        appId,
        accessToken: data.access_token,
        refreshToken:
            data.refresh_token ??
            data.refreshToken ??
            "",
        generatedAt: new Date().toISOString(),
        expiresAt: Date.now() + 23 * 60 * 60 * 1000,
        lastRefreshAt: null,
        lastAuthError: null
    };

    saveSession(session, scope);

    console.log(
        "[FYERS LOGIN] Session saved.",
        {
            hasAccessToken: true,
            hasRefreshToken: Boolean(session.refreshToken)
        }
    );

    return session;
}

//======================================================
// REFRESH ACCESS TOKEN
//======================================================

export async function refreshAccessToken(scope = null) {
    const expectedEpoch=sessionEpoch(scope);
    const {
        appId,
        secretId
    } = getRequiredConfiguration(scope);

    const session = loadSession(scope) || {};

    const refreshToken =
        session.refreshToken ||
        session.refresh_token ||
        "";

    if (!refreshToken) {
        throw new Error(
            "[FYERS SESSION] No refresh token is stored. " +
            "Complete an interactive FYERS login first."
        );
    }

    const pin = getPin(scope);

    if (!pin) {
        throw new Error(
            "[FYERS SESSION] FYERS_PIN or FYERS_USER_PIN " +
            "must be configured to refresh the access token."
        );
    }

    const appIdHash = createAppIdHash(
        appId,
        secretId
    );

    let response;

    try {
        response = await axios.post(
            FYERS_REFRESH_URL,
            {
                grant_type: "refresh_token",
                appIdHash,
                refresh_token: refreshToken,
                pin: String(pin)
            },
            {
                headers: {
                    "Content-Type": "application/json"
                },
                timeout: REQUEST_TIMEOUT_MS
            }
        );
    } catch (error) {
        const status = error?.response?.status;
        saveSession({
            ...session,
            lastAuthError: new Date().toISOString()
        }, scope);

        console.error("[FYERS SESSION] Token refresh failed.", { status });
        throw new Error(`[FYERS SESSION] Token refresh failed${status ? ` (HTTP ${status})` : ""}.`);
    }

    const data = response?.data;

    const success =
        String(data?.s ?? data?.status ?? "")
            .toLowerCase() === "ok";

    const newAccessToken =
        data?.access_token ??
        data?.accessToken ??
        data?.token;

    if (!success || !newAccessToken) {
        saveSession({
            ...session,
            lastAuthError: new Date().toISOString()
        }, scope);

        throw new Error(
            "[FYERS SESSION] Refresh response did not contain a valid access token."
        );
    }

    assertSessionEpoch(scope,expectedEpoch);
    const updatedSession = {
        ...session,
        appId,
        accessToken: newAccessToken,
        refreshToken,
        lastRefreshAt: new Date().toISOString(),
        expiresAt: Date.now() + 23 * 60 * 60 * 1000,
        lastAuthError: null
    };

    saveSession(updatedSession, scope);

    console.log(
        "[FYERS SESSION] Access token refreshed and saved."
    );

    return newAccessToken;
}

//======================================================
// LOGOUT
//======================================================

export function logout(scope = null) {
    const key=scopedSessionKey(scope);
    sessionEpochs.set(key,(sessionEpochs.get(key)||0)+1);
    clearSession(scope);

    console.log(
        "[FYERS LOGIN] Local session cleared."
    );

    return {
        success: true,
        message: "FYERS local session cleared."
    };
}

//======================================================
// LOGIN STATUS
//======================================================

export function getLoginStatus(scope = null) {
    return getTokenStatus(scope);
}

//======================================================
// DEFAULT EXPORT
//======================================================

export default {
    generateLoginUrl,
    exchangeAuthCode,
    refreshAccessToken,
    logout,
    getLoginStatus
};
