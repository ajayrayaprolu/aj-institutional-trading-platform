// File : src/services/puterAI.ts
// AJ_PUTER_BROWSER_AI_SERVICE_V2
// Browser-only Puter auth. Never exports or stores Puter auth tokens.
export const PUTER_AI_MODELS = [
  { value: "gpt-6-luna", label: "GPT-6 Luna (tested)" },
  { value: "gpt-6-sol", label: "GPT-6 Sol" },
  { value: "gpt-6-astra", label: "GPT-6 Astra" },
  { value: "gpt-5.6-luna", label: "GPT-5.6 Luna" },
  { value: "gpt-5.4-nano", label: "GPT-5.4 Nano" },
  { value: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
  { value: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
] as const;

export type PuterModelId = typeof PUTER_AI_MODELS[number]["value"];

type PuterRuntime = {
  auth?: {
    signIn?: (options?: { request_auth?: boolean; attempt_temp_user_creation?: boolean }) => Promise<unknown>;
    isSignedIn?: () => boolean | Promise<boolean>;
    getUser?: () => Promise<{ username?: string; uuid?: string; email?: string; [key: string]: unknown }>;
    signOut?: () => void | Promise<void>;
  };
  ai?: {
    chat?: (prompt: string, options: { model: string }) => Promise<unknown>;
  };
};

declare global {
  interface Window { puter?: PuterRuntime; }
}

let sdkLoadPromise: Promise<PuterRuntime> | null = null;

export function loadPuterSdk(): Promise<PuterRuntime> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("Puter authentication is available only in the browser."));
  }
  if (window.puter?.ai?.chat && window.puter?.auth) return Promise.resolve(window.puter);
  if (sdkLoadPromise) return sdkLoadPromise;
  sdkLoadPromise = new Promise<PuterRuntime>((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>('script[data-aj-puter-sdk="true"]');
    const onLoad = () => {
      if (window.puter?.ai?.chat && window.puter?.auth) resolve(window.puter);
      else reject(new Error("Puter.js loaded, but its AI/auth interface is unavailable."));
    };
    const onError = () => reject(new Error("Puter.js could not load. Check network access to https://js.puter.com/v2/."));
    if (!script) {
      script = document.createElement("script");
      script.src = "https://js.puter.com/v2/";
      script.async = true;
      script.dataset.ajPuterSdk = "true";
      script.addEventListener("load", onLoad, { once: true });
      script.addEventListener("error", onError, { once: true });
      document.head.appendChild(script);
    } else {
      script.addEventListener("load", onLoad, { once: true });
      script.addEventListener("error", onError, { once: true });
      if (window.puter?.ai?.chat && window.puter?.auth) onLoad();
    }
  }).catch((error) => { sdkLoadPromise = null; throw error; });
  return sdkLoadPromise;
}

export async function getPuterAuthStatus(): Promise<boolean> {
  const puter = await loadPuterSdk();
  if (typeof puter.auth?.isSignedIn !== "function") {
    throw new Error("Puter auth status API is unavailable in the loaded SDK.");
  }
  // Puter documents isSignedIn() as a boolean. Do not treat objects/undefined as true.
  return (await puter.auth.isSignedIn()) === true;
}

export async function signOutPuterAccount(): Promise<void> {
  const puter = await loadPuterSdk();
  if (typeof puter.auth?.signOut !== "function") {
    throw new Error("Puter sign-out is unavailable in the loaded SDK. Reload and try again.");
  }
  await puter.auth.signOut();
  // Verify the resulting state rather than optimistically changing the UI.
  const signedIn = await getPuterAuthStatus();
  if (signedIn) {
    throw new Error("Puter still reports this AJ Institutional origin as signed in after sign-out. Refresh the page and retry.");
  }
}

export async function getPuterAccountIdentity(): Promise<string | null> {
  const puter = await loadPuterSdk();
  if (!await puter.auth?.isSignedIn?.()) return null;
  const user = await puter.auth?.getUser?.();
  return typeof user?.username === "string" && user.username.trim() ? user.username.trim() : null;
}

export async function connectPuterAccount(): Promise<boolean> {
  const puter = await loadPuterSdk();
  if (typeof puter.auth?.signIn !== "function") {
    throw new Error("Puter account switching is unavailable in the loaded SDK. Reload the page and try again.");
  }
  // request_auth=true asks Puter to let the user re-pick the account, even when this
  // origin already has a browser session. This still does NOT create tenant binding.
  await puter.auth.signIn({ request_auth: true });
  return await getPuterAuthStatus();
}

function extractPuterText(result: unknown): string {
  if (typeof result === "string") return result.trim();
  if (!result || typeof result !== "object") return "";
  const object = result as { message?: { content?: unknown }; content?: unknown; text?: unknown };
  const candidate = object.message?.content ?? object.content ?? object.text;
  if (typeof candidate === "string") return candidate.trim();
  if (Array.isArray(candidate)) {
    return candidate.map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object" && "text" in part && typeof (part as { text?: unknown }).text === "string") return (part as { text: string }).text;
      return "";
    }).join("").trim();
  }
  return "";
}

export async function puterChat(prompt: string, model: string): Promise<string> {
  const puter = await loadPuterSdk();
  if (typeof puter.ai?.chat !== "function") throw new Error("Puter AI chat is not available.");
  const result = await puter.ai.chat(prompt, { model });
  const text = extractPuterText(result);
  if (!text) throw new Error("Puter returned an empty or unsupported response format.");
  return text;
}
