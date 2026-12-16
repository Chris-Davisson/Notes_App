import { createContext, useContext, useSyncExternalStore } from 'react';
import { type InterfacePart, shows } from '../../contracts/theme-engine';
import type { ThemeEngine } from '.';

/** The running theme engine, provided by app-shell; its own file so the Settings tab stays a lazy chunk. */
export const ThemeContext = createContext<ThemeEngine | null>(null);

const noSubscribe = () => () => {};

/** Whether an optional interface part is turned on in Settings (on without an engine). */
export function useShows(part: InterfacePart): boolean {
  const engine = useContext(ThemeContext);
  return useSyncExternalStore(engine?.subscribe ?? noSubscribe, () => shows(engine?.settings(), part));
}
