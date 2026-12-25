//========================================
// File : src/utils/useExecutionMode.ts
//=======================================
import { useEffect, useState } from "react";

export type ExecutionMode = "quick" | "paper" | null;
export type ExecutionModeStatus = {
  mode: ExecutionMode;
  quickEnabled: boolean;
  paperEnabled: boolean;
  loading: boolean;
  available: boolean;
};

/** Reads the user's saved, broker-scoped execution switch for chart actions. */
export function useExecutionModeStatus(broker: string): ExecutionModeStatus {
  const [status, setStatus] = useState<ExecutionModeStatus>({
    mode: null, quickEnabled: false, paperEnabled: false, loading: true, available: false,
  });

  useEffect(() => {
    let active = true;
    const normalizedBroker = String(broker || "").trim().toLowerCase();

    const refresh = async () => {
      if (!normalizedBroker) {
        if (active) setStatus({ mode: null, quickEnabled: false, paperEnabled: false, loading: false, available: false });
        return;
      }
      try {
        const response = await fetch(`/api/execution/gate?broker=${encodeURIComponent(normalizedBroker)}&accountKey=primary`, {
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.success !== true) throw new Error("Trade mode is unavailable.");
        const paperEnabled = payload.paperEnabled === true;
        const quickEnabled = payload.quickEnabled === true;
        if (active) setStatus({ mode: paperEnabled ? "paper" : quickEnabled ? "quick" : null, paperEnabled, quickEnabled, loading: false, available: true });
      } catch {
        if (active) setStatus({ mode: null, quickEnabled: false, paperEnabled: false, loading: false, available: false });
      }
    };

    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    // AJ_MODE_EVENT_V1: refresh immediately when a Paper/Quick switch is changed anywhere in the app
    const onModeChanged = () => void refresh();
    window.addEventListener("aj:execution-mode-changed", onModeChanged);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("aj:execution-mode-changed", onModeChanged);
    };
  }, [broker]);

  return status;
}

export function useExecutionMode(broker: string): ExecutionMode {
  return useExecutionModeStatus(broker).mode;
}
