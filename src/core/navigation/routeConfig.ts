/**
 * Canonical public paths for the AJ workspace.
 *
 * Keep hostnames out of this table: the same build must run behind any
 * correctly configured Windows/Linux reverse proxy and production domain.
 */
export const AJ_ROUTE_PATHS = {
  home: "/",
  livecharts: "/livecharts/",
  backtest: "/backtest/",
  strategies: "/strategies/",
  positions: "/positions/",
  monitor: "/monitor/",
  brokers: "/brokers/",
  watchlist: "/watchlist/",
  indicators: "/indicators/",
  terminal: "/terminals",
  "admin-users": "/admin/manage-users",
  "openalgo-test": "/openalgo-test/",
} as const;

export type AJRoutePage = keyof typeof AJ_ROUTE_PATHS;

const PAGE_BY_PATH = new Map<string, AJRoutePage>(
  Object.entries(AJ_ROUTE_PATHS).map(([page, path]) => [
    normalizeRoutePath(path),
    page as AJRoutePage,
  ]),
);

// The short admin alias resolves to the same account-management page.
PAGE_BY_PATH.set("/admin/manage", "admin-users");

export function normalizeRoutePath(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed || "/";
}

export function resolveRoutePage(pathname: string): AJRoutePage {
  return PAGE_BY_PATH.get(normalizeRoutePath(pathname)) ?? "home";
}

export function getRoutePath(page: AJRoutePage): string {
  return AJ_ROUTE_PATHS[page];
}
