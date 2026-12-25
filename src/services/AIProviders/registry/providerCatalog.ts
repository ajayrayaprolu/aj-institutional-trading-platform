//===================================================================
// File : src\services\AIProviders\registry\providerCatalog.ts
//======================================================================
import type { AIProviderSource } from "../types/aiProvidertypes";

export const BUILTIN_PROVIDER_CATALOG: AIProviderSource[] = [
  { id: "openai", name: "OpenAI API", kind: "builtin", enabled: true, models: [], credentialConfigured: false },
  { id: "anthropic", name: "Anthropic API", kind: "builtin", enabled: true, models: [], credentialConfigured: false },
  { id: "gemini", name: "Google Gemini API", kind: "builtin", enabled: true, models: [], credentialConfigured: false },
  { id: "puter", name: "Puter", kind: "builtin", enabled: true, models: [], credentialConfigured: false },
];
