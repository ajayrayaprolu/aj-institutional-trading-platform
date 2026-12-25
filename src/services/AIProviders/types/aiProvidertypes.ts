//======================================================
//File :src\services\AIProviders\types\aiRequesttypes.ts
//======================================================
import type { AIAuthType, AIProtocol } from "./aiProtocoltypes";
import type { AIModel } from "./aiModeltypes";

export type BuiltInAIProviderId = "openai" | "anthropic" | "gemini" | "puter";
export type AIProviderKind = "builtin" | "custom";

export interface AIConnection {
  id: string;
  name: string;
  kind: "custom";
  endpoint: string;
  protocol: AIProtocol;
  authType: AIAuthType;
  enabled: boolean;
  defaultModel?: string;
  models: AIModel[];
  credentialConfigured: boolean;
  lastTestedAt?: string;
  lastTestStatus?: "success" | "failed" | "unknown";
  createdAt?: string;
  updatedAt?: string;
}

export interface AIProviderSource {
  id: BuiltInAIProviderId | string;
  name: string;
  kind: AIProviderKind;
  enabled: boolean;
  protocol?: AIProtocol;
  connectionId?: string;
  defaultModel?: string;
  models: AIModel[];
  credentialConfigured: boolean;
}

export interface AIProviderConfig {
  providers: AIProviderSource[];
  connections: AIConnection[];
  defaultSource?: string;
}

export interface SaveAIConnectionInput {
  id?: string;
  name: string;
  endpoint: string;
  protocol: AIProtocol;
  authType: AIAuthType;
  apiKey?: string;
  enabled: boolean;
  defaultModel?: string;
}

export interface AIConnectionTestResult {
  success: boolean;
  message: string;
  latencyMs?: number;
  modelCount?: number;
}

export interface AIConnection {
  id: string;
  name: string;
  kind: "custom";
  endpoint: string;
  protocol: AIProtocol;
  authType: AIAuthType;
  enabled: boolean;
  defaultModel?: string;
  models: AIModel[];
  credentialConfigured: boolean;
  allowPrivateNetwork?: boolean;
  lastTestedAt?: string;
  lastTestStatus?: "success" | "failed" | "unknown";
  createdAt?: string;
  updatedAt?: string;
}

export interface SaveAIConnectionInput {
  id?: string;
  name: string;
  endpoint: string;
  protocol: AIProtocol;
  authType: AIAuthType;
  apiKey?: string;
  enabled: boolean;
  defaultModel?: string;
  allowPrivateNetwork?: boolean;
}