import { useEffect } from 'react';
import { useSettingsStore } from '@/stores/settingsStore';
import { applyTheme, resolveTheme, subscribeToSystemChanges } from '@/lib/theme';

export function useThemeEffect(): void {
  const theme = useSettingsStore((s) => s.theme);
  const setResolvedTheme = useSettingsStore((s) => s.setResolvedTheme);

  useEffect(() => {
    const update = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const resolved = resolveTheme(theme, prefersDark);
      setResolvedTheme(resolved);
      applyTheme(resolved);
    };
    update();
    return subscribeToSystemChanges(theme, update);
  }, [theme, setResolvedTheme]);
}
