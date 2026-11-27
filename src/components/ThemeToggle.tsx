// File : src/components/ThemeToggle.tsx
import { useEffect, useRef } from "react";
import { useTheme } from "../theme/ThemeContext";

export default function ThemeToggle() {
  const {
    theme,
    setTheme,
    darkBackgroundColor,
    setDarkBackgroundColor,
  } = useTheme();

  const isDark = theme === "dark";
  const colorInputRef = useRef<HTMLInputElement>(null);
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (clickTimer.current !== null) {
        clearTimeout(clickTimer.current);
      }
    };
  }, []);

  // One click switches themes. Entering dark mode resets its default color.
  // A second click within the double-click interval opens the color picker.
  function handleThemeClick() {
    if (clickTimer.current !== null) {
      clearTimeout(clickTimer.current);
      clickTimer.current = null;
      return;
    }

    clickTimer.current = setTimeout(() => {
      clickTimer.current = null;

      if (theme === "light") {
        setDarkBackgroundColor("#040428");
        setTheme("dark");
      } else {
        setTheme("light");
      }
    }, 260);
  }

  function handleThemeDoubleClick() {
    if (clickTimer.current !== null) {
      clearTimeout(clickTimer.current);
      clickTimer.current = null;
    }

    if (theme === "light") {
      setDarkBackgroundColor("#040428");
      setTheme("dark");

      // Keep the native picker aligned with the dark-theme default.
      if (colorInputRef.current) {
        colorInputRef.current.value = "#040428";
      }
    }

    colorInputRef.current?.click();
  }

  return (
    <>
      <input
        ref={colorInputRef}
        type="color"
        value={darkBackgroundColor}
        onChange={(event) => setDarkBackgroundColor(event.target.value)}
        aria-label="Choose global dark theme background color"
        title="Dark theme background color"
        style={{
          position: "fixed",
          left: "-10000px",
          top: 0,
          width: 1,
          height: 1,
          opacity: 0,
          pointerEvents: "none",
        }}
      />

      <button
        type="button"
        onClick={handleThemeClick}
        onDoubleClick={handleThemeDoubleClick}
        title={
          isDark
            ? "Click to switch to Light Theme; double-click to choose dark background"
            : "Click to switch to Dark Theme; double-click to choose dark background"
        }
        aria-label={
          isDark
            ? "Switch to Light Theme; double-click to choose dark background"
            : "Switch to Dark Theme; double-click to choose dark background"
        }
        style={{
          height: 31,
          minWidth: 36,
          padding: "0 8px",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 5,
          background: "var(--bg-panel)",
          color: "var(--text-primary)",
          border: "1px solid var(--border-primary)",
          borderRadius: 5,
          cursor: "pointer",
          fontSize: 14,
          fontWeight: 700,
          boxShadow: "var(--shadow)",
        }}
      >
        <span aria-hidden="true">{isDark ? "☀" : "☾"}</span>
      </button>
    </>
  );
}