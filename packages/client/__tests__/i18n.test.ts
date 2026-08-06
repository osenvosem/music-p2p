import { describe, it, expect } from 'vitest';
import { LANGUAGES, isRTL, applyDocumentDirection } from '../src/i18n';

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
