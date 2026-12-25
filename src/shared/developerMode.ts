/**
 * RAVION Developer & Advanced Mode Preferences
 *
 * Gates power-user / developer surfaces (Governed Agent Studio, MCP Tool Inspector)
 * behind an explicit opt-in toggle so everyday users see a clean, focused workspace.
 * Defaults to `false` (disabled).
 */

const DEVELOPER_MODE_EVENT = 'ravion:developer-mode-changed';

export function getDeveloperModeStorageKey(userId?: string): string {
  const safeUid = (userId || 'guest').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `ravion_developer_mode_${safeUid}`;
}

export function loadDeveloperMode(userId?: string): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(getDeveloperModeStorageKey(userId)) === 'true';
  } catch {
    return false;
  }
}

export function saveDeveloperMode(enabled: boolean, userId?: string): boolean {
  const normalized = Boolean(enabled);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(getDeveloperModeStorageKey(userId), String(normalized));
      window.dispatchEvent(
        new CustomEvent(DEVELOPER_MODE_EVENT, {
          detail: { enabled: normalized, userId: userId || 'guest' },
        })
      );
    }
  } catch {
    // Ignore storage quota or SSR errors
  }
  return normalized;
}

export function subscribeDeveloperMode(
  userId: string | undefined,
  onChange: (enabled: boolean) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const targetKey = getDeveloperModeStorageKey(userId);
  const handleCustom = (event: Event) => {
    const custom = event as CustomEvent<{ enabled?: boolean; userId?: string }>;
    if (!custom.detail || custom.detail.userId === (userId || 'guest')) {
      onChange(Boolean(custom.detail?.enabled));
    }
  };
  const handleStorage = (event: StorageEvent) => {
    if (event.key === targetKey) {
      onChange(event.newValue === 'true');
    }
  };

  window.addEventListener(DEVELOPER_MODE_EVENT, handleCustom as EventListener);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(DEVELOPER_MODE_EVENT, handleCustom as EventListener);
    window.removeEventListener('storage', handleStorage);
  };
}
