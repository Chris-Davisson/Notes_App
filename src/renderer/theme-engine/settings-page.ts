export type SettingsPage = 'features' | 'display' | 'general' | 'ai' | 'sync';

let currentPage: SettingsPage = 'display';
const listeners = new Set<(page: SettingsPage) => void>();

export function getSettingsPage(): SettingsPage {
  return currentPage;
}

export function setSettingsPage(page: SettingsPage): void {
  currentPage = page;
  for (const fn of listeners) fn(page);
}

export function subscribeSettingsPage(fn: (page: SettingsPage) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
