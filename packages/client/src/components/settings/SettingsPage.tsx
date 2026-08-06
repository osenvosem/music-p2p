import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settingsStore';
import { TOGGLEABLE_SECTIONS } from '@/lib/discography';
import { Checkbox } from '@/components/ui/checkbox';

export function SettingsPage() {
  const { t } = useTranslation();
  const visibleReleaseTypes = useSettingsStore((s) => s.visibleReleaseTypes);
  const toggleReleaseType = useSettingsStore((s) => s.toggleReleaseType);

  return (
    <div className="container mx-auto px-4 py-8 max-w-2xl">
      <h1 className="text-2xl font-medium tracking-tight mb-8">Settings</h1>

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
              <span className="text-sm">{t(label)}</span>
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}
