import { Monitor, Sun, Moon } from 'lucide-react';
import { useSettingsStore } from '@/stores/settingsStore';
import { TOGGLEABLE_SECTIONS } from '@/lib/discography';
import { cn } from '@/lib/utils';
import type { Theme } from '@/lib/theme';
import { Checkbox } from '@/components/ui/checkbox';

const THEME_OPTIONS: Array<{ value: Theme; label: string; icon: typeof Monitor }> = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

export function SettingsPage() {
  const visibleReleaseTypes = useSettingsStore((s) => s.visibleReleaseTypes);
  const toggleReleaseType = useSettingsStore((s) => s.toggleReleaseType);
  const theme = useSettingsStore((s) => s.theme);
  const setTheme = useSettingsStore((s) => s.setTheme);

  return (
    <div className="container mx-auto px-4 py-8 max-w-2xl">
      <h1 className="text-2xl font-medium tracking-tight mb-8">Settings</h1>

      <section className="mb-10">
        <h2 className="text-lg font-medium tracking-tight mb-1">Theme</h2>
        <p className="text-sm text-muted-foreground mb-4">
          Choose how the app looks. System follows your OS setting.
        </p>
        <div className="inline-flex rounded-lg border border-border p-1 gap-1">
          {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              aria-pressed={theme === value}
              onClick={() => setTheme(value)}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors',
                theme === value
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="mb-10">
        <h2 className="text-lg font-medium tracking-tight mb-1">Discography</h2>
        <p className="text-sm text-muted-foreground mb-4">
          Choose which release types appear on artist pages. Studio albums are always shown.
        </p>
        <div className="flex flex-col gap-3">
          {TOGGLEABLE_SECTIONS.map(({ slug, label }) => (
            <label key={slug} className="flex items-center gap-3 cursor-pointer">
              <Checkbox
                id={`discography-${slug}`}
                checked={visibleReleaseTypes.includes(slug)}
                onCheckedChange={() => toggleReleaseType(slug)}
              />
              <span className="text-sm">{label}</span>
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}
