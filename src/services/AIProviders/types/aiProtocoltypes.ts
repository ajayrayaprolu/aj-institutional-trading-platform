//======================================================
//File :src\services\AIProviders\types\aiProtocoltypes.ts
//======================================================
export type AIProtocol =
  | "openai-chat"
  | "openai-responses"
  | "anthropic-messages"
  | "gemini-generate-content"
  | "ollama-chat";

export type AIAuthType = "none" | "bearer" | "api-key" | "anthropic-api-key" | "custom-header";

export interface AIProtocolDescriptor {
  id: AIProtocol;
  label: string;
  compatibleAdapters: string[];
}
