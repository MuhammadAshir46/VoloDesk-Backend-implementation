export const STORAGE_KEYS = {
  sidebarCollapsed: 'volodesk.sidebarCollapsed',
  sidebarProjectsExpanded: 'volodesk.sidebarProjectsExpanded',
} as const;

export function safeGetFlag(key: string): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch {
    return null;
  }
}

export function safeSetFlag(key: string, value: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Storage quota or private browsing restriction — ignore cleanly
  }
}
