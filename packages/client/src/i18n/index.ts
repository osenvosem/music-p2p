import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import en from './locales/en.json';
import zh from './locales/zh.json';
import hi from './locales/hi.json';
import es from './locales/es.json';
import fr from './locales/fr.json';
import ar from './locales/ar.json';
import bn from './locales/bn.json';
import ru from './locales/ru.json';
import pt from './locales/pt.json';
import ur from './locales/ur.json';
import id from './locales/id.json';
import de from './locales/de.json';
import ja from './locales/ja.json';
import sw from './locales/sw.json';
import mr from './locales/mr.json';
import te from './locales/te.json';
import tr from './locales/tr.json';
import ta from './locales/ta.json';
import vi from './locales/vi.json';
import ko from './locales/ko.json';

export const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'zh', label: '中文' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'ar', label: 'العربية' },
  { code: 'bn', label: 'বাংলা' },
  { code: 'ru', label: 'Русский' },
  { code: 'pt', label: 'Português' },
  { code: 'ur', label: 'اردو' },
  { code: 'id', label: 'Bahasa Indonesia' },
  { code: 'de', label: 'Deutsch' },
  { code: 'ja', label: '日本語' },
  { code: 'sw', label: 'Kiswahili' },
  { code: 'mr', label: 'मराठी' },
  { code: 'te', label: 'తెలుగు' },
  { code: 'tr', label: 'Türkçe' },
  { code: 'ta', label: 'தமிழ்' },
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'ko', label: '한국어' },
] as const;

const RTL_LANGUAGES = new Set(['ar', 'ur']);

export function isRTL(lng: string): boolean {
  return RTL_LANGUAGES.has(lng);
}

export function applyDocumentDirection(lng: string): void {
  const el = document.documentElement;
  el.dir = isRTL(lng) ? 'rtl' : 'ltr';
  el.lang = lng;
}

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      zh: { translation: zh },
      hi: { translation: hi },
      es: { translation: es },
      fr: { translation: fr },
      ar: { translation: ar },
      bn: { translation: bn },
      ru: { translation: ru },
      pt: { translation: pt },
      ur: { translation: ur },
      id: { translation: id },
      de: { translation: de },
      ja: { translation: ja },
      sw: { translation: sw },
      mr: { translation: mr },
      te: { translation: te },
      tr: { translation: tr },
      ta: { translation: ta },
      vi: { translation: vi },
      ko: { translation: ko },
    },
    fallbackLng: 'en',
    supportedLngs: LANGUAGES.map((l) => l.code),
    interpolation: { escapeValue: false },
    detection: {
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
      convertDetectedLanguage: (lng: string) => lng.split('-')[0] ?? 'en',
    },
  });

export default i18n;
