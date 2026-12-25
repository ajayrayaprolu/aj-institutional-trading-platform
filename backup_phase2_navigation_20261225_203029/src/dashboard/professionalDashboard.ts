// File : src/dashboard/professionalDashboard.ts
import { DashboardService } from "./DashboardService";

export function professionalDashboard() {

  return DashboardService.get(
    "AJ_MASTER"
  );
}
