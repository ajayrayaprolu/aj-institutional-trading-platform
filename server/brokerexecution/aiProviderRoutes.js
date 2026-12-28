// Tenant-scoped custom AI provider connections. Secrets use the existing encrypted
// sqliteUserSettings store; this module never returns secret values to the client.
import express from "express";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import http from "node:http";
import https from "node:https";
import {
  getSettings,
  setSettings,
  deleteSettings
} from "../uiauth/sqliteUserSettings.js";
import authRoutes from "../uiauth/authRoutes.js";

const router = express.Router();

const CONNECTION_GROUP = "ai-provider-connections";
const CREDENTIAL_GROUP = "ai-provider-credentials";
const SETTINGS_GROUP = "ai-provider-settings";

const ALLOWED_PROTOCOLS = new Set([
  "openai-chat",
  "openai-responses",
  "anthropic-messages",
  "gemini-generate-content",
  "ollama-chat"
]);

const ALLOWED_AUTH = new Set([
  "none",
  "bearer",
  "api-key",
  "anthropic-api-key"
]);

const ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;
const MAX_RESPONSE = 1024 * 1024;
const REQUEST_TIMEOUT = 20000;
const LONG_REQUEST_TIMEOUT = 120000;

function httpError(message, status = 400, code = "AI_PROVIDER_ERROR") {
  const error = new Error(message);
  error.httpStatus = status;
  error.code = code;
  return error;
}

function userFor(req) {
  return req.ajUser || req.user || null;
}

async function resolveScope(req) {
  const user = userFor(req);
  const userId = String(user?.id || user?.userId || user?.user_id || "").trim();

  if (!userId) {
    throw httpError("Authenticated user identity is missing.", 401, "AUTH_REQUIRED");
  }

  const requestedTenant = String(
    req.query?.tenantId ?? req.body?.tenantId ?? ""
  ).trim();

  let execution;
  try {
    execution = await authRoutes.resolveExecutionScope({
      userId,
      requestedTenant
    });
  } catch (error) {
    throw httpError(
      error?.message || "Unable to resolve tenant access.",
      error?.httpStatus || 403,
      error?.code || "TENANT_SCOPE_DENIED"
    );
  }

  if (!execution?.tenantId) {
    throw httpError("A valid tenant scope is required.", 403, "TENANT_SCOPE_REQUIRED");
  }

  const scope = execution.platformAdmin && execution.tenantId === "platform"
    ? { type: "platform", id: "platform" }
    : { type: "tenant", id: String(execution.tenantId) };

  return {
    scope,
    tenantId: String(execution.tenantId),
    platformAdmin: Boolean(execution.platformAdmin),
    role: String(execution.membershipRole || "").toLowerCase(),
    userId
  };
}

function requireTenantAdmin(access, operation) {
  if (access.platformAdmin) return;

  if (access.role !== "tenant_admin") {
    throw httpError(
      `Only a tenant administrator can ${operation} custom AI provider settings.`,
      403,
      "TENANT_ADMIN_REQUIRED"
    );
  }
}

function readGroup(scope, group) {
  const value = getSettings(scope, group);
  return value && typeof value === "object" ? value : {};
}

function writeGroup(scope, group, value) {
  setSettings(scope, group, value, { preserveBlank: false });
}

function readConnections(scope) {
  const data = readGroup(scope, CONNECTION_GROUP);
  try {
    const parsed = JSON.parse(data.connections || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveConnections(scope, connections) {
  writeGroup(scope, CONNECTION_GROUP, {
    connections: JSON.stringify(connections)
  });
}

function readSettings(scope) {
  const data = readGroup(scope, SETTINGS_GROUP);
  try {
    return JSON.parse(data.settings || "{}");
  } catch {
    return {};
  }
}

function saveSettings(scope, settings) {
  writeGroup(scope, SETTINGS_GROUP, {
    settings: JSON.stringify(settings)
  });
}

function secretKey(id) {
  return `credential_${id}`;
}

function readSecret(scope, id) {
  const data = readGroup(scope, CREDENTIAL_GROUP);
  return String(data[secretKey(id)] || "");
}

function saveSecret(scope, id, secret) {
  writeGroup(scope, CREDENTIAL_GROUP, {
    ...readGroup(scope, CREDENTIAL_GROUP),
    [secretKey(id)]: secret
  });
}

function removeSecret(scope, id) {
  deleteSettings(scope, CREDENTIAL_GROUP, [secretKey(id)]);
}

function safeConnection(connection) {
  return {
    id: connection.id,
    name: connection.name,
    kind: "custom",
    endpoint: connection.endpoint,
    protocol: connection.protocol,
    authType: connection.authType,
    enabled: Boolean(connection.enabled),
    defaultModel: connection.defaultModel || "",
    models: Array.isArray(connection.models) ? connection.models : [],
    credentialConfigured: Boolean(connection.credentialConfigured),
    allowPrivateNetwork: Boolean(connection.allowPrivateNetwork),
    lastTestedAt: connection.lastTestedAt || undefined,
    lastTestStatus: connection.lastTestStatus || "unknown",
    createdAt: connection.createdAt,
    updatedAt: connection.updatedAt
  };
}

function normalizeEndpoint(value, allowPrivateNetwork) {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch {
    throw httpError("Enter a valid provider endpoint URL.");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw httpError("Only HTTP and HTTPS endpoints are supported.");
  }

  if (url.username || url.password || url.search || url.hash) {
    throw httpError("Endpoint URLs cannot contain credentials, query strings, or fragments.");
  }

  if (url.protocol === "http:" && !allowPrivateNetwork) {
    throw httpError("HTTP endpoints require explicit private-network access.");
  }

  return url.toString().replace(/\/+$/, "");
}

function isBlockedAddress(address) {
  const family = net.isIP(address);
  if (!family) return true;

  if (family === 4) {
    const p = address.split(".").map(Number);
    const [a, b] = p;

    return (
      a === 0 || a === 10 || a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51) ||
      (a === 203 && b === 0)
    );
  }

  const normalized = address.toLowerCase().split("%")[0];

  if (
    normalized === "::" ||
    normalized === "::1" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb") ||
    normalized.startsWith("ff")
  ) return true;

  if (normalized.startsWith("::ffff:")) {
    const mapped = normalized.slice(7);
    if (net.isIP(mapped) === 4) return isBlockedAddress(mapped);
    return true;
  }

  return false;
}

function isMetadataHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  return (
    host === "metadata.google.internal" ||
    host === "metadata.google" ||
    host === "instance-data.ec2.internal" ||
    host === "169.254.169.254" ||
    host === "169.254.170.2" ||
    host === "100.100.100.200"
  );
}

async function resolveEndpoint(url, allowPrivateNetwork) {
  const hostname = url.hostname.toLowerCase();

  if (isMetadataHost(hostname)) {
    throw httpError("Cloud metadata endpoints are blocked.", 403, "SSRF_BLOCKED");
  }

  if (net.isIP(hostname)) {
    if (isBlockedAddress(hostname) && !allowPrivateNetwork) {
      throw httpError("Private or reserved network addresses are blocked.", 403, "SSRF_BLOCKED");
    }
    if (hostname.startsWith("169.254.")) {
      throw httpError("Link-local and metadata addresses are always blocked.", 403, "SSRF_BLOCKED");
    }
    return [{ address: hostname, family: net.isIP(hostname) }];
  }

  let records;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw httpError("Provider hostname could not be resolved.", 502, "DNS_RESOLUTION_FAILED");
  }

  if (!records.length) {
    throw httpError("Provider hostname returned no addresses.", 502, "DNS_RESOLUTION_FAILED");
  }

  for (const record of records) {
    if (isBlockedAddress(record.address) && !allowPrivateNetwork) {
      throw httpError("Provider hostname resolves to a private or reserved address.", 403, "SSRF_BLOCKED");
    }
    if (
      record.address.startsWith("169.254.") ||
      record.address === "100.100.100.200"
    ) {
      throw httpError("Link-local and metadata addresses are always blocked.", 403, "SSRF_BLOCKED");
    }
  }

  return records;
}

function requestPinned(url, records, headers, body, method = "POST", timeoutMs = REQUEST_TIMEOUT) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const selected = records[0];

    const request = transport.request(url, {
      method,
      headers,
      timeout: timeoutMs,
      lookup: (_hostname, _options, callback) => {
        callback(null, selected.address, selected.family);
      }
    }, response => {
      const chunks = [];
      let size = 0;

      response.on("data", chunk => {
        size += chunk.length;
        if (size > MAX_RESPONSE) {
          request.destroy(httpError("Provider response exceeded the size limit.", 502));
          return;
        }
        chunks.push(chunk);
      });

      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({
          status: response.statusCode || 502,
          headers: response.headers,
          text
        });
      });
    });

    request.on("timeout", () => request.destroy(httpError("Provider request timed out.", 504)));
    request.on("error", reject);
    request.end(body);
  });
}

function endpointFor(connection, suffix) {
  const base = connection.endpoint.replace(/\/+$/, "");
  const versioned = /\/v1$/i.test(base) ? base : `${base}/v1`;
  return `${versioned}${suffix}`;
}

function authHeaders(connection, secret) {
  const headers = { "content-type": "application/json" };

  if (connection.protocol === "gemini-generate-content") {
    if (!secret) {
      throw httpError("Provider credential is not configured.", 400, "CREDENTIAL_REQUIRED");
    }
    headers["x-goog-api-key"] = secret;
    return headers;
  }

  if (connection.authType === "none") return headers;
  if (!secret) throw httpError("Provider credential is not configured.", 400, "CREDENTIAL_REQUIRED");

  if (connection.authType === "anthropic-api-key") {
    headers["x-api-key"] = secret;
    headers["anthropic-version"] = "2023-06-01";
  } else if (connection.authType === "api-key") {
    headers["api-key"] = secret;
  } else {
    headers.authorization = `Bearer ${secret}`;
  }

  return headers;
}

async function callProvider(connection, secret, path, payload, timeoutMs) {
  const url = new URL(path);
  const records = await resolveEndpoint(url, connection.allowPrivateNetwork);
  const headers = authHeaders(connection, secret);
  const result = await requestPinned(
    url,
    records,
    headers,
    JSON.stringify(payload),
    "POST",
    timeoutMs
  );

  let parsed;
  try {
    parsed = JSON.parse(result.text || "{}");
  } catch {
    throw httpError("Provider returned an invalid JSON response.", 502, "INVALID_PROVIDER_RESPONSE");
  }

  if (result.status < 200 || result.status >= 300) {
    const message = parsed?.error?.message || parsed?.message || `Provider returned HTTP ${result.status}.`;
    throw httpError(message, 502, "PROVIDER_REQUEST_FAILED");
  }

  return parsed;
}

function validateConnectionInput(input, existing = {}) {
  const name = String(input?.name || "").trim();
  if (!name || name.length > 100) {
    throw httpError("Connection name is required and must be under 100 characters.");
  }

  const protocol = String(input?.protocol || "");
  if (!ALLOWED_PROTOCOLS.has(protocol)) {
    throw httpError("Unsupported AI provider protocol.");
  }

  const authType = String(input?.authType || "bearer");
  if (!ALLOWED_AUTH.has(authType)) {
    throw httpError("Unsupported authentication type.");
  }

  const allowPrivateNetwork = Boolean(input?.allowPrivateNetwork);
  const endpoint = normalizeEndpoint(input?.endpoint, allowPrivateNetwork);

  const connectionId = existing.id || crypto.randomUUID().replace(/-/g, "");

  const models = Array.isArray(input?.models)
    ? input.models
      .map(item => {
        const id = String(item?.id || item?.name || "").trim();
        const name = String(item?.name || item?.id || "").trim();

        return id && id.length <= 200
          ? {
            id,
            name,
            providerId: connectionId,
            connectionId,
            protocol,
            enabled: item?.enabled !== false
          }
          : null;
      })
      .filter(Boolean)
      .slice(0, 100)
    : (existing.models || []).map(item => ({
      id: String(item?.id || "").trim(),
      name: String(item?.name || item?.id || "").trim(),
      providerId: connectionId,
      connectionId,
      protocol,
      enabled: item?.enabled !== false
    }));

  return {
    id: connectionId,
    name,
    endpoint,
    protocol,
    authType,
    enabled: input?.enabled !== false,
    defaultModel: String(input?.defaultModel || "").trim().slice(0, 200),
    models,
    allowPrivateNetwork,
    credentialConfigured: Boolean(existing.credentialConfigured),
    lastTestedAt: existing.lastTestedAt,
    lastTestStatus: existing.lastTestStatus || "unknown",
    createdAt: existing.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

function extractText(connection, result) {
  if (connection.protocol === "anthropic-messages") {
    return (result.content || [])
      .filter(item => item.type === "text")
      .map(item => item.text || "")
      .join("\n");
  }

  if (connection.protocol === "gemini-generate-content") {
    return (result.candidates?.[0]?.content?.parts || [])
      .map(part => part.text || "")
      .join("");
  }

  if (connection.protocol === "ollama-chat") {
    return result.message?.content || result.response || "";
  }

  if (connection.protocol === "openai-responses") {
    if (result.output_text) return result.output_text;
    return (result.output || [])
      .flatMap(item => item.content || [])
      .filter(item => item.type === "output_text")
      .map(item => item.text || "")
      .join("");
  }

  return result.choices?.[0]?.message?.content || "";
}

// OpenAI-compatible gateways (including model routers) may expose an automatic
// routing sentinel that is not part of their /v1/models catalogue. Keep this
// explicit and do not send it to native Anthropic/Gemini or Ollama endpoints.
function supportsGatewayAutoRouting(connection) {
  return connection?.protocol === "openai-chat" ||
    connection?.protocol === "openai-responses";
}

function normalizeGatewayModel(model) {
  const value = String(model || "").trim();
  if (/^Auto \(router picks the best available model\)$/i.test(value) ||
      /^Sonnet slot \(routed to [^)]+\)$/i.test(value)) {
    return "auto";
  }
  return value;
}

function providerPayload(connection, request) {
  const messages = request.messages;
  const model = normalizeGatewayModel(request.model || connection.defaultModel);

  if (model === "auto" && !supportsGatewayAutoRouting(connection)) {
    throw httpError("Automatic model routing is supported only by OpenAI-compatible custom gateways. Select a discovered model for this connection.");
  }

  if (!model) throw httpError("Select a model before sending a request.");

  if (connection.protocol === "anthropic-messages") {
    const system = messages
      .filter(message => message.role === "system")
      .map(message => message.content)
      .join("\n");

    const payload = {
      model,
      max_tokens: Math.min(Number(request.maxTokens) || 2048, 8192),
      messages: messages
        .filter(message => message.role !== "system")
        .map(message => ({ role: message.role === "assistant" ? "assistant" : "user", content: message.content }))
    };
    if (system) payload.system = system;
    if (Number.isFinite(Number(request.temperature))) payload.temperature = Number(request.temperature);
    return { path: endpointFor(connection, "/messages"), payload };
  }

  if (connection.protocol === "gemini-generate-content") {
    const contents = messages
      .filter(message => message.role !== "system")
      .map(message => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: [{ text: String(message.content || "") }]
      }));

    const system = messages
      .filter(message => message.role === "system")
      .map(message => message.content)
      .join("\n");

    const payload = { contents };
    if (system) payload.systemInstruction = { parts: [{ text: system }] };
    payload.generationConfig = {
      maxOutputTokens: Math.min(Number(request.maxTokens) || 2048, 8192)
    };
    return {
      path: `${connection.endpoint.replace(/\/+$/, "")}/models/${encodeURIComponent(model)}:generateContent`,
      payload
    };
  }

  if (connection.protocol === "ollama-chat") {
    return {
      path: `${connection.endpoint.replace(/\/+$/, "")}/api/chat`,
      payload: {
        model,
        messages,
        stream: false,
        options: {
          ...(Number.isFinite(Number(request.temperature)) ? { temperature: Number(request.temperature) } : {})
        }
      }
    };
  }

  if (connection.protocol === "openai-responses") {
    return {
      path: endpointFor(connection, "/responses"),
      payload: {
        model,
        input: messages.map(message => ({
          role: message.role,
          content: [{ type: "input_text", text: String(message.content || "") }]
        })),
        max_output_tokens: Math.min(Number(request.maxTokens) || 2048, 8192)
      }
    };
  }

  const payload = {
    model,
    messages,
    max_tokens: Math.min(Number(request.maxTokens) || 2048, 8192)
  };
  if (Number.isFinite(Number(request.temperature))) payload.temperature = Number(request.temperature);
  if (request.responseFormat === "json") payload.response_format = { type: "json_object" };

  return { path: endpointFor(connection, "/chat/completions"), payload };
}

function validateMessages(messages) {
  if (!Array.isArray(messages) || !messages.length || messages.length > 100) {
    throw httpError("Provide between 1 and 100 messages.");
  }

  let total = 0;
  const normalized = messages.map(message => {
    const role = String(message?.role || "");
    const content = String(message?.content || "");

    if (!["system", "user", "assistant"].includes(role)) {
      throw httpError("Message role is invalid.");
    }
    if (!content || content.length > 50000) {
      throw httpError("Message content is empty or exceeds the allowed size.");
    }

    total += content.length;
    return { role, content };
  });

  if (total > 200000) throw httpError("Combined message content is too large.");
  return normalized;
}

async function runConnection(connection, request, secret, timeoutMs) {
  const messages = validateMessages(request.messages);
  const normalized = { ...request, messages };
  const { path, payload } = providerPayload(connection, normalized);
  const result = await callProvider(connection, secret, path, payload, timeoutMs);
  const text = extractText(connection, result);

  if (!text) throw httpError("Provider returned no text content.", 502, "EMPTY_PROVIDER_RESPONSE");

  return {
    text,
    sourceId: connection.id,
    model: request.model || connection.defaultModel,
    protocol: connection.protocol,
    usage: {
      inputTokens: result.usage?.prompt_tokens ?? result.usage?.input_tokens,
      outputTokens: result.usage?.completion_tokens ?? result.usage?.output_tokens
    },
    requestId: crypto.randomUUID()
  };
}

const SUPPORTED_MAPPED_PROVIDERS = ["openai", "anthropic", "gemini"];

export async function getMappedProviderSources(req) {
  const access = await resolveScope(req);
  const settings = await readSettings(access.scope);
  const mappings = settings?.providerSources;

  if (!mappings || typeof mappings !== "object" || Array.isArray(mappings)) {
    return {};
  }

  return Object.fromEntries(
    SUPPORTED_MAPPED_PROVIDERS
      .filter((provider) => {
        const mapping = mappings[provider];
        return mapping &&
          typeof mapping.sourceId === "string" &&
          typeof mapping.model === "string";
      })
      .map((provider) => [provider, {
        sourceId: mappings[provider].sourceId,
        // Older UI versions persisted these display labels as model IDs.
        // Convert only the two known router-slot labels to the gateway sentinel.
        model: normalizeGatewayModel(mappings[provider].model),
      }])
  );
}

export async function runMappedProvider(req, provider, prompt, maxTokens = 800) {
  if (!SUPPORTED_MAPPED_PROVIDERS.includes(provider)) {
    throw new Error("Unsupported mapped AI provider.");
  }

  const mappings = await getMappedProviderSources(req);
  const mapping = mappings[provider];

  // No mapping means the caller should retain its existing native-key path.
  if (!mapping) return null;

  const access = await resolveScope(req);
  const connections = await readConnections(access.scope);
  const connection = getConnectionOrThrow(connections, mapping.sourceId);

  if (!connection || connection.enabled !== true) {
    throw new Error("The configured custom AI gateway is missing or disabled. Review Brokers & Integrations.");
  }

  const mappedModel = normalizeGatewayModel(mapping.model);
  const isAutoRoute = mappedModel === "auto";

  if (isAutoRoute && !supportsGatewayAutoRouting(connection)) {
    throw new Error("Automatic model routing requires an OpenAI-compatible custom gateway. Select a discovered model in Brokers & Integrations.");
  }

  const selectedModel = isAutoRoute ? null : (Array.isArray(connection.models) ? connection.models : [])
    .find((item) =>
      item &&
      item.id === mappedModel &&
      item.enabled !== false
    );

  if (!isAutoRoute && !selectedModel) {
    throw new Error("The configured gateway model is no longer available or enabled. Review Brokers & Integrations.");
  }

  const secret = await readSecret(access.scope, connection.id);

  if (!secret) {
    throw new Error("The configured custom AI gateway credential is unavailable. Review its connection settings.");
  }

  return await runConnection(
    connection,
    {
      model: mappedModel,
      messages: [{ role: "user", content: String(prompt || "") }],
      maxTokens,
    },
    secret
  );
}
function getConnectionOrThrow(connections, id) {
  const connection = connections.find(item => item.id === id);
  if (!connection) throw httpError("AI provider connection was not found.", 404, "CONNECTION_NOT_FOUND");
  return connection;
}

function handleError(res, error) {
  const status = Number(error?.httpStatus) || 500;
  if (status >= 500) {
    console.error("[AI PROVIDERS]", error?.code || "ERROR", error?.message || error);
  }
  return res.status(status).json({
    success: false,
    error: error?.message || "AI provider operation failed.",
    code: error?.code || "AI_PROVIDER_ERROR"
  });
}

router.get("/", async (req, res) => {
  try {
    const access = await resolveScope(req);
    const connections = readConnections(access.scope);
    const settings = readSettings(access.scope);

    const providers = [
      { id: "openai", name: "OpenAI", kind: "builtin", enabled: true, models: [], credentialConfigured: false },
      { id: "anthropic", name: "Anthropic", kind: "builtin", enabled: true, models: [], credentialConfigured: false },
      { id: "gemini", name: "Google Gemini", kind: "builtin", enabled: true, models: [], credentialConfigured: false },
      { id: "puter", name: "Puter", kind: "builtin", enabled: true, models: [], credentialConfigured: false },
      ...connections.map(connection => ({
        id: connection.id,
        name: connection.name,
        kind: "custom",
        enabled: Boolean(connection.enabled),
        protocol: connection.protocol,
        connectionId: connection.id,
        defaultModel: connection.defaultModel,
        models: connection.models || [],
        credentialConfigured: Boolean(connection.credentialConfigured)
      }))
    ];

    return res.json({
      providers,
      connections: connections.map(safeConnection),
      defaultSource: settings.defaultSource || "",
      providerSources: settings.providerSources || {}
    });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post("/connections", async (req, res) => {
  try {
    const access = await resolveScope(req);
    requireTenantAdmin(access, "create");

    const connections = readConnections(access.scope);
    const connection = validateConnectionInput(req.body);

    if (connections.some(item => item.name.toLowerCase() === connection.name.toLowerCase())) {
      throw httpError("A connection with this name already exists.", 409, "DUPLICATE_CONNECTION");
    }

    const apiKey = String(req.body?.apiKey || "");
    if (apiKey.length > 10000) throw httpError("Credential is too long.");

    if (connection.authType !== "none" && apiKey) {
      saveSecret(access.scope, connection.id, apiKey);
      connection.credentialConfigured = true;
    }

    connections.push(connection);
    saveConnections(access.scope, connections);

    return res.status(201).json(safeConnection(connection));
  } catch (error) {
    return handleError(res, error);
  }
});

router.put("/connections/:id", async (req, res) => {
  try {
    const access = await resolveScope(req);
    requireTenantAdmin(access, "update");

    const id = String(req.params.id || "");
    if (!ID_RE.test(id)) throw httpError("Invalid connection ID.");

    const connections = readConnections(access.scope);
    const index = connections.findIndex(item => item.id === id);
    if (index < 0) throw httpError("AI provider connection was not found.", 404);

    const previous = connections[index];
    const updated = validateConnectionInput(req.body, previous);
    const apiKey = String(req.body?.apiKey || "");

    if (apiKey.length > 10000) throw httpError("Credential is too long.");

    if (apiKey) {
      if (updated.authType === "none") {
        removeSecret(access.scope, id);
        updated.credentialConfigured = false;
      } else {
        saveSecret(access.scope, id, apiKey);
        updated.credentialConfigured = true;
      }
    } else if (updated.authType === "none") {
      removeSecret(access.scope, id);
      updated.credentialConfigured = false;
    }

    connections[index] = updated;
    saveConnections(access.scope, connections);
    return res.json(safeConnection(updated));
  } catch (error) {
    return handleError(res, error);
  }
});

router.delete("/connections/:id", async (req, res) => {
  try {
    const access = await resolveScope(req);
    requireTenantAdmin(access, "delete");

    const id = String(req.params.id || "");
    if (!ID_RE.test(id)) throw httpError("Invalid connection ID.");

    const connections = readConnections(access.scope);
    if (!connections.some(item => item.id === id)) {
      throw httpError("AI provider connection was not found.", 404);
    }

    saveConnections(access.scope, connections.filter(item => item.id !== id));
    removeSecret(access.scope, id);

    const settings = readSettings(access.scope);
    if (settings.providerSources && typeof settings.providerSources === "object") {
      let mappingsChanged = false;

      for (const provider of ["openai", "anthropic", "gemini"]) {
        if (settings.providerSources[provider]?.sourceId === id) {
          delete settings.providerSources[provider];
          mappingsChanged = true;
        }
      }

      if (mappingsChanged) {
        saveSettings(access.scope, settings);
      }
    }
    if (settings.defaultSource === id) {
      delete settings.defaultSource;
      saveSettings(access.scope, settings);
    }

    return res.status(204).end();
  } catch (error) {
    return handleError(res, error);
  }
});

router.get("/credentials/:sourceId", async (req, res) => {
  try {
    const access = await resolveScope(req);
    const id = String(req.params.sourceId || "");
    const connection = getConnectionOrThrow(readConnections(access.scope), id);
    const secret = readSecret(access.scope, id);

    return res.json({
      configured: Boolean(secret) || connection.authType === "none",
      maskedHint: secret ? `••••${secret.slice(-4)}` : undefined
    });
  } catch (error) {
    return handleError(res, error);
  }
});

router.put("/credentials/:sourceId", async (req, res) => {
  try {
    const access = await resolveScope(req);
    requireTenantAdmin(access, "change");

    const id = String(req.params.sourceId || "");
    const connection = getConnectionOrThrow(readConnections(access.scope), id);
    if (connection.authType === "none") {
      throw httpError("This connection does not use an API credential.");
    }

    const apiKey = String(req.body?.apiKey || "").trim();
    if (!apiKey || apiKey.length > 10000) throw httpError("Enter a valid API credential.");

    saveSecret(access.scope, id, apiKey);
    connection.credentialConfigured = true;
    connection.updatedAt = new Date().toISOString();

    const connections = readConnections(access.scope);
    const index = connections.findIndex(item => item.id === id);
    connections[index] = connection;
    saveConnections(access.scope, connections);

    return res.json({
      configured: true,
      maskedHint: `••••${apiKey.slice(-4)}`
    });
  } catch (error) {
    return handleError(res, error);
  }
});

router.delete("/credentials/:sourceId", async (req, res) => {
  try {
    const access = await resolveScope(req);
    requireTenantAdmin(access, "delete");

    const id = String(req.params.sourceId || "");
    const connections = readConnections(access.scope);
    const connection = getConnectionOrThrow(connections, id);

    removeSecret(access.scope, id);
    connection.credentialConfigured = false;
    connection.updatedAt = new Date().toISOString();
    saveConnections(access.scope, connections);

    return res.status(204).end();
  } catch (error) {
    return handleError(res, error);
  }
});

router.post("/connections/:id/test", async (req, res) => {
  try {
    const access = await resolveScope(req);
    requireTenantAdmin(access, "test");

    const id = String(req.params.id || "");
    const connections = readConnections(access.scope);
    const connection = getConnectionOrThrow(connections, id);
    const started = Date.now();
    const secret = readSecret(access.scope, id);

    const testModel = String(
      req.body?.model || connection.defaultModel || connection.models?.[0]?.id || ""
    );

    if (!testModel) {
      throw httpError("Set a default model or add a model before testing.");
    }

    const result = await runConnection(connection, {
      model: testModel,
      messages: [{ role: "user", content: "Reply with the single word OK." }],
      maxTokens: 16
    }, secret);

    connection.lastTestedAt = new Date().toISOString();
    connection.lastTestStatus = "success";
    connection.credentialConfigured = connection.authType === "none" || Boolean(secret);
    connection.updatedAt = connection.lastTestedAt;
    saveConnections(access.scope, connections);

    return res.json({
      success: true,
      message: "Connection test succeeded.",
      latencyMs: Date.now() - started,
      modelCount: connection.models?.length || 0,
      responsePreview: result.text.slice(0, 100)
    });
  } catch (error) {
    return handleError(res, error);
  }
});

router.post("/connections/:id/models", async (req, res) => {
  try {
    const access = await resolveScope(req);
    requireTenantAdmin(access, "discover models");

    const id = String(req.params.id || "");
    const connections = readConnections(access.scope);
    const connection = getConnectionOrThrow(connections, id);
    const secret = readSecret(access.scope, id);

    let path;
    if (connection.protocol === "ollama-chat") {
      path = `${connection.endpoint.replace(/\/+$/, "")}/api/tags`;
    } else if (connection.protocol === "gemini-generate-content") {
      path = `${connection.endpoint.replace(/\/+$/, "")}/models`;
    } else {
      path = endpointFor(connection, "/models");
    }

    const url = new URL(path);
    const records = await resolveEndpoint(url, connection.allowPrivateNetwork);
    const headers = authHeaders(connection, secret);
    const result = await requestPinned(url, records, headers, undefined, "GET");
    let data;

    try {
      data = JSON.parse(result.text || "{}");
    } catch {
      throw httpError("Provider returned invalid model-list JSON.", 502);
    }

    if (result.status < 200 || result.status >= 300) {
      throw httpError(data?.error?.message || `Model discovery failed with HTTP ${result.status}.`, 502);
    }

    const sourceModels = Array.isArray(data.models)
      ? data.models
      : Array.isArray(data.data)
        ? data.data
        : [];

    const models = sourceModels.map(item => {
      const name = String(item?.name || item?.id || "").trim();

      return name
        ? {
          id: name,
          name,
          providerId: connection.id,
          connectionId: connection.id,
          protocol: connection.protocol,
          enabled: true
        }
        : null;
    }).filter(Boolean).slice(0, 200);

    connection.models = models;
    connection.updatedAt = new Date().toISOString();
    saveConnections(access.scope, connections);

    return res.json({ models });
  } catch (error) {
    return handleError(res, error);
  }
});

router.get("/settings", async (req, res) => {
  try {
    const access = await resolveScope(req);
    const settings = await readSettings(access.scope);

    return res.set("Cache-Control", "no-store").json({
      defaultSource: settings.defaultSource || "",
      providerSources: settings.providerSources || {},
    });
  } catch (error) {
    return handleError(res, error);
  }
});

router.put("/settings", async (req, res) => {
  try {
    const access = await resolveScope(req);
    requireTenantAdmin(access, "update AI provider settings");

    const body = req.body || {};
    const settings = await readSettings(access.scope);
    const connections = await readConnections(access.scope);

    const defaultSource = typeof body.defaultSource === "string"
      ? body.defaultSource.trim()
      : "";

    if (defaultSource) {
      const defaultConnection = connections.find(
        (item) => item.id === defaultSource && item.enabled === true
      );

      if (!defaultConnection) {
        return res.status(400).json({
          error: "The selected default custom AI connection is unavailable or disabled.",
        });
      }
    }

    const incoming = body.providerSources;
    const providerSources = {};

    if (incoming !== undefined &&
      (!incoming || typeof incoming !== "object" || Array.isArray(incoming))) {
      return res.status(400).json({
        error: "Provider mappings must be an object.",
      });
    }

    const sourceSettings = incoming === undefined
      ? (settings.providerSources || {})
      : incoming;

    for (const provider of ["openai", "anthropic", "gemini"]) {
      const mapping = sourceSettings[provider];

      if (mapping === null || mapping === undefined ||
        mapping.sourceId === "" || mapping.model === "") {
        continue;
      }

      if (!mapping ||
        typeof mapping !== "object" ||
        typeof mapping.sourceId !== "string" ||
        typeof mapping.model !== "string" ||
        !mapping.sourceId.trim() ||
        !mapping.model.trim()) {
        return res.status(400).json({
          error: "Invalid " + provider + " gateway mapping.",
        });
      }

      const connection = connections.find(
        (item) => item.id === mapping.sourceId
      );

      if (!connection || connection.enabled !== true) {
        return res.status(400).json({
          error: "The selected " + provider + " gateway connection is missing or disabled.",
        });
      }

      const mappedModel = normalizeGatewayModel(mapping.model);
      const isAutoRoute = mappedModel === "auto";
      const model = isAutoRoute ? null : (Array.isArray(connection.models) ? connection.models : [])
        .find((item) =>
          item &&
          item.id === mappedModel &&
          item.enabled !== false
        );

      if (isAutoRoute && !supportsGatewayAutoRouting(connection)) {
        return res.status(400).json({
          error: "Automatic model routing is supported only by OpenAI-compatible custom gateways. Select a discovered model for this connection.",
        });
      }

      if (!isAutoRoute && !model) {
        return res.status(400).json({
          error: "The selected " + provider + " model does not belong to the selected enabled gateway connection.",
        });
      }

      providerSources[provider] = {
        sourceId: connection.id,
        model: isAutoRoute ? "auto" : model.id,
      };
    }

    const nextSettings = {
      ...settings,
      defaultSource,
      providerSources,
    };

    await saveSettings(access.scope, nextSettings);

    return res.json({
      success: true,
      defaultSource,
      providerSources,
    });
  } catch (error) {
    return handleError(res, error);
  }
});
router.post("/request", async (req, res) => {
  try {
    const access = await resolveScope(req);
    const sourceId = String(req.body?.sourceId || "");
    const connections = readConnections(access.scope);
    const connection = getConnectionOrThrow(connections, sourceId);

    if (!connection.enabled) {
      throw httpError("This AI provider connection is disabled.", 403, "CONNECTION_DISABLED");
    }

    const secret = readSecret(access.scope, sourceId);
    const result = await runConnection(connection, req.body, secret, req.body?.longRunning === true ? LONG_REQUEST_TIMEOUT : REQUEST_TIMEOUT);
    return res.json(result);
  } catch (error) {
    return handleError(res, error);
  }
});

export default router;
