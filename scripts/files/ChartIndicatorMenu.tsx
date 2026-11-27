//======================================
// src/components/ChartIndicatorMenu.tsx
// TradingView Style Indicator Menu
// AJ Institutional
// Global Theme Aware
//
// Built-in indicators (EMA, VWAP, ...) keep their existing toggles and
// settings. Indicators auto-registered from src/indicators (Volume,
// Breakout Box, ...) are listed beside them, grouped by tab:
// All / Custom / Trend / Momentum / Volatility / Volume / Favorites.
//======================================

import {
  useState,
  useRef,
  useEffect,
  useSyncExternalStore
} from "react";

import {
  createPortal
} from "react-dom";

import type {
  ChartIndicators
} from "../types/ChartConfig";

import SettingsPopupFrame from "./SettingsPopupFrame";
import { ActiveChartStore } from "../store/ActiveChartStore";

import {
  CATALOG_GROUPS,
  CatalogEnabledStore,
  CatalogNoticeStore,
  CatalogParamsStore,
  IndicatorFavoritesStore,
  entriesForGroup,
  entryLabel,
  type CatalogGroup,
  type ModuleEntry
} from "../indicators/_catalog/IndicatorCatalog";

//======================================
// TYPES
//======================================

interface Props {

  indicators:
    ChartIndicators;

  onChange: (
    indicators: ChartIndicators
  ) => void;

  onSettings?: (
    indicator:
      keyof ChartIndicators
  ) => void;

  /** Optional: which chart the auto-registered indicators belong to (defaults to the active chart). */
  chartId?: string;

}

const MENU_WIDTH = 280;
const MENU_HEIGHT = 380;

//======================================
// SETTINGS DIALOG FOR AUTO-REGISTERED INDICATORS
// (generated from the indicator's meta.params)
//======================================

function CatalogSettingsDialog({
  entry,
  top,
  onClose
}: {
  entry: ModuleEntry;
  top: number;
  onClose: () => void;
}) {

  const stored = useSyncExternalStore(
    CatalogParamsStore.subscribe,
    CatalogParamsStore.getSnapshot,
    CatalogParamsStore.getSnapshot
  )[entry.id];

  const resolved = CatalogParamsStore.get(entry);

  const field: React.CSSProperties = {
    width: 84,
    padding: "4px 6px",
    fontSize: 12,
    borderRadius: 5,
    border: "1px solid var(--border-primary)",
    background: "var(--bg-panel)",
    color: "var(--text-primary)"
  };

  return (

    <SettingsPopupFrame
      title={`${entry.meta.name} settings`}
      subtitle={entry.meta.description}
      top={top}
      width={520}
      onClose={onClose}
      onReset={() => CatalogParamsStore.reset(entry)}
    >

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
          gap: "8px 18px"
        }}
      >

        {
          (entry.meta.params ?? []).map(p => {

            const raw = stored?.[p.key];

            return (

              <label
                key={p.key}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  fontSize: 12
                }}
              >

                <span>{p.label}</span>

                {
                  p.type === "boolean" ? (

                    <input
                      type="checkbox"
                      checked={Boolean(resolved[p.key])}
                      onChange={event =>
                        CatalogParamsStore.update(entry, { [p.key]: event.target.checked })
                      }
                    />

                  ) : p.type === "select" ? (

                    <select
                      style={field}
                      value={String(resolved[p.key])}
                      onChange={event =>
                        CatalogParamsStore.update(entry, { [p.key]: event.target.value })
                      }
                    >
                      {
                        (p.options ?? []).map(option => (
                          <option key={option} value={option}>{option}</option>
                        ))
                      }
                    </select>

                  ) : (

                    <input
                      style={field}
                      type="number"
                      min={p.min}
                      max={p.max}
                      step={p.step ?? 1}
                      value={raw !== undefined ? String(raw) : String(resolved[p.key])}
                      onChange={event =>
                        CatalogParamsStore.update(entry, { [p.key]: event.target.value })
                      }
                    />

                  )
                }

              </label>

            );

          })
        }

      </div>

    </SettingsPopupFrame>

  );

}

//======================================
// COMPONENT
//======================================

export default function ChartIndicatorMenu({

  indicators,

  onChange,

  onSettings,

  chartId

}: Props) {

  //====================================
  // STATE
  //====================================

  const [
    open,
    setOpen
  ] = useState(false);

  const [
    group,
    setGroup
  ] = useState<CatalogGroup>("All");

  const [
    settingsFor,
    setSettingsFor
  ] = useState<ModuleEntry | null>(null);

  // where the settings popup starts: just below the chart toolbar this menu sits in
  const [
    settingsTop,
    setSettingsTop
  ] = useState(166);

  // Same id the chart uses (Workspace8 passes String(chart.id)). If the parent does not pass
  // chartId, fall back to the active chart that Workspace8 keeps in ActiveChartStore, so the
  // tick in this menu always lands on the chart that is actually being edited.
  const chartKey =
    chartId ??
    (String(ActiveChartStore.getActiveChart() ?? "") || "default");

  const favorites = useSyncExternalStore(
    IndicatorFavoritesStore.subscribe,
    IndicatorFavoritesStore.getSnapshot,
    IndicatorFavoritesStore.getSnapshot
  );

  const enabledAll = useSyncExternalStore(
    CatalogEnabledStore.subscribe,
    CatalogEnabledStore.getSnapshot,
    CatalogEnabledStore.getSnapshot
  );

  const noticesAll = useSyncExternalStore(
    CatalogNoticeStore.subscribe,
    CatalogNoticeStore.getSnapshot,
    CatalogNoticeStore.getSnapshot
  );

  const enabledIds =
    enabledAll[chartKey] ?? CatalogEnabledStore.idsFor(chartKey);

  //====================================
  // BUTTON REF
  //====================================

  const buttonRef =
    useRef<HTMLButtonElement | null>(
      null
    );

  //====================================
  // MENU POSITION
  //====================================

  const [
    menuPosition,
    setMenuPosition
  ] = useState({
    top: 0,
    left: 0
  });

  //====================================
  // POSITION
  //====================================

  function updateMenuPosition() {

    if (!buttonRef.current) {
      return;
    }

    const buttonRect =
      buttonRef.current
        .getBoundingClientRect();

    const indicatorButtons =
      Array.from(
        document.querySelectorAll<HTMLButtonElement>(
          "button"
        )
      ).filter(
        button =>
          button.textContent
            ?.includes(
              "Indicators"
            )
      );

    //----------------------------------
    // NORMAL LAYOUT
    //----------------------------------

    if (
      indicatorButtons.length !== 8
    ) {

      setMenuPosition({

        top:
          buttonRect.bottom + 2,

        left:
          Math.max(
            5,
            Math.min(
              buttonRect.left,
              window.innerWidth -
              MENU_WIDTH -
              5
            )
          )

      });

      return;
    }

    //----------------------------------
    // 8 CHART LAYOUT
    //----------------------------------

    const chartIndex =
      indicatorButtons.indexOf(
        buttonRef.current
      );

    if (
      chartIndex !== 3 &&
      chartIndex !== 7
    ) {

      setMenuPosition({

        top:
          buttonRect.bottom + 2,

        left:
          Math.max(
            5,
            Math.min(
              buttonRect.left,
              window.innerWidth -
              MENU_WIDTH -
              5
            )
          )

      });

      return;
    }

    const targetButton =
      indicatorButtons[
        chartIndex
      ];

    const targetRect =
      targetButton.getBoundingClientRect();

    const leftChartButton =
      indicatorButtons[2];

    const rightChartButton =
      indicatorButtons[3];

    const leftRect =
      leftChartButton
        .getBoundingClientRect();

    const rightRect =
      rightChartButton
        .getBoundingClientRect();

    const chartWidth =
      Math.abs(
        rightRect.left -
        leftRect.left
      );

    const chart4Rect =
      indicatorButtons[3]
        .getBoundingClientRect();

    const chart8Rect =
      indicatorButtons[7]
        .getBoundingClientRect();

    const rowHeight =
      Math.abs(
        chart8Rect.top -
        chart4Rect.top
      ) / 2;

    const menuWidth =
      MENU_WIDTH;

    const menuHeight =
      MENU_HEIGHT;

    let menuLeft =
      targetRect.left +
      (
        chartWidth -
        menuWidth
      ) / 2;

    let menuTop =
      targetRect.top +
      (
        rowHeight -
        menuHeight
      ) / 2;

    menuLeft =
      Math.max(
        5,
        Math.min(
          menuLeft,
          window.innerWidth -
          menuWidth -
          5
        )
      );

    menuTop =
      Math.max(
        5,
        Math.min(
          menuTop,
          window.innerHeight -
          menuHeight -
          5
        )
      );

    setMenuPosition({

      left:
        menuLeft,

      top:
        menuTop

    });

  }

  //====================================
  // OPEN
  //====================================

  function openMenu() {

    updateMenuPosition();

    setOpen(true);

  }

  //====================================
  // CLOSE
  //====================================

  function closeMenu() {

    setOpen(false);

  }

  //====================================
  // REALIGN
  //====================================

  useEffect(() => {

    if (!open) {
      return;
    }

    const update =
      () => {

        updateMenuPosition();

      };

    window.addEventListener(
      "resize",
      update
    );

    window.addEventListener(
      "scroll",
      update,
      true
    );

    return () => {

      window.removeEventListener(
        "resize",
        update
      );

      window.removeEventListener(
        "scroll",
        update,
        true
      );

    };

  }, [open]);

  //====================================
  // TOGGLE
  //====================================

  function toggle(
    key: keyof ChartIndicators
  ) {

    onChange({

      ...indicators,

      [key]:
        !indicators[key]

    });

  }

  //====================================
  // ROWS (built-in + auto-registered, filtered by tab)
  //====================================

  const entries =
    entriesForGroup(
      group,
      favorites
    );

  const starStyle = (
    active: boolean
  ): React.CSSProperties => ({

    width: 20,

    minWidth: 20,

    height: 22,

    flexShrink: 0,

    border: "none",

    background: "transparent",

    color:
      active
        ? "#f59e0b"
        : "var(--text-secondary)",

    cursor: "pointer",

    fontSize: 14,

    padding: 0

  });

  const gearStyle: React.CSSProperties = {

    width: 22,

    minWidth: 22,

    height: 22,

    minHeight: 22,

    flexShrink: 0,

    border:
      "1px solid var(--border-primary)",

    borderRadius: 3,

    background:
      "var(--bg-panel-secondary)",

    color:
      "var(--text-secondary)",

    cursor: "pointer",

    display: "flex",

    alignItems: "center",

    justifyContent: "center",

    fontSize: 12,

    padding: 0

  };

  //====================================
  // DROPDOWN
  //====================================

  const dropdown =
    open
      ? createPortal(

          <div

            style={{

              position:
                "fixed",

              top:
                menuPosition.top,

              left:
                menuPosition.left,

              width:
                MENU_WIDTH,

              minWidth:
                MENU_WIDTH,

              background:
                "var(--bg-dropdown)",

              color:
                "var(--text-primary)",

              border:
                "1px solid var(--border-primary)",

              borderRadius:
                4,

              boxShadow:
                "var(--shadow-heavy)",

              zIndex:
                2147483647,

              overflow:
                "hidden",

              boxSizing:
                "border-box"

            }}
          >

            {/* GROUP TABS */}

            <div

              style={{

                display:
                  "flex",

                flexWrap:
                  "wrap",

                gap: 4,

                padding: 6,

                borderBottom:
                  "1px solid var(--border-secondary)"

              }}
            >

              {
                CATALOG_GROUPS.map(
                  name => (

                    <button

                      key={name}

                      type="button"

                      onClick={() =>
                        setGroup(name)
                      }

                      style={{

                        padding:
                          "2px 8px",

                        fontSize: 11,

                        borderRadius: 10,

                        cursor:
                          "pointer",

                        border:
                          "1px solid var(--border-primary)",

                        background:
                          group === name
                            ? "var(--bg-panel-secondary)"
                            : "transparent",

                        color:
                          group === name
                            ? "var(--text-primary)"
                            : "var(--text-secondary)",

                        fontWeight:
                          group === name
                            ? 700
                            : 500

                      }}
                    >

                      {
                        name === "Favorites"
                          ? "★ Favorites"
                          : name
                      }

                    </button>

                  )
                )
              }

            </div>

            {/* ROWS */}

            <div

              style={{

                maxHeight:
                  MENU_HEIGHT - 70,

                overflowY:
                  "auto"

              }}
            >

              {
                entries.length === 0 && (

                  <div
                    style={{
                      padding: 12,
                      fontSize: 12,
                      color: "var(--text-secondary)"
                    }}
                  >
                    {
                      group === "Favorites"
                        ? "No favorites yet. Click the star next to an indicator."
                        : "No indicators in this group."
                    }
                  </div>

                )
              }

              {
                entries.map(
                  entry => {

                    const isLegacy =
                      entry.kind === "legacy";

                    const legacyKey =
                      entry.id as keyof ChartIndicators;

                    const checked =
                      isLegacy
                        ? Boolean(indicators[legacyKey])
                        : enabledIds.includes(entry.id);

                    const notice =
                      isLegacy
                        ? undefined
                        : noticesAll[chartKey]?.[entry.id];

                    const showGear =
                      isLegacy
                        ? (
                            (
                              entry.id !== "ajindicator" &&
                              entry.id !== "ajspotsniper"
                            ) ||
                            Boolean(indicators[legacyKey])
                          )
                        : (entry.meta.params ?? []).length > 0;

                    const isFavorite =
                      favorites.includes(entry.id);

                    return (

                      <div

                        key={
                          `${entry.kind}:${entry.id}`
                        }

                        style={{

                          display:
                            "flex",

                          alignItems:
                            "center",

                          justifyContent:
                            "space-between",

                          minHeight:
                            32,

                          padding:
                            "0 8px",

                          borderBottom:
                            "1px solid var(--border-secondary)",

                          boxSizing:
                            "border-box"

                        }}
                      >

                        <div

                          onClick={() => {

                            if (entry.kind === "legacy") {

                              toggle(legacyKey);

                            } else {

                              CatalogEnabledStore.toggle(
                                chartKey,
                                entry.id
                              );

                            }

                          }}

                          style={{

                            flex: 1,

                            minWidth: 0,

                            display:
                              "flex",

                            alignItems:
                              "center",

                            gap: 6,

                            cursor:
                              "pointer",

                            userSelect:
                              "none",

                            overflow:
                              "hidden"

                          }}
                        >

                          <input

                            type="checkbox"

                            checked={
                              checked
                            }

                            readOnly

                          />

                          <span

                            style={{

                              color:
                                "var(--text-primary)",

                              fontSize:
                                13,

                              fontWeight:
                                500,

                              whiteSpace:
                                "nowrap",

                              overflow:
                                "hidden",

                              textOverflow:
                                "ellipsis"

                            }}
                          >

                            {
                              entryLabel(entry)
                            }

                          </span>

                          {
                            checked && notice && (

                              <span

                                title={
                                  notice
                                }

                                style={{

                                  fontSize: 10,

                                  color:
                                    "#f59e0b",

                                  whiteSpace:
                                    "nowrap"

                                }}
                              >
                                ⚠ {notice}
                              </span>

                            )
                          }

                        </div>

                        <button

                          type="button"

                          title={
                            isFavorite
                              ? "Remove from favorites"
                              : "Add to favorites"
                          }

                          onClick={(
                            event
                          ) => {

                            event.stopPropagation();

                            IndicatorFavoritesStore.toggle(
                              entry.id
                            );

                          }}

                          style={
                            starStyle(
                              isFavorite
                            )
                          }
                        >

                          {
                            isFavorite
                              ? "★"
                              : "☆"
                          }

                        </button>

                        {
                          showGear && (

                            <button

                              type="button"

                              title="Indicator Settings"

                              onClick={(
                                event
                              ) => {

                                event.stopPropagation();

                                closeMenu();

                                if (entry.kind === "legacy") {

                                  onSettings?.(
                                    legacyKey
                                  );

                                } else {

                                  setSettingsTop(
                                    (
                                      buttonRef.current?.getBoundingClientRect().bottom ??
                                      160
                                    ) + 6
                                  );

                                  setSettingsFor(
                                    entry
                                  );

                                }

                              }}

                              style={
                                gearStyle
                              }
                            >

                              ⚙

                            </button>

                          )
                        }

                      </div>

                    );

                  }
                )
              }

            </div>

          </div>,

          document.body

        )

      : null;

  //====================================
  // RENDER
  //====================================

  return (

    <div

      style={{

        position:
          "relative",

        height:
          31,

        minWidth:
          0,

        flexShrink:
          0,

        zIndex:
          1000000

      }}
    >

      <button

        ref={
          buttonRef
        }

        type="button"

        onClick={() => {

          if (open) {

            closeMenu();

          } else {

            openMenu();

          }

        }}

        style={{

          height:
            31,

          minWidth:
            80,

          padding:
            "0 8px",

          display:
            "flex",

          alignItems:
            "center",

          justifyContent:
            "space-between",

          background:
            "var(--bg-panel)",

          color:
            "var(--text-primary)",

          border:
            "1px solid var(--border-primary)",

          borderRadius:
            5,

          cursor:
            "pointer",

          fontWeight:
            600,

          fontSize:
            13

        }}
      >

        <span>
          ƒx
        </span>

        <span>
          {
            open
              ? "▲"
              : "▼"
          }
        </span>

      </button>

      {
        dropdown
      }

      {
        settingsFor && (

          <CatalogSettingsDialog

            entry={
              settingsFor
            }

            top={
              settingsTop
            }

            onClose={() =>
              setSettingsFor(null)
            }

          />

        )
      }

    </div>

  );

}
