//============================================================================================================================
// src/components/AJChartAwareHeader.tsx
// AJ_HEADER_FOLLOWS_CHART_V1: the master header used by the Live Charts & Signals page.
// Identical to AJInstitutionalMasterHeader, except that on the "charts" page the highlighted broker icon follows the broker of
// the SELECTED chart tile (published by the Live Charts toolbar). With no chart selected, or a chart whose broker is not one of
// the header's brokers, the highlight stays on the page feed exactly as before. Nothing else is changed: not the URL, not the
// page feed, not which icons are clickable.
//============================================================================================================================

import { useSyncExternalStore, type ComponentProps } from "react";
import AJInstitutionalMasterHeader from "./AJInstitutionalMasterHeader";
import { getActiveChartBroker, subscribeActiveChartBroker } from "../utils/activeChartBroker";

type HeaderProps = ComponentProps<typeof AJInstitutionalMasterHeader>;

export default function AJChartAwareHeader(props: HeaderProps) {
  const chartBroker = useSyncExternalStore(
    (onStoreChange) => subscribeActiveChartBroker(onStoreChange),
    getActiveChartBroker,
    getActiveChartBroker,
  );

  const list = props.brokers ?? [];
  const followChart = props.activePage === "charts" && chartBroker !== "" && list.some((broker) => broker.id === chartBroker);
  const brokers = followChart ? list.map((broker) => ({ ...broker, selected: broker.id === chartBroker })) : props.brokers;
  return <AJInstitutionalMasterHeader {...props} brokers={brokers} />;
}
