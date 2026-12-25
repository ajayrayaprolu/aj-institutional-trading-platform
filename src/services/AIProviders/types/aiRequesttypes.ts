import type { AIProtocol } from "./aiProtocoltypes";

export interface AIChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AIRequest {
  sourceId: string;
  model: string;
  messages: AIChatMessage[];
  temperature?: number;
  maxTokens?: number;
  responseFormat?: "text" | "json";
  metadata?: Record<string, string | number | boolean>;
}

export interface AIResponse {
  text: string;
  sourceId: string;
  model: string;
  protocol?: AIProtocol;
  usage?: { inputTokens?: number; outputTokens?: number; };
  requestId?: string;
}

export interface AIRequestError extends Error {
  code?: string;
  status?: number;
  retryable?: boolean;
}
