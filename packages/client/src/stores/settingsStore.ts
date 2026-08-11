import { create } from 'zustand';
import type { ReleaseType } from '@music-p2p/shared';
import { SECTION_ORDER } from '@/lib/discography';
import { resolveTheme, SYSTEM_QUERY, type Theme } from '@/lib/theme';

const STORAGE_KEY = 'settings:discographyTypes';
const THEME_KEY = 'settings:theme';

export function loadVisibleTypes(): ReleaseType[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const knownSlugs = new Set<string>(SECTION_ORDER.map((s) => s.slug));
    return parsed.filter(
      (t): t is ReleaseType => typeof t === 'string' && t !== 'album' && knownSlugs.has(t)
    );
  } catch {
    return [];
  }
}

function saveVisibleTypes(types: ReleaseType[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(types));
  } catch {
    // storage unavailable (private mode) — preference not persisted
  }
}

export function loadTheme(): Theme {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
    return 'system';
  } catch {
    return 'system';
  }
}

function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // storage unavailable (private mode) — preference not persisted
  }
}

interface SettingsState {
  visibleReleaseTypes: ReleaseType[];
  toggleReleaseType: (type: ReleaseType) => void;
  setVisibleTypes: (types: ReleaseType[]) => void;
  theme: Theme;
  resolvedTheme: 'light' | 'dark';
  setTheme: (theme: Theme) => void;
  setResolvedTheme: (resolved: 'light' | 'dark') => void;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  visibleReleaseTypes: loadVisibleTypes(),
  toggleReleaseType: (type) => {
    if (type === 'album') return;
    set((state) => {
      const next = state.visibleReleaseTypes.includes(type)
        ? state.visibleReleaseTypes.filter((t) => t !== type)
        : [...state.visibleReleaseTypes, type];
      saveVisibleTypes(next);
      return { visibleReleaseTypes: next };
    });
  },
  setVisibleTypes: (types) => {
    const knownSlugs = new Set(SECTION_ORDER.map((s) => s.slug));
    const next = types.filter((t) => t !== 'album' && knownSlugs.has(t));
    saveVisibleTypes(next);
    set({ visibleReleaseTypes: next });
  },
  theme: loadTheme(),
  resolvedTheme: resolveTheme(loadTheme(), window.matchMedia(SYSTEM_QUERY).matches),
  setTheme: (theme) => {
    saveTheme(theme);
    set({ theme });
  },
  setResolvedTheme: (resolvedTheme) => set({ resolvedTheme }),
}));
