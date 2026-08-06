import { create } from 'zustand';
import type { ReleaseType } from '@music-p2p/shared';
import { SECTION_ORDER } from '@/lib/discography';

const STORAGE_KEY = 'settings:discographyTypes';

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

interface SettingsState {
  visibleReleaseTypes: ReleaseType[];
  toggleReleaseType: (type: ReleaseType) => void;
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
}));
