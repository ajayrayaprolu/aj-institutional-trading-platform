//======================================
// src/components/ChartStyleSelector.tsx
//=======================================

//======================================
// src/components/ChartStyleSelector.tsx
// AJ v2 - Chart Style Selector
//======================================

import {
  useEffect,
  useRef,
  useState
} from "react";

//======================================
// CHART STYLE TYPE
//======================================

export type ChartStyle =

  | "bars"

  | "candles"

  | "hollow-candles"

  | "line"

  | "area"

  | "baseline"
  | "line-with-markers"

  | "step-line";

//======================================
// CATALOG
//======================================

interface ChartStyleItem {
  value: ChartStyle;
  label: string;
  description: string;
  icon: string;
}

const CHART_STYLES:
  ChartStyleItem[] = [

  {
    value: "bars",
    label: "Bars",
    description: "OHLC bars",
    icon: "│"
  },

  {
    value: "candles",
    label: "Candles",
    description: "Standard candlesticks",
    icon: "▮"
  },

  {
    value: "hollow-candles",
    label: "Hollow Candles",
    description: "Hollow candlesticks",
    icon: "▯"
  },

  {
    value: "line",
    label: "Line",
    description: "Closing price line",
    icon: "╱"
  },

  {
    value: "line-with-markers",
    label: "Line with Markers",
    description: "Closing price line with point markers",
    icon: "⦿"
  },

  {
    value: "step-line",
    label: "Step Line",
    description: "Closing price shown as steps",
    icon: "⌜"
  },

  {
    value: "area",
    label: "Area",
    description: "Filled price area",
    icon: "◢"
  },

  {
    value: "baseline",
    label: "Baseline",
    description: "Price relative to baseline",
    icon: "═"
  },

];

//======================================
// PROPS
//======================================

interface Props {
  value: ChartStyle;
  compact?: boolean;
  compactSize?: number;
  compactHeight?: number;
  iconColor?: string;
  onChange: (
    style: ChartStyle
  ) => void;

}

//======================================
// COMPONENT
//======================================

export default function ChartStyleSelector({
  value,
  compact = false,
  compactSize = 34,
  compactHeight = 42,
  iconColor,
  onChange
}: Props) {

  const [
    open,
    setOpen
  ] = useState(false);

  const containerRef =
    useRef<HTMLDivElement | null>(
      null
    );

  const selectedStyle =
    CHART_STYLES.find(
      style =>
        style.value === value
    ) ??
    CHART_STYLES.find(
      style =>
        style.value === "candles"
    )!;

  //====================================
  // CLOSE OUTSIDE
  //====================================

  useEffect(() => {

    function handleOutsideClick(
      event: MouseEvent
    ) {

      if (
        containerRef.current &&
        !containerRef.current.contains(
          event.target as Node
        )
      ) {

        setOpen(false);

      }

    }

    document.addEventListener(
      "mousedown",
      handleOutsideClick
    );

    return () => {

      document.removeEventListener(
        "mousedown",
        handleOutsideClick
      );

    };

  }, []);

  //====================================
  // SELECT
  //====================================

  function selectStyle(
    style: ChartStyle
  ) {

    onChange(style);
    setOpen(false);

  }

  //====================================
  // RENDER
  //====================================

  return (

    <div
      ref={containerRef}
      style={{
        position: "relative",
        display: compact ? "grid" : "inline-block",
        placeItems: compact ? "center" : undefined,
        width: compact ? compactSize : undefined,
        minWidth: compact ? compactSize : undefined,
        height: compact ? compactHeight : undefined,
        minHeight: compact ? compactHeight : undefined,
        flexShrink: 0,
        boxSizing: "border-box"
      }}
    >

      <button
        type="button"
        title={`Chart style: ${selectedStyle.label}`}
        aria-label={`Chart style: ${selectedStyle.label}`}
        aria-expanded={open}
        onClick={() =>
          setOpen(
            previous => !previous
          )
        }
        style={{
          height: compact ? compactHeight : 31,
          minHeight: compact ? compactHeight : undefined,
          maxHeight: compact ? compactHeight : undefined,
          width: compact ? compactSize : undefined,
          minWidth: compact ? compactSize : 135,
          maxWidth: compact ? compactSize : undefined,
          boxSizing: "border-box",
          display: "flex",
          alignItems: "center",
          justifyContent: compact ? "center" : "space-between",
          gap: compact ? 0 : 8,
          padding: compact ? 0 : "0 9px",
          background: "var(--bg-panel)",
          color: "var(--text-primary)",
          border: "1px solid var(--border-primary)",
          borderRadius: 5,
          cursor: "pointer",
          fontSize: 13,
          fontWeight: 600
        }}
      >

        <span
          style={{
            display: "flex",
            alignItems: "center",
            gap: 7
          }}
        >

          <span
            style={{
              width: compact ? 20 : 18,
              textAlign: "center",
              color: iconColor ?? "var(--text-secondary)",
            fontSize: compact ? 19 : 15
            }}
          >
            {compact ? (
              <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M4 2.5v15M10 1.5v17M16 3v14" />
                <rect x="2.5" y="6" width="3" height="5" rx=".4" />
                <rect x="8.5" y="4" width="3" height="8" rx=".4" />
                <rect x="14.5" y="7" width="3" height="4" rx=".4" />
              </svg>
            ) : selectedStyle.icon}
          </span>

          <span>
            {!compact && selectedStyle.label}
          </span>

        </span>

        <span
          style={{
            color:
              "var(--text-muted)",
            fontSize: 10
          }}
        >
          {!compact && (open ? "▲" : "▼")}
        </span>

      </button>

      {open && (

        <div
          style={{
            position: "absolute",
            zIndex: 2147483647,
            top: "calc(100% + 4px)",
            left: compact ? 0 : undefined,
            right: compact ? undefined : 0,
            width: 250,
            padding: 5,
            background: "var(--bg-panel)",
            border: "1px solid var(--border-primary)",
            borderRadius: 5,
            boxShadow: "0 6px 18px rgba(0,0,0,0.45)",
            overflow: "hidden"
          }}
        >

          <div
            style={{
              padding: "7px 8px 6px",
              color: "var(--text-muted)",
              fontSize: 10,
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: "0.05em"
            }}
          >
            Chart Style
          </div>

          {CHART_STYLES.map(
            style => {
              const active =
                style.value === value;

              return (

                <button
                  key={style.value}
                  type="button"
                  onClick={() =>
                    selectStyle(
                      style.value
                    )
                  }
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    gap: 9,
                    padding: "8px 8px",
                    background:
                      active
                        ? "var(--bg-hover)"
                        : "transparent",

                    color: "var(--text-primary)",
                    border: "none",
                    borderRadius: 3,
                    cursor: "pointer",
                    textAlign: "left"
                  }}
                >

                  <span
                    style={{
                      width: 24,
                      textAlign: "center",
                      color:
                        active
                          ? "var(--accent-primary)"
                          : "var(--text-secondary)",
                      fontWeight: 700
                    }}
                  >
                    {style.icon}
                  </span>

                  <span
                    style={{
                      flex: 1,
                      minWidth: 0
                    }}
                  >

                    <span
                      style={{
                        display: "block",
                        fontSize: 12,
                        fontWeight: 600
                      }}
                    >
                      {style.label}
                    </span>

                    <span
                      style={{
                        display: "block",
                        marginTop: 2,
                        color: "var(--text-muted)",
                        fontSize: 10
                      }}
                    >
                      {style.description}
                    </span>
                  </span>
                  {active && (
                    <span
                      style={{
                        color:
                          "var(--accent-primary)",
                        fontWeight: 700
                      }}
                    >
                      ✓
                    </span>

                  )}

                </button>

              );

            }
          )}

        </div>

      )}

    </div>

  );

}
