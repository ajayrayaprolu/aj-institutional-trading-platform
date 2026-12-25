//=========================================
// File : src\theme\ThemeContextCore.ts
//==========================================
import { createContext } from "react";

export type ThemeMode = "dark" | "light";

export interface ThemeContextValue {
    theme: ThemeMode;
    toggleTheme: () => void;
    setTheme: (theme: ThemeMode) => void;
    darkBackgroundColor: string;
    setDarkBackgroundColor: (color: string) => void;
}

export const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);
