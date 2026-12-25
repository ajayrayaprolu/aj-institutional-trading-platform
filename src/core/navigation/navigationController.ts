import {
  getRoutePath,
  resolveRoutePage,
  type AJRoutePage,
} from "./routeConfig";

export type AJBrokerFeed =
  | "fyers"
  | "indstocks"
  | "aliceblue"
  | "zerodha"
  | "dhan";

export type AJWatchlistSection =
  | "telegram"
  | "alerts"
  | "ai"
  | "approvals"
  | "broadcast";

type AJNavigationState = {
  feed?: AJBrokerFeed;
  watchlistSection?: AJWatchlistSection;
};

const STORAGE_PREFIX = "aj.navigation.v1";
const VALID_FEEDS: AJBrokerFeed[] = [
  "fyers",
  "indstocks",
  "aliceblue",
  "zerodha",
  "dhan",
];
const VALID_WATCHLIST_SECTIONS: AJWatchlistSection[] = [
  "telegram",
  "alerts",
  "ai",
  "approvals",
  "broadcast",
];

let activeUserScope = "anonymous";

function storageKey(): string {
  return `${STORAGE_PREFIX}.${activeUserScope}`;
}

function currentLocationWithQuery(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function nonNavigationSuffix(): string {
  const url = new URL(window.location.href);
  for (const key of ["page", "feed", "terminal", "terminals", "approvals", "section"]) {
    url.searchParams.delete(key);
  }
  return `${url.search}${url.hash}`;
}

function readState(): AJNavigationState {
  try {
    const raw = window.sessionStorage.getItem(storageKey());
    if (!raw) return {};
    const parsed = JSON.parse(raw) as AJNavigationState;
    return {
      ...(parsed.feed && VALID_FEEDS.includes(parsed.feed)
        ? { feed: parsed.feed }
        : {}),
      ...(parsed.watchlistSection &&
        VALID_WATCHLIST_SECTIONS.includes(parsed.watchlistSection)
        ? { watchlistSection: parsed.watchlistSection }
        : {}),
    };
  } catch {
    return {};
  }
}

function writeState(next: AJNavigationState): void {
  try {
    window.sessionStorage.setItem(storageKey(), JSON.stringify(next));
  } catch {
    // Navigation must continue if browser storage is disabled or full.
  }
}

function emitStateChange(): void {
  window.dispatchEvent(new CustomEvent("aj:navigation-change"));
}

function emitRouteChange(): void {
  window.dispatchEvent(new PopStateEvent("popstate"));
}

/**
 * Scope non-sensitive navigation preferences to the authenticated user and
 * this browser tab. The backend remains the authority for identity and access.
 */
export function setNavigationUser(userId: string | number | null): void {
  const nextScope = userId === null || userId === undefined || userId === ""
    ? "anonymous"
    : encodeURIComponent(String(userId));
  if (nextScope === activeUserScope) return;

  activeUserScope = nextScope;
  const feed = readState().feed;
  window.history.replaceState(
    {
      ajNavigation: true,
      navigationUser: activeUserScope,
      ...(feed ? { selectedBroker: feed } : {}),
    },
    "",
    currentLocationWithQuery(),
  );
}

export function getSelectedFeed(fallback: AJBrokerFeed = "fyers"): AJBrokerFeed {
  const historyState = window.history.state as {
    navigationUser?: string;
    selectedBroker?: AJBrokerFeed;
  } | null;
  if (
    historyState?.navigationUser === activeUserScope &&
    historyState.selectedBroker &&
    VALID_FEEDS.includes(historyState.selectedBroker)
  ) {
    return historyState.selectedBroker;
  }
  const feed = readState().feed;
  return feed && VALID_FEEDS.includes(feed) ? feed : fallback;
}

export function setSelectedFeed(
  feed: AJBrokerFeed,
  options: { replace?: boolean; } = {},
): void {
  if (!VALID_FEEDS.includes(feed)) return;
  writeState({ ...readState(), feed });
  const historyState = {
    ajNavigation: true,
    navigationUser: activeUserScope,
    selectedBroker: feed,
  };
  if (options.replace) {
    window.history.replaceState(historyState, "", currentLocationWithQuery());
  } else {
    window.history.pushState(historyState, "", currentLocationWithQuery());
  }
  emitStateChange();
}

export function getWatchlistSection(): AJWatchlistSection {
  return readState().watchlistSection ?? "telegram";
}

export function setWatchlistSection(section: AJWatchlistSection): void {
  if (!VALID_WATCHLIST_SECTIONS.includes(section)) return;
  writeState({ ...readState(), watchlistSection: section });
  emitStateChange();
}

export function getCurrentRoute(): AJRoutePage {
  return resolveRoutePage(window.location.pathname);
}

/**
 * Remove obsolete workspace routing keys from a manually opened URL without
 * redirecting it. Unrelated application parameters (for example setup tokens)
 * are preserved.
 */
export function stripNavigationQueryParameters(): void {
  const url = new URL(window.location.href);
  const keys = ["page", "feed", "terminal", "terminals", "approvals", "section"];
  let changed = false;
  for (const key of keys) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  if (!changed) return;

  const selectedFeed = getSelectedFeed();
  window.history.replaceState(
    {
      ajNavigation: true,
      navigationUser: activeUserScope,
      selectedBroker: selectedFeed,
    },
    "",
    `${url.pathname}${url.search}${url.hash}`,
  );
}

export function navigateToPage(
  page: AJRoutePage,
  options: {
    replace?: boolean;
    feed?: AJBrokerFeed;
    watchlistSection?: AJWatchlistSection;
  } = {},
): void {
  const current = readState();
  const selectedFeed = options.feed ?? getSelectedFeed();
  const next: AJNavigationState = {
    ...current,
    feed: selectedFeed,
    ...(page === "watchlist"
      ? {
        watchlistSection:
          options.watchlistSection ?? current.watchlistSection ?? "telegram",
      }
      : {}),
  };
  writeState(next);

  const path = `${getRoutePath(page)}${nonNavigationSuffix()}`;
  const historyState = {
    ajNavigation: true,
    navigationUser: activeUserScope,
    selectedBroker: selectedFeed,
  };
  if (options.replace) {
    window.history.replaceState(historyState, "", path);
  } else {
    window.history.pushState(historyState, "", path);
  }
  emitRouteChange();
}

export function navigateToPath(pathname: string, options: { replace?: boolean; } = {}): void {
  const target = new URL(pathname, window.location.origin);
  if (target.origin !== window.location.origin) return;

  const page = resolveRoutePage(target.pathname);
  navigateToPage(page, options);
}

const WORKSPACE_PAGE_ROUTES: Record<string, AJRoutePage> = {
  home: "home",
  charts: "livecharts",
  backtest: "backtest",
  strategies: "strategies",
  positions: "positions",
  monitor: "monitor",
  brokers: "brokers",
  watchlist: "watchlist",
  indicators: "indicators",
  admin: "admin-users",
};

export function navigateToWorkspacePage(
  workspacePage: string,
  options: { replace?: boolean; feed?: AJBrokerFeed; } = {},
): void {
  const route = WORKSPACE_PAGE_ROUTES[workspacePage];
  if (route) navigateToPage(route, options);
}

/**
 * Open a clean route in a new tab. The browser clones sessionStorage for a
 * same-origin window opened with an opener; sever the opener immediately after
 * creation so the new tab retains only its independent tab-scoped state.
 */
export function openPageInNewTab(page: AJRoutePage): void {
  const popup = window.open(getRoutePath(page), "_blank");
  if (popup) popup.opener = null;
}

/** Clear tab-scoped navigation preferences on logout/account change. */
export function clearNavigationState(): void {
  try {
    window.sessionStorage.removeItem(storageKey());
  } catch {
    // Ignore unavailable storage.
  }
  window.history.replaceState(
    { ajNavigation: true, navigationUser: activeUserScope },
    "",
    currentLocationWithQuery(),
  );
  emitStateChange();
}
