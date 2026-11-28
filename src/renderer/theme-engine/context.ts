import { createContext } from 'react';
import type { ThemeEngine } from '.';

/** The running theme engine, provided by app-shell; its own file so the Settings tab stays a lazy chunk. */
export const ThemeContext = createContext<ThemeEngine | null>(null);
