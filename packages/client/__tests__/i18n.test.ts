import { describe, it, expect } from 'vitest';
import { LANGUAGES, isRTL, applyDocumentDirection } from '../src/i18n';
import en from '../src/i18n/locales/en.json';
import zh from '../src/i18n/locales/zh.json';
import hi from '../src/i18n/locales/hi.json';
import es from '../src/i18n/locales/es.json';
import fr from '../src/i18n/locales/fr.json';
import ar from '../src/i18n/locales/ar.json';
import bn from '../src/i18n/locales/bn.json';
import ru from '../src/i18n/locales/ru.json';
import pt from '../src/i18n/locales/pt.json';
import ur from '../src/i18n/locales/ur.json';
import id from '../src/i18n/locales/id.json';
import de from '../src/i18n/locales/de.json';
import ja from '../src/i18n/locales/ja.json';
import sw from '../src/i18n/locales/sw.json';
import mr from '../src/i18n/locales/mr.json';
import te from '../src/i18n/locales/te.json';
import tr from '../src/i18n/locales/tr.json';
import ta from '../src/i18n/locales/ta.json';
import vi from '../src/i18n/locales/vi.json';
import ko from '../src/i18n/locales/ko.json';

describe('i18n module', () => {
  it('exposes exactly 20 languages', () => {
    expect(LANGUAGES).toHaveLength(20);
    expect(LANGUAGES[0]?.code).toBe('en');
  });

  it('marks Arabic and Urdu as RTL, others LTR', () => {
    expect(isRTL('ar')).toBe(true);
    expect(isRTL('ur')).toBe(true);
    expect(isRTL('en')).toBe(false);
    expect(isRTL('zh')).toBe(false);
  });

  it('applyDocumentDirection sets dir and lang on <html>', () => {
    applyDocumentDirection('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
    applyDocumentDirection('fr');
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('fr');
  });
});

type TranslationTree = Record<string, unknown>;

function flattenKeys(obj: TranslationTree, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    return v !== null && typeof v === 'object'
      ? flattenKeys(v as TranslationTree, key)
      : [key];
  });
}

function getValueAt(obj: TranslationTree, key: string): unknown {
  return key.split('.').reduce<unknown>((acc, k) => {
    if (acc && typeof acc === 'object') return (acc as TranslationTree)[k];
    return undefined;
  }, obj);
}

const resources: Record<string, TranslationTree> = {
  en, zh, hi, es, fr, ar, bn, ru, pt, ur, id, de, ja, sw, mr, te, tr, ta, vi, ko,
};

describe('locale parity', () => {
  it('covers every language in LANGUAGES with a resource', () => {
    for (const { code } of LANGUAGES) {
      expect(resources[code], `missing resource for ${code}`).toBeDefined();
    }
  });

  it('every locale contains at least every key present in en.json', () => {
    const enKeys = flattenKeys(en);
    for (const { code } of LANGUAGES) {
      const keys = new Set(flattenKeys(resources[code]));
      for (const key of enKeys) {
        expect(keys, `locale ${code} missing key "${key}"`).toContain(key);
        const v = getValueAt(resources[code], key);
        expect(typeof v).toBe('string');
        expect((v as string).length).toBeGreaterThan(0);
      }
    }
  });

  it('no locale is an empty placeholder anymore', () => {
    for (const { code } of LANGUAGES) {
      const locale = resources[code];
      expect(Object.keys(locale).length).toBeGreaterThan(0);
    }
  });
});
