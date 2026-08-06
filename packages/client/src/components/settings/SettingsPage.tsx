import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settingsStore';
import { TOGGLEABLE_SECTIONS } from '@/lib/discography';
import { Checkbox } from '@/components/ui/checkbox';
import i18n, { LANGUAGES } from '@/i18n';

function currentLanguage(): string {
  const lng = i18n.language ?? 'en';
  return LANGUAGES.find((l) => lng.startsWith(l.code))?.code ?? 'en';
}

export function SettingsPage() {
  const { t } = useTranslation();
  const visibleReleaseTypes = useSettingsStore((s) => s.visibleReleaseTypes);
  const toggleReleaseType = useSettingsStore((s) => s.toggleReleaseType);

  return (
    <div className="container mx-auto px-4 py-8 max-w-2xl">
      <h1 className="text-2xl font-medium tracking-tight mb-8">{t('settings.title')}</h1>

      <section className="mb-10">
        <h2 className="text-lg font-medium tracking-tight mb-1">{t('settings.language')}</h2>
        <p className="text-sm text-muted-foreground mb-4">{t('settings.languageDescription')}</p>
        <select
          aria-label={t('settings.language')}
          value={currentLanguage()}
          onChange={(e) => i18n.changeLanguage(e.target.value).catch(() => {})}
          className="h-9 px-3 text-sm bg-background border border-input rounded-md text-foreground"
        >
          {LANGUAGES.map(({ code, label }) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
      </section>

      <section className="mb-10">
        <h2 className="text-lg font-medium tracking-tight mb-1">{t('settings.discography')}</h2>
        <p className="text-sm text-muted-foreground mb-4">
          {t('settings.discographyDescription')}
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
