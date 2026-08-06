import { useTranslation } from 'react-i18next';

export function LiveBadge() {
  const { t } = useTranslation();
  return (
    <span className="absolute top-2 right-2 text-[10px] font-medium uppercase tracking-wider border border-white/30 text-white/70 px-1.5 py-0.5 rounded-full glass">
      {t('player.live')}
    </span>
  );
}
