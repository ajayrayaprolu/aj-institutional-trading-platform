//===================================
// src/pages/LiveChartsSignals.tsx
//===================================

import Workspace8 from "../layouts/Workspace8";
import { useTheme } from "../theme/ThemeContext";

export default function LiveChartsSignals() {
  const { theme } = useTheme();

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
      <Workspace8 themeOverride={theme} />
    </main>
  );
}