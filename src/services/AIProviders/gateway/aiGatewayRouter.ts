import type { AIRequest, AIResponse } from "../types/aiRequesttypes";
import { dispatchAIRequest } from "./aiRequestDispatcher";

export const aiGatewayRouter = {
  request(request: AIRequest, signal?: AbortSignal): Promise<AIResponse> {
    return dispatchAIRequest(request, signal);
  },
};
