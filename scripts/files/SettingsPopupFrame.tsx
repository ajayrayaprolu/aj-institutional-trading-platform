//======================================
// src/components/SettingsPopupFrame.tsx
// Shared frame for indicator settings popups.
//  - opens just below the chart toolbar (top = px from the top of the window)
//  - header and footer stay fixed, only the body scrolls, so the OK button is
//    always visible, whatever the window height
//======================================

import { createPortal } from "react-dom";
import type { ReactNode } from "react";

interface Props {
  title: string;
  subtitle?: string;
  /** Distance from the top of the window in px (the popup covers the area below it). */
  top?: number;
  width?: number;
  onClose: () => void;
  onReset?: () => void;
  children: ReactNode;
}

export default function SettingsPopupFrame({
  title,
  subtitle,
  top = 166,
  width = 520,
  onClose,
  onReset,
  children
}: Props) {

  return createPortal(

    <div
      onMouseDown={onClose}
      style={{
        position: "fixed",
        top,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 10000,
        background: "rgba(0,0,0,0.45)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: 8,
        boxSizing: "border-box"
      }}
    >

      <div
        onMouseDown={event => event.stopPropagation()}
        style={{
          width: `min(${width}px, 98vw)`,
          maxHeight: "100%",
          display: "flex",
          flexDirection: "column",
          background: "var(--bg-panel)",
          color: "var(--text-primary)",
          border: "1px solid var(--border-secondary)",
          borderRadius: 8,
          boxShadow: "var(--shadow-heavy)",
          fontSize: 12
        }}
      >

        {/* HEADER (fixed) */}

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 12,
            padding: "10px 14px 8px",
            borderBottom: "1px solid var(--border-secondary)"
          }}
        >

          <div style={{ minWidth: 0 }}>

            <b style={{ fontSize: 14 }}>
              {title}
            </b>

            {
              subtitle && (
                <div style={{ fontSize: 11, opacity: 0.6, marginTop: 2 }}>
                  {subtitle}
                </div>
              )
            }

          </div>

          <button
            type="button"
            onClick={onClose}
            title="Close"
            style={{ cursor: "pointer", flexShrink: 0 }}
          >
            {"\u2715"}
          </button>

        </div>

        {/* BODY (scrolls) */}

        <div
          style={{
            overflowY: "auto",
            padding: "10px 14px",
            minHeight: 0
          }}
        >
          {children}
        </div>

        {/* FOOTER (always visible) */}

        <div
          style={{
            display: "flex",
            justifyContent: onReset ? "space-between" : "flex-end",
            padding: "8px 14px",
            borderTop: "1px solid var(--border-secondary)"
          }}
        >

          {
            onReset && (
              <button
                type="button"
                onClick={onReset}
                style={{ cursor: "pointer" }}
              >
                Defaults
              </button>
            )
          }

          <button
            type="button"
            onClick={onClose}
            style={{ cursor: "pointer", minWidth: 64 }}
          >
            OK
          </button>

        </div>

      </div>

    </div>,

    document.body

  );

}
