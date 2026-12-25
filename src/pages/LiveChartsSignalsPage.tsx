//===================================
// src/pages/LiveChartsSignalsPage.tsx
//===================================

import Workspace8 from "../layouts/Workspace8";
import { useTheme } from "../theme/useTheme";
import { useExecutionModeStatus } from "../utils/useExecutionMode";

export default function LiveChartsSignalsPage({ feed = "fyers" }: { feed?: string }) {
  const { theme } = useTheme();
  const executionModeStatus = useExecutionModeStatus(feed);

  return (
    <main
      className="aj-live-charts-page"
      style={{
        width: "100%",
        height: "calc(100vh - 145px)",
        minWidth: 0,
        minHeight: "calc(100vh - 145px)",
        margin: 0,
        padding: 0,
      }}
    >
      <Workspace8 executionBroker={feed} executionMode={executionModeStatus.mode} executionModeStatus={executionModeStatus} themeOverride={theme} showToolbarThemeToggle={false} />
    </main>
  );
}
