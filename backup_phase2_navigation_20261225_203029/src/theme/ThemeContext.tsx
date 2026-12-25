//======================================
// src/theme/ThemeContext.tsx
// AJ Institutional GLOBAL Theme Provider
//======================================

import { useEffect, useState, type ReactNode } from "react";
import { ThemeContext, type ThemeMode } from "./ThemeContextCore";

const DARK_BACKGROUND_STORAGE_KEY = "aj-dark-background-color";
const THEME_STORAGE_KEY = "aj-theme";

function getInitialTheme(): ThemeMode {
    try {
        const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
        if (savedTheme === "light" || savedTheme === "dark") return savedTheme;
    } catch {
        // Ignore localStorage errors.
    }
    return "dark";
}

interface ThemeProviderProps {
    children: ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps) {
    const [darkBackgroundColor, setDarkBackgroundColor] = useState<string>(() => {
        try {
            const saved = localStorage.getItem(DARK_BACKGROUND_STORAGE_KEY);
            return saved && /^#[0-9a-f]{6}$/i.test(saved) ? saved : "#040428";
        } catch {
            return "#040428";
        }
    });
    const [theme, setThemeState] = useState<ThemeMode>(getInitialTheme);

    useEffect(() => {
        const root = document.documentElement;
        root.setAttribute("data-theme", theme);
        try {
            localStorage.setItem(THEME_STORAGE_KEY, theme);
        } catch {
            // Ignore localStorage errors.
        }
    }, [theme]);

    useEffect(() => {
        document.documentElement.style.setProperty("--dark-surface-color", darkBackgroundColor);
        try {
            localStorage.setItem(DARK_BACKGROUND_STORAGE_KEY, darkBackgroundColor);
        } catch {
            // Ignore localStorage errors.
        }
    }, [darkBackgroundColor]);

    function toggleTheme() {
        setThemeState((previous) => previous === "dark" ? "light" : "dark");
    }

    function setTheme(nextTheme: ThemeMode) {
        setThemeState(nextTheme);
    }

    return (
        <ThemeContext.Provider value={{
            theme,
            toggleTheme,
            setTheme,
            darkBackgroundColor,
            setDarkBackgroundColor
        }}>
            {children}
        </ThemeContext.Provider>
    );
}

// Compatibility export for existing imports from ThemeContext.
// This module intentionally exports the hook alongside its provider for legacy consumers.
// eslint-disable-next-line react-refresh/only-export-components
export { useTheme } from "./useTheme";
