# i18n Translations (20 Languages) + Settings Language Switcher — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Translate the music-p2p client UI into the 20 most popular languages by total speakers and add a language switcher to the Settings page.

**Architecture:** Add `i18next` + `react-i18next` + `i18next-browser-languagedetector` to the client. A new `src/i18n/index.ts` module initializes i18next with 20 statically-imported locale JSONs, browser-language detection (persisted in localStorage), English fallback, and an RTL helper. Components translate via the `useTranslation()` hook; non-React modules (`playerStore.ts`, `api/index.ts`) use the `i18n.t()` singleton. `App.tsx` sets `dir`/`lang` on `<html>` on init and on `languageChanged`.

**Tech Stack:** i18next, react-i18next, i18next-browser-languagedetector, React 19, Vite 8, Vitest 4, Zustand.

## Global Constraints

- Client package only. `packages/server` and `packages/metadata-service` are untouched.
- Metadata (artist/album/track names, formats, years) is NEVER passed through `t()`. Only UI chrome is translated.
- The brand name `Music P2P` is NOT translated.
- Server-sourced `PlayError` messages are displayed as-is (English) — out of scope.
- Every locale must contain at least every key in `en.json` (enforced by a parity test; locales MAY add extra plural keys like `_few`/`_many`).
- Install the latest published versions of the three i18n packages.
- All commands run from repo root unless a `workdir` is given.
- Each task ends with passing tests and a commit.

---

### Task 1: i18n bootstrap module + `en.json` + App wiring

**Files:**
- Modify: `packages/client/package.json`
- Modify: `packages/client/tsconfig.json`
- Create: `packages/client/src/i18n/index.ts`
- Create: `packages/client/src/i18n/locales/en.json`
- Modify: `packages/client/src/main.tsx`
- Modify: `packages/client/src/App.tsx`
- Modify: `packages/client/vitest.setup.ts`
- Test: `packages/client/__tests__/i18n.test.ts`

**Interfaces:**
- Produces:
  - `LANGUAGES: readonly { code: string; label: string }[]` (20 entries, ordered en → ko) — used by the Settings switcher (Task 7) and the parity test (Task 2).
  - `isRTL(lng: string): boolean` — true for `ar` and `ur`.
  - `applyDocumentDirection(lng: string): void` — sets `document.documentElement.dir` (`rtl`|`ltr`) and `lang`.
  - default export: initialized `i18n` instance.

- [ ] **Step 1: Install dependencies**

Run:
```bash
pnpm --filter @music-p2p/client add i18next react-i18next i18next-browser-languagedetector
```
Expected: packages added at latest versions.

- [ ] **Step 2: Enable JSON imports in tsconfig**

`packages/client/tsconfig.json` — add to `compilerOptions`:
```json
"resolveJsonModule": true
```

- [ ] **Step 3: Write the failing test**

Create `packages/client/__tests__/i18n.test.ts`:
```ts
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
```

- [ ] **Step 4: Run test to verify it fails**

Run: `pnpm --filter @music-p2p/client test -- i18n.test.ts`
Expected: FAIL — module `../src/i18n` does not exist.

- [ ] **Step 5: Create `en.json` (source of truth)**

Create `packages/client/src/i18n/locales/en.json`:
```json
{
  "nav": {
    "settings": "Settings"
  },
  "search": {
    "heroTagline": "Search and stream music from the torrent network",
    "placeholder": "Search artists, albums, songs...",
    "placeholderCompact": "Search...",
    "searching": "Searching...",
    "noResults": "No results found for \u201c{{query}}\u201d. Try a different search term.",
    "section": {
      "songs": "Songs",
      "artists": "Artists",
      "albums": "Albums"
    },
    "result": {
      "artist": "Artist"
    }
  },
  "artist": {
    "notFound": "Artist not found",
    "loadError": "Failed to load artist",
    "alsoKnownAs": "Also known as: {{names}}",
    "releases_one": "{{count}} release",
    "releases_other": "{{count}} releases",
    "discography": "Discography"
  },
  "album": {
    "notFound": "Album not found",
    "tracklist": "Tracklist",
    "noTracks": "No tracks available"
  },
  "settings": {
    "title": "Settings",
    "discography": "Discography",
    "discographyDescription": "Choose which release types appear on artist pages. Studio albums are always shown.",
    "language": "Language",
    "languageDescription": "Choose the app's display language."
  },
  "releaseType": {
    "album": "Studio albums",
    "ep": "EPs",
    "single": "Singles",
    "live": "Live albums",
    "compilation": "Compilations",
    "soundtrack": "Soundtracks",
    "demo": "Demos",
    "remix": "Remixes",
    "djmix": "DJ mixes",
    "mixtape": "Mixtapes",
    "spokenword": "Spoken word",
    "interview": "Interviews",
    "audiobook": "Audiobooks",
    "broadcast": "Broadcasts",
    "other": "Other"
  },
  "player": {
    "shuffleOn": "Shuffle on",
    "shuffleOff": "Shuffle off",
    "previous": "Previous",
    "play": "Play",
    "pause": "Pause",
    "next": "Next",
    "repeatOne": "Repeat one",
    "repeatAlbum": "Repeat album",
    "repeatOff": "Repeat off",
    "torrentStats": "Torrent stats",
    "seeders": "Seeders: {{count}}",
    "peers": "Peers: {{count}}",
    "download": "Download: {{speed}}",
    "upload": "Upload: {{speed}}",
    "live": "Live"
  },
  "error": {
    "connectServer": "Failed to connect to server",
    "playbackBlocked": "Playback blocked by browser",
    "noPeers": "Playback failed. No peers available \u2014 try again later or check network.",
    "nextTrack": "Failed to load next track.",
    "prevTrack": "Failed to load previous track."
  }
}
```
(The `\u201c`/`\u201d`/`\u2014` escapes are just for readability here — the committed file may contain the literal `“` `”` `—` characters.)

- [ ] **Step 6: Create `src/i18n/index.ts`**

```ts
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
```
Note: this file imports the other 19 locale files that do not exist yet. To keep this task self-contained, temporarily create empty `{}` placeholder files at the 19 paths (they are fully populated in Task 2). Remove nothing else.

- [ ] **Step 7: Wire i18n into app + tests**

`packages/client/src/main.tsx` — add as the first import:
```ts
import './i18n';
```

`packages/client/src/App.tsx` — add the direction effect. Replace the current file content:
```tsx
import { useEffect } from 'react';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router';
import { usePlayerStore } from './stores/playerStore';
import { TooltipProvider } from '@/components/ui/tooltip';
import i18n, { applyDocumentDirection } from './i18n';

function App() {
  const { destroy, initClient } = usePlayerStore();

  useEffect(() => {
    initClient();
    return () => {
      destroy();
    };
  }, [initClient, destroy]);

  useEffect(() => {
    applyDocumentDirection(i18n.resolvedLanguage ?? 'en');
    const handle = (lng: string) => applyDocumentDirection(lng);
    i18n.on('languageChanged', handle);
    return () => {
      i18n.off('languageChanged', handle);
    };
  }, []);

  return (
    <TooltipProvider delayDuration={0}>
      <RouterProvider router={router} />
    </TooltipProvider>
  );
}

export default App;
```

`packages/client/vitest.setup.ts` — replace with:
```ts
import '@testing-library/jest-dom';
import './src/i18n';
```

- [ ] **Step 8: Run test to verify it passes**

Run: `pnpm --filter @music-p2p/client test -- i18n.test.ts`
Expected: PASS.

- [ ] **Step 9: Run the full client suite**

Run: `pnpm --filter @music-p2p/client test`
Expected: all existing tests still PASS (App.test.tsx still sees "Music P2P", which is untranslated).

- [ ] **Step 10: Commit**

```bash
git add packages/client
git commit -m "feat(client): bootstrap i18next with 20-language resources and RTL wiring"
```

---

### Task 2: Add 19 translated locale files + parity test

**Files:**
- Create: `packages/client/src/i18n/locales/zh.json`
- Create: `packages/client/src/i18n/locales/hi.json`
- Create: `packages/client/src/i18n/locales/es.json`
- Create: `packages/client/src/i18n/locales/fr.json`
- Create: `packages/client/src/i18n/locales/ar.json`
- Create: `packages/client/src/i18n/locales/bn.json`
- Create: `packages/client/src/i18n/locales/ru.json`
- Create: `packages/client/src/i18n/locales/pt.json`
- Create: `packages/client/src/i18n/locales/ur.json`
- Create: `packages/client/src/i18n/locales/id.json`
- Create: `packages/client/src/i18n/locales/de.json`
- Create: `packages/client/src/i18n/locales/ja.json`
- Create: `packages/client/src/i18n/locales/sw.json`
- Create: `packages/client/src/i18n/locales/mr.json`
- Create: `packages/client/src/i18n/locales/te.json`
- Create: `packages/client/src/i18n/locales/tr.json`
- Create: `packages/client/src/i18n/locales/ta.json`
- Create: `packages/client/src/i18n/locales/vi.json`
- Create: `packages/client/src/i18n/locales/ko.json`
- Test: `packages/client/__tests__/i18n.test.ts` (extend)

**Interfaces:**
- Consumes: `LANGUAGES` from `src/i18n` (Task 1).
- Produces: 19 full translation resources keyed identically to `en.json`.

- [ ] **Step 1: Extend the parity test**

Append to `packages/client/__tests__/i18n.test.ts`:
```ts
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

type TranslationTree = Record<string, unknown>;

function flattenKeys(obj: TranslationTree, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    return v !== null && typeof v === 'object'
      ? flattenKeys(v as TranslationTree, key)
      : [key];
  });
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @music-p2p/client test -- i18n.test.ts`
Expected: FAIL — locales are still empty `{}` placeholders.

- [ ] **Step 3 through Step 21: Write each locale file**

Replace the `{}` placeholder in each file with the full content below. Keep the JSON structure EXACTLY parallel to `en.json` (same nesting, same leaf keys).

**zh.json** (Simplified Chinese):
```json
{
  "nav": { "settings": "设置" },
  "search": {
    "heroTagline": "从种子网络搜索并流式播放音乐",
    "placeholder": "搜索艺人、专辑、歌曲...",
    "placeholderCompact": "搜索...",
    "searching": "正在搜索...",
    "noResults": "未找到“{{query}}”的相关结果。请尝试其他搜索词。",
    "section": { "songs": "歌曲", "artists": "艺人", "albums": "专辑" },
    "result": { "artist": "艺人" }
  },
  "artist": {
    "notFound": "未找到该艺人",
    "loadError": "加载艺人失败",
    "alsoKnownAs": "又名：{{names}}",
    "releases_one": "{{count}} 张专辑",
    "releases_other": "{{count}} 张专辑",
    "discography": "作品集"
  },
  "album": { "notFound": "未找到该专辑", "tracklist": "曲目列表", "noTracks": "暂无曲目" },
  "settings": {
    "title": "设置",
    "discography": "作品分类",
    "discographyDescription": "选择在艺人页面显示的作品类型。录音室专辑始终显示。",
    "language": "语言",
    "languageDescription": "选择应用显示语言。"
  },
  "releaseType": {
    "album": "录音室专辑", "ep": "迷你专辑（EP）", "single": "单曲", "live": "现场专辑",
    "compilation": "合辑", "soundtrack": "原声带", "demo": "小样", "remix": "混音",
    "djmix": "DJ 混音", "mixtape": "混音带", "spokenword": "朗读", "interview": "访谈",
    "audiobook": "有声书", "broadcast": "广播", "other": "其他"
  },
  "player": {
    "shuffleOn": "已开启随机播放", "shuffleOff": "已关闭随机播放", "previous": "上一首",
    "play": "播放", "pause": "暂停", "next": "下一首", "repeatOne": "单曲循环",
    "repeatAlbum": "循环播放专辑", "repeatOff": "关闭循环", "torrentStats": "种子统计",
    "seeders": "做种数：{{count}}", "peers": "连接数：{{count}}",
    "download": "下载：{{speed}}", "upload": "上传：{{speed}}", "live": "现场"
  },
  "error": {
    "connectServer": "无法连接到服务器", "playbackBlocked": "浏览器阻止了播放",
    "noPeers": "播放失败。没有可用节点，请稍后重试或检查网络。",
    "nextTrack": "加载下一首失败。", "prevTrack": "加载上一首失败。"
  }
}
```

**hi.json** (Hindi):
```json
{
  "nav": { "settings": "सेटिंग्स" },
  "search": {
    "heroTagline": "टोरेंट नेटवर्क से संगीत खोजें और स्ट्रीम करें",
    "placeholder": "कलाकार, एल्बम, गाने खोजें...",
    "placeholderCompact": "खोजें...",
    "searching": "खोज रहे हैं...",
    "noResults": "\u201c{{query}}\u201d के लिए कोई परिणाम नहीं मिला। कोई दूसरा खोज शब्द आज़माएँ।",
    "section": { "songs": "गाने", "artists": "कलाकार", "albums": "एल्बम" },
    "result": { "artist": "कलाकार" }
  },
  "artist": {
    "notFound": "कलाकार नहीं मिला",
    "loadError": "कलाकार लोड करने में विफल",
    "alsoKnownAs": "इन नामों से भी जाने जाते हैं: {{names}}",
    "releases_one": "{{count}} रिलीज़",
    "releases_other": "{{count}} रिलीज़",
    "discography": "डिस्कोग्राफी"
  },
  "album": { "notFound": "एल्बम नहीं मिला", "tracklist": "ट्रैक सूची", "noTracks": "कोई ट्रैक उपलब्ध नहीं" },
  "settings": {
    "title": "सेटिंग्स",
    "discography": "डिस्कोग्राफी",
    "discographyDescription": "चुनें कि कलाकार पृष्ठों पर कौन-सी रिलीज़ श्रेणियाँ दिखाई दें। स्टूडियो एल्बम हमेशा दिखाए जाते हैं।",
    "language": "भाषा",
    "languageDescription": "ऐप की प्रदर्शन भाषा चुनें।"
  },
  "releaseType": {
    "album": "स्टूडियो एल्बम", "ep": "ईपी", "single": "सिंगल", "live": "लाइव एल्बम",
    "compilation": "संकलन", "soundtrack": "साउंडट्रैक", "demo": "डेमो", "remix": "रीमिक्स",
    "djmix": "डीजे मिक्स", "mixtape": "मिक्सटेप", "spokenword": "स्पोकन वर्ड",
    "interview": "साक्षात्कार", "audiobook": "ऑडियोबुक", "broadcast": "प्रसारण", "other": "अन्य"
  },
  "player": {
    "shuffleOn": "शफ़ल चालू", "shuffleOff": "शफ़ल बंद", "previous": "पिछला",
    "play": "चलाएँ", "pause": "रोकें", "next": "अगला", "repeatOne": "एक को दोहराएँ",
    "repeatAlbum": "एल्बम दोहराएँ", "repeatOff": "दोहराना बंद", "torrentStats": "टोरेंट आँकड़े",
    "seeders": "सीडर: {{count}}", "peers": "पीयर: {{count}}",
    "download": "डाउनलोड: {{speed}}", "upload": "अपलोड: {{speed}}", "live": "लाइव"
  },
  "error": {
    "connectServer": "सर्वर से कनेक्ट नहीं हो सका", "playbackBlocked": "ब्राउज़र ने प्लेबैक रोक दिया",
    "noPeers": "प्लेबैक विफल। कोई पीयर उपलब्ध नहीं — बाद में फिर कोशिश करें या नेटवर्क जाँचें।",
    "nextTrack": "अगला ट्रैक लोड करने में विफल।", "prevTrack": "पिछला ट्रैक लोड करने में विफल।"
  }
}
```

**es.json** (Spanish):
```json
{
  "nav": { "settings": "Ajustes" },
  "search": {
    "heroTagline": "Busca y reproduce música de la red de torrents",
    "placeholder": "Buscar artistas, álbumes, canciones...",
    "placeholderCompact": "Buscar...",
    "searching": "Buscando...",
    "noResults": "No se encontraron resultados para \u201c{{query}}\u201d. Prueba con otro término de búsqueda.",
    "section": { "songs": "Canciones", "artists": "Artistas", "albums": "Álbumes" },
    "result": { "artist": "Artista" }
  },
  "artist": {
    "notFound": "Artista no encontrado",
    "loadError": "No se pudo cargar el artista",
    "alsoKnownAs": "También conocido como: {{names}}",
    "releases_one": "{{count}} lanzamiento",
    "releases_other": "{{count}} lanzamientos",
    "discography": "Discografía"
  },
  "album": { "notFound": "Álbum no encontrado", "tracklist": "Lista de canciones", "noTracks": "No hay canciones disponibles" },
  "settings": {
    "title": "Ajustes",
    "discography": "Discografía",
    "discographyDescription": "Elige qué tipos de lanzamiento aparecen en las páginas de artista. Los álbumes de estudio siempre se muestran.",
    "language": "Idioma",
    "languageDescription": "Elige el idioma de la aplicación."
  },
  "releaseType": {
    "album": "Álbumes de estudio", "ep": "EP", "single": "Sencillos", "live": "Álbumes en vivo",
    "compilation": "Recopilatorios", "soundtrack": "Bandas sonoras", "demo": "Maquetas", "remix": "Remixes",
    "djmix": "Mezclas de DJ", "mixtape": "Mixtapes", "spokenword": "Palabra hablada",
    "interview": "Entrevistas", "audiobook": "Audiolibros", "broadcast": "Emisiones", "other": "Otros"
  },
  "player": {
    "shuffleOn": "Reproducción aleatoria activada", "shuffleOff": "Reproducción aleatoria desactivada",
    "previous": "Anterior", "play": "Reproducir", "pause": "Pausar", "next": "Siguiente",
    "repeatOne": "Repetir una", "repeatAlbum": "Repetir álbum", "repeatOff": "Repetir desactivado",
    "torrentStats": "Estadísticas del torrent", "seeders": "Seeders: {{count}}", "peers": "Peers: {{count}}",
    "download": "Descarga: {{speed}}", "upload": "Subida: {{speed}}", "live": "En vivo"
  },
  "error": {
    "connectServer": "No se pudo conectar con el servidor", "playbackBlocked": "El navegador bloqueó la reproducción",
    "noPeers": "Reproducción fallida. No hay peers disponibles; inténtalo más tarde o revisa la red.",
    "nextTrack": "No se pudo cargar la siguiente canción.", "prevTrack": "No se pudo cargar la canción anterior."
  }
}
```

**fr.json** (French):
```json
{
  "nav": { "settings": "Paramètres" },
  "search": {
    "heroTagline": "Recherchez et diffusez de la musique depuis le réseau torrent",
    "placeholder": "Rechercher artistes, albums, chansons...",
    "placeholderCompact": "Rechercher...",
    "searching": "Recherche en cours...",
    "noResults": "Aucun résultat pour \u201c{{query}}\u201d. Essayez un autre terme de recherche.",
    "section": { "songs": "Chansons", "artists": "Artistes", "albums": "Albums" },
    "result": { "artist": "Artiste" }
  },
  "artist": {
    "notFound": "Artiste introuvable",
    "loadError": "Impossible de charger l'artiste",
    "alsoKnownAs": "Également connu sous le nom : {{names}}",
    "releases_one": "{{count}} sortie",
    "releases_other": "{{count}} sorties",
    "discography": "Discographie"
  },
  "album": { "notFound": "Album introuvable", "tracklist": "Liste des pistes", "noTracks": "Aucune piste disponible" },
  "settings": {
    "title": "Paramètres",
    "discography": "Discographie",
    "discographyDescription": "Choisissez quels types de sorties apparaissent sur les pages d'artiste. Les albums studio sont toujours affichés.",
    "language": "Langue",
    "languageDescription": "Choisissez la langue d'affichage de l'application."
  },
  "releaseType": {
    "album": "Albums studio", "ep": "EP", "single": "Singles", "live": "Albums live",
    "compilation": "Compilations", "soundtrack": "Bandes originales", "demo": "Démos", "remix": "Remixes",
    "djmix": "Mix DJ", "mixtape": "Mixtapes", "spokenword": "Textes parlés",
    "interview": "Interviews", "audiobook": "Livres audio", "broadcast": "Émissions", "other": "Autres"
  },
  "player": {
    "shuffleOn": "Lecture aléatoire activée", "shuffleOff": "Lecture aléatoire désactivée",
    "previous": "Précédent", "play": "Lire", "pause": "Pause", "next": "Suivant",
    "repeatOne": "Répéter la piste", "repeatAlbum": "Répéter l'album", "repeatOff": "Répétition désactivée",
    "torrentStats": "Statistiques du torrent", "seeders": "Seeders : {{count}}", "peers": "Peers : {{count}}",
    "download": "Téléchargement : {{speed}}", "upload": "Envoi : {{speed}}", "live": "En direct"
  },
  "error": {
    "connectServer": "Impossible de se connecter au serveur", "playbackBlocked": "Lecture bloquée par le navigateur",
    "noPeers": "Échec de la lecture. Aucun peer disponible — réessayez plus tard ou vérifiez le réseau.",
    "nextTrack": "Impossible de charger la piste suivante.", "prevTrack": "Impossible de charger la piste précédente."
  }
}
```

**ar.json** (Arabic, RTL):
```json
{
  "nav": { "settings": "الإعدادات" },
  "search": {
    "heroTagline": "ابحث عن الموسيقى وشغّلها من شبكة التورنت",
    "placeholder": "ابحث عن فنانين وألبومات وأغانٍ...",
    "placeholderCompact": "بحث...",
    "searching": "جارٍ البحث...",
    "noResults": "لا توجد نتائج لـ \u201c{{query}}\u201d. جرّب كلمة بحث مختلفة.",
    "section": { "songs": "الأغاني", "artists": "الفنانين", "albums": "الألبومات" },
    "result": { "artist": "فنان" }
  },
  "artist": {
    "notFound": "لم يتم العثور على الفنان",
    "loadError": "فشل تحميل الفنان",
    "alsoKnownAs": "يُعرف أيضًا باسم: {{names}}",
    "releases_one": "إصدار واحد",
    "releases_other": "{{count}} إصدارات",
    "discography": "الأعمال الفنية"
  },
  "album": { "notFound": "لم يتم العثور على الألبوم", "tracklist": "قائمة الأغاني", "noTracks": "لا توجد أغانٍ متاحة" },
  "settings": {
    "title": "الإعدادات",
    "discography": "الأعمال الفنية",
    "discographyDescription": "اختر أنواع الإصدارات التي تظهر في صفحات الفنانين. تظهر دائمًا ألبومات الاستوديو.",
    "language": "اللغة",
    "languageDescription": "اختر لغة عرض التطبيق."
  },
  "releaseType": {
    "album": "ألبومات الاستوديو", "ep": "أسطوانات EP", "single": "الأغاني المنفردة", "live": "الألبومات الحية",
    "compilation": "المجموعات", "soundtrack": "الموسيقى التصويرية", "demo": "الأعمال التجريبية", "remix": "الريمكسات",
    "djmix": "مكسات الدي جي", "mixtape": "الميكستاب", "spokenword": "الكلام المنطوق",
    "interview": "المقابلات", "audiobook": "الكتب الصوتية", "broadcast": "البث", "other": "أخرى"
  },
  "player": {
    "shuffleOn": "تشغيل عشوائي مفعّل", "shuffleOff": "تشغيل عشوائي معطّل", "previous": "السابق",
    "play": "تشغيل", "pause": "إيقاف مؤقت", "next": "التالي", "repeatOne": "تكرار الأغنية",
    "repeatAlbum": "تكرار الألبوم", "repeatOff": "إيقاف التكرار", "torrentStats": "إحصائيات التورنت",
    "seeders": "الباذرون: {{count}}", "peers": "الأقران: {{count}}",
    "download": "التنزيل: {{speed}}", "upload": "الرفع: {{speed}}", "live": "مباشر"
  },
  "error": {
    "connectServer": "فشل الاتصال بالخادم", "playbackBlocked": "حظر المتصفح التشغيل",
    "noPeers": "فشل التشغيل. لا يتوفر أقران — حاول مرة أخرى لاحقًا أو تحقق من الشبكة.",
    "nextTrack": "فشل تحميل الأغنية التالية.", "prevTrack": "فشل تحميل الأغنية السابقة."
  }
}
```

**bn.json** (Bengali):
```json
{
  "nav": { "settings": "সেটিংস" },
  "search": {
    "heroTagline": "টরেন্ট নেটওয়ার্ক থেকে সঙ্গীত খুঁজুন ও স্ট্রিম করুন",
    "placeholder": "শিল্পী, অ্যালবাম, গান খুঁজুন...",
    "placeholderCompact": "খুঁজুন...",
    "searching": "খোঁজা হচ্ছে...",
    "noResults": "\u201c{{query}}\u201d এর জন্য কোনো ফলাফল পাওয়া যায়নি। ভিন্ন শব্দ দিয়ে আবার চেষ্টা করুন।",
    "section": { "songs": "গান", "artists": "শিল্পী", "albums": "অ্যালবাম" },
    "result": { "artist": "শিল্পী" }
  },
  "artist": {
    "notFound": "শিল্পী পাওয়া যায়নি",
    "loadError": "শিল্পী লোড করতে ব্যর্থ",
    "alsoKnownAs": "অন্য নামেও পরিচিত: {{names}}",
    "releases_one": "{{count}}টি রিলিজ",
    "releases_other": "{{count}}টি রিলিজ",
    "discography": "ডিস্কোগ্রাফি"
  },
  "album": { "notFound": "অ্যালবাম পাওয়া যায়নি", "tracklist": "ট্র্যাকের তালিকা", "noTracks": "কোনো ট্র্যাক নেই" },
  "settings": {
    "title": "সেটিংস",
    "discography": "ডিস্কোগ্রাফি",
    "discographyDescription": "শিল্পী পৃষ্ঠায় কোন ধরনের রিলিজ দেখানো হবে তা বেছে নিন। স্টুডিও অ্যালবাম সবসময় দেখানো হয়।",
    "language": "ভাষা",
    "languageDescription": "অ্যাপের প্রদর্শন ভাষা বেছে নিন।"
  },
  "releaseType": {
    "album": "স্টুডিও অ্যালবাম", "ep": "ইপি", "single": "সিঙ্গেল", "live": "লাইভ অ্যালবাম",
    "compilation": "সংকলন", "soundtrack": "সাউন্ডট্র্যাক", "demo": "ডেমো", "remix": "রিমিক্স",
    "djmix": "ডিজে মিক্স", "mixtape": "মিক্সটেপ", "spokenword": "স্পোকেন ওয়ার্ড",
    "interview": "সাক্ষাৎকার", "audiobook": "অডিওবুক", "broadcast": "সম্প্রচার", "other": "অন্যান্য"
  },
  "player": {
    "shuffleOn": "শাফল চালু", "shuffleOff": "শাফল বন্ধ", "previous": "আগেরটি",
    "play": "চালান", "pause": "বিরতি", "next": "পরেরটি", "repeatOne": "একটি বারবার চালান",
    "repeatAlbum": "অ্যালবাম বারবার চালান", "repeatOff": "বারবার চালানো বন্ধ", "torrentStats": "টরেন্ট পরিসংখ্যান",
    "seeders": "সিডার: {{count}}", "peers": "পিয়ার: {{count}}",
    "download": "ডাউনলোড: {{speed}}", "upload": "আপলোড: {{speed}}", "live": "লাইভ"
  },
  "error": {
    "connectServer": "সার্ভারের সাথে সংযোগ করা যায়নি", "playbackBlocked": "ব্রাউজার প্লেব্যাক ব্লক করেছে",
    "noPeers": "প্লেব্যাক ব্যর্থ। কোনো পিয়ার নেই — পরে আবার চেষ্টা করুন বা নেটওয়ার্ক পরীক্ষা করুন।",
    "nextTrack": "পরবর্তী ট্র্যাক লোড করতে ব্যর্থ।", "prevTrack": "পূর্ববর্তী ট্র্যাক লোড করতে ব্যর্থ।"
  }
}
```

**ru.json** (Russian — includes `_few`/`_many` plural forms):
```json
{
  "nav": { "settings": "Настройки" },
  "search": {
    "heroTagline": "Ищите и стримите музыку из торрент-сети",
    "placeholder": "Поиск исполнителей, альбомов, песен...",
    "placeholderCompact": "Поиск...",
    "searching": "Поиск...",
    "noResults": "По запросу \u201c{{query}}\u201d ничего не найдено. Попробуйте другой поисковый запрос.",
    "section": { "songs": "Песни", "artists": "Исполнители", "albums": "Альбомы" },
    "result": { "artist": "Исполнитель" }
  },
  "artist": {
    "notFound": "Исполнитель не найден",
    "loadError": "Не удалось загрузить исполнителя",
    "alsoKnownAs": "Также известен как: {{names}}",
    "releases_one": "{{count}} релиз",
    "releases_few": "{{count}} релиза",
    "releases_many": "{{count}} релизов",
    "releases_other": "{{count}} релизов",
    "discography": "Дискография"
  },
  "album": { "notFound": "Альбом не найден", "tracklist": "Список треков", "noTracks": "Треки недоступны" },
  "settings": {
    "title": "Настройки",
    "discography": "Дискография",
    "discographyDescription": "Выберите, какие типы релизов показывать на страницах исполнителей. Студийные альбомы показываются всегда.",
    "language": "Язык",
    "languageDescription": "Выберите язык интерфейса приложения."
  },
  "releaseType": {
    "album": "Студийные альбомы", "ep": "EP", "single": "Синглы", "live": "Концертные альбомы",
    "compilation": "Сборники", "soundtrack": "Саундтреки", "demo": "Демо", "remix": "Ремиксы",
    "djmix": "Диджей-миксы", "mixtape": "Микстейпы", "spokenword": "Разговорный жанр",
    "interview": "Интервью", "audiobook": "Аудиокниги", "broadcast": "Радиопередачи", "other": "Другое"
  },
  "player": {
    "shuffleOn": "Перемешать включено", "shuffleOff": "Перемешать выключено", "previous": "Предыдущий",
    "play": "Воспроизвести", "pause": "Пауза", "next": "Следующий", "repeatOne": "Повтор трека",
    "repeatAlbum": "Повтор альбома", "repeatOff": "Повтор выключен", "torrentStats": "Статистика торрента",
    "seeders": "Сиды: {{count}}", "peers": "Пиры: {{count}}",
    "download": "Загрузка: {{speed}}", "upload": "Отдача: {{speed}}", "live": "Концертная запись"
  },
  "error": {
    "connectServer": "Не удалось подключиться к серверу", "playbackBlocked": "Браузер заблокировал воспроизведение",
    "noPeers": "Не удалось воспроизвести. Нет доступных пиров — попробуйте позже или проверьте сеть.",
    "nextTrack": "Не удалось загрузить следующий трек.", "prevTrack": "Не удалось загрузить предыдущий трек."
  }
}
```

**pt.json** (Portuguese):
```json
{
  "nav": { "settings": "Configurações" },
  "search": {
    "heroTagline": "Pesquise e transmita música da rede de torrents",
    "placeholder": "Pesquisar artistas, álbuns, músicas...",
    "placeholderCompact": "Pesquisar...",
    "searching": "Pesquisando...",
    "noResults": "Nenhum resultado encontrado para \u201c{{query}}\u201d. Tente outro termo de pesquisa.",
    "section": { "songs": "Músicas", "artists": "Artistas", "albums": "Álbuns" },
    "result": { "artist": "Artista" }
  },
  "artist": {
    "notFound": "Artista não encontrado",
    "loadError": "Falha ao carregar o artista",
    "alsoKnownAs": "Também conhecido como: {{names}}",
    "releases_one": "{{count}} lançamento",
    "releases_other": "{{count}} lançamentos",
    "discography": "Discografia"
  },
  "album": { "notFound": "Álbum não encontrado", "tracklist": "Lista de faixas", "noTracks": "Nenhuma faixa disponível" },
  "settings": {
    "title": "Configurações",
    "discography": "Discografia",
    "discographyDescription": "Escolha quais tipos de lançamento aparecem nas páginas dos artistas. Álbuns de estúdio são sempre exibidos.",
    "language": "Idioma",
    "languageDescription": "Escolha o idioma de exibição do aplicativo."
  },
  "releaseType": {
    "album": "Álbuns de estúdio", "ep": "EPs", "single": "Singles", "live": "Álbuns ao vivo",
    "compilation": "Coletâneas", "soundtrack": "Trilhas sonoras", "demo": "Demos", "remix": "Remixes",
    "djmix": "Mix de DJ", "mixtape": "Mixtapes", "spokenword": "Palavra falada",
    "interview": "Entrevistas", "audiobook": "Audiolivros", "broadcast": "Transmissões", "other": "Outros"
  },
  "player": {
    "shuffleOn": "Aleatório ativado", "shuffleOff": "Aleatório desativado", "previous": "Anterior",
    "play": "Reproduzir", "pause": "Pausar", "next": "Próxima", "repeatOne": "Repetir uma",
    "repeatAlbum": "Repetir álbum", "repeatOff": "Repetição desativada", "torrentStats": "Estatísticas do torrent",
    "seeders": "Seeders: {{count}}", "peers": "Peers: {{count}}",
    "download": "Download: {{speed}}", "upload": "Upload: {{speed}}", "live": "Ao vivo"
  },
  "error": {
    "connectServer": "Falha ao conectar ao servidor", "playbackBlocked": "Reprodução bloqueada pelo navegador",
    "noPeers": "Falha na reprodução. Nenhum peer disponível — tente novamente mais tarde ou verifique a rede.",
    "nextTrack": "Falha ao carregar a próxima faixa.", "prevTrack": "Falha ao carregar a faixa anterior."
  }
}
```

**ur.json** (Urdu, RTL):
```json
{
  "nav": { "settings": "ترتیبات" },
  "search": {
    "heroTagline": "ٹورنٹ نیٹ ورک سے موسیقی تلاش کریں اور اسٹریم کریں",
    "placeholder": "فنکار، البم، گانے تلاش کریں...",
    "placeholderCompact": "تلاش کریں...",
    "searching": "تلاش جاری ہے...",
    "noResults": "\u201c{{query}}\u201d کے لیے کوئی نتیجہ نہیں ملا۔ کوئی اور تلاش کا لفظ آزمائیں۔",
    "section": { "songs": "گانے", "artists": "فنکار", "albums": "البمز" },
    "result": { "artist": "فنکار" }
  },
  "artist": {
    "notFound": "فنکار نہیں ملا",
    "loadError": "فنکار لوڈ کرنے میں ناکامی",
    "alsoKnownAs": "ان ناموں سے بھی جانے جاتے ہیں: {{names}}",
    "releases_one": "{{count}} ریلیز",
    "releases_other": "{{count}} ریلیزیں",
    "discography": "ڈسکوگرافی"
  },
  "album": { "notFound": "البم نہیں ملا", "tracklist": "ٹریک کی فہرست", "noTracks": "کوئی ٹریک دستیاب نہیں" },
  "settings": {
    "title": "ترتیبات",
    "discography": "ڈسکوگرافی",
    "discographyDescription": "منتخب کریں کہ فنکاروں کے صفحات پر کون سی ریلیز اقسام ظاہر ہوں۔ اسٹوڈیو البمز ہمیشہ دکھائے جاتے ہیں۔",
    "language": "زبان",
    "languageDescription": "ایپ کی نمائشی زبان منتخب کریں۔"
  },
  "releaseType": {
    "album": "اسٹوڈیو البمز", "ep": "ای پی", "single": "سنگلز", "live": "لائیو البمز",
    "compilation": "مجموعے", "soundtrack": "ساؤنڈ ٹریک", "demo": "ڈیمو", "remix": "ریمکس",
    "djmix": "ڈی جے مکس", "mixtape": "مکس ٹیپ", "spokenword": "گفتاری ادب",
    "interview": "انٹرویوز", "audiobook": "آڈیو بکس", "broadcast": "نشریات", "other": "دیگر"
  },
  "player": {
    "shuffleOn": "شفل آن", "shuffleOff": "شفل آف", "previous": "پچھلا",
    "play": "چلائیں", "pause": "توقف", "next": "اگلا", "repeatOne": "ایک دہرائیں",
    "repeatAlbum": "البم دہرائیں", "repeatOff": "دہرانا بند", "torrentStats": "ٹورنٹ کے اعداد و شمار",
    "seeders": "سیڈرز: {{count}}", "peers": "پیرز: {{count}}",
    "download": "ڈاؤن لوڈ: {{speed}}", "upload": "اپ لوڈ: {{speed}}", "live": "لائیو"
  },
  "error": {
    "connectServer": "سرور سے رابطہ نہیں ہو سکا", "playbackBlocked": "براؤزر نے پلے بیک روک دیا",
    "noPeers": "پلے بیک ناکام۔ کوئی پیر دستیاب نہیں — بعد میں دوبارہ کوشش کریں یا نیٹ ورک چیک کریں۔",
    "nextTrack": "اگلا ٹریک لوڈ کرنے میں ناکامی۔", "prevTrack": "پچھلا ٹریک لوڈ کرنے میں ناکامی۔"
  }
}
```

**id.json** (Indonesian):
```json
{
  "nav": { "settings": "Pengaturan" },
  "search": {
    "heroTagline": "Cari dan streaming musik dari jaringan torrent",
    "placeholder": "Cari artis, album, lagu...",
    "placeholderCompact": "Cari...",
    "searching": "Mencari...",
    "noResults": "Tidak ada hasil untuk \u201c{{query}}\u201d. Coba kata kunci lain.",
    "section": { "songs": "Lagu", "artists": "Artis", "albums": "Album" },
    "result": { "artist": "Artis" }
  },
  "artist": {
    "notFound": "Artis tidak ditemukan",
    "loadError": "Gagal memuat artis",
    "alsoKnownAs": "Juga dikenal sebagai: {{names}}",
    "releases_one": "{{count}} rilis",
    "releases_other": "{{count}} rilis",
    "discography": "Diskografi"
  },
  "album": { "notFound": "Album tidak ditemukan", "tracklist": "Daftar lagu", "noTracks": "Tidak ada lagu tersedia" },
  "settings": {
    "title": "Pengaturan",
    "discography": "Diskografi",
    "discographyDescription": "Pilih jenis rilis yang muncul di halaman artis. Album studio selalu ditampilkan.",
    "language": "Bahasa",
    "languageDescription": "Pilih bahasa tampilan aplikasi."
  },
  "releaseType": {
    "album": "Album studio", "ep": "EP", "single": "Singel", "live": "Album live",
    "compilation": "Kompilasi", "soundtrack": "Soundtrack", "demo": "Demo", "remix": "Remix",
    "djmix": "Campuran DJ", "mixtape": "Mixtape", "spokenword": "Spoken word",
    "interview": "Wawancara", "audiobook": "Buku audio", "broadcast": "Siaran", "other": "Lainnya"
  },
  "player": {
    "shuffleOn": "Acak aktif", "shuffleOff": "Acak nonaktif", "previous": "Sebelumnya",
    "play": "Putar", "pause": "Jeda", "next": "Berikutnya", "repeatOne": "Ulangi satu",
    "repeatAlbum": "Ulangi album", "repeatOff": "Ulangi nonaktif", "torrentStats": "Statistik torrent",
    "seeders": "Seeder: {{count}}", "peers": "Peer: {{count}}",
    "download": "Unduhan: {{speed}}", "upload": "Unggahan: {{speed}}", "live": "Langsung"
  },
  "error": {
    "connectServer": "Gagal terhubung ke server", "playbackBlocked": "Pemutaran diblokir oleh browser",
    "noPeers": "Pemutaran gagal. Tidak ada peer tersedia — coba lagi nanti atau periksa jaringan.",
    "nextTrack": "Gagal memuat lagu berikutnya.", "prevTrack": "Gagal memuat lagu sebelumnya."
  }
}
```

**de.json** (German):
```json
{
  "nav": { "settings": "Einstellungen" },
  "search": {
    "heroTagline": "Musik im Torrent-Netzwerk suchen und streamen",
    "placeholder": "Künstler, Alben, Songs suchen...",
    "placeholderCompact": "Suchen...",
    "searching": "Suche läuft...",
    "noResults": "Keine Ergebnisse für \u201e{{query}}\u201c gefunden. Versuchen Sie einen anderen Suchbegriff.",
    "section": { "songs": "Songs", "artists": "Künstler", "albums": "Alben" },
    "result": { "artist": "Künstler" }
  },
  "artist": {
    "notFound": "Künstler nicht gefunden",
    "loadError": "Künstler konnte nicht geladen werden",
    "alsoKnownAs": "Auch bekannt als: {{names}}",
    "releases_one": "{{count}} Veröffentlichung",
    "releases_other": "{{count}} Veröffentlichungen",
    "discography": "Diskografie"
  },
  "album": { "notFound": "Album nicht gefunden", "tracklist": "Titelliste", "noTracks": "Keine Titel verfügbar" },
  "settings": {
    "title": "Einstellungen",
    "discography": "Diskografie",
    "discographyDescription": "Wählen Sie, welche Veröffentlichungstypen auf Künstlerseiten erscheinen. Studioalben werden immer angezeigt.",
    "language": "Sprache",
    "languageDescription": "Wählen Sie die Anzeigesprache der App."
  },
  "releaseType": {
    "album": "Studioalben", "ep": "EPs", "single": "Singles", "live": "Live-Alben",
    "compilation": "Kompilationen", "soundtrack": "Soundtracks", "demo": "Demos", "remix": "Remixe",
    "djmix": "DJ-Mixe", "mixtape": "Mixtapes", "spokenword": "Spoken Word",
    "interview": "Interviews", "audiobook": "Hörbücher", "broadcast": "Sendungen", "other": "Sonstiges"
  },
  "player": {
    "shuffleOn": "Zufallswiedergabe an", "shuffleOff": "Zufallswiedergabe aus", "previous": "Zurück",
    "play": "Abspielen", "pause": "Pause", "next": "Weiter", "repeatOne": "Einzelwiederholung",
    "repeatAlbum": "Album wiederholen", "repeatOff": "Wiederholung aus", "torrentStats": "Torrent-Statistiken",
    "seeders": "Seeder: {{count}}", "peers": "Peers: {{count}}",
    "download": "Download: {{speed}}", "upload": "Upload: {{speed}}", "live": "Live"
  },
  "error": {
    "connectServer": "Verbindung zum Server fehlgeschlagen", "playbackBlocked": "Wiedergabe vom Browser blockiert",
    "noPeers": "Wiedergabe fehlgeschlagen. Keine Peers verfügbar — versuchen Sie es später erneut oder prüfen Sie das Netzwerk.",
    "nextTrack": "Nächster Titel konnte nicht geladen werden.", "prevTrack": "Vorheriger Titel konnte nicht geladen werden."
  }
}
```

**ja.json** (Japanese):
```json
{
  "nav": { "settings": "設定" },
  "search": {
    "heroTagline": "トレントネットワークから音楽を検索・ストリーミング",
    "placeholder": "アーティスト、アルバム、曲を検索...",
    "placeholderCompact": "検索...",
    "searching": "検索中...",
    "noResults": "「{{query}}」に一致する結果は見つかりませんでした。別の検索語をお試しください。",
    "section": { "songs": "曲", "artists": "アーティスト", "albums": "アルバム" },
    "result": { "artist": "アーティスト" }
  },
  "artist": {
    "notFound": "アーティストが見つかりません",
    "loadError": "アーティストの読み込みに失敗しました",
    "alsoKnownAs": "別名：{{names}}",
    "releases_one": "{{count}} 作品",
    "releases_other": "{{count}} 作品",
    "discography": "ディスコグラフィー"
  },
  "album": { "notFound": "アルバムが見つかりません", "tracklist": "トラックリスト", "noTracks": "トラックがありません" },
  "settings": {
    "title": "設定",
    "discography": "ディスコグラフィー",
    "discographyDescription": "アーティストページに表示するリリースタイプを選択します。スタジオアルバムは常に表示されます。",
    "language": "言語",
    "languageDescription": "アプリの表示言語を選択します。"
  },
  "releaseType": {
    "album": "スタジオアルバム", "ep": "EP", "single": "シングル", "live": "ライブアルバム",
    "compilation": "コンピレーション", "soundtrack": "サウンドトラック", "demo": "デモ", "remix": "リミックス",
    "djmix": "DJミックス", "mixtape": "ミックステープ", "spokenword": "スポークンワード",
    "interview": "インタビュー", "audiobook": "オーディオブック", "broadcast": "放送", "other": "その他"
  },
  "player": {
    "shuffleOn": "シャッフルオン", "shuffleOff": "シャッフルオフ", "previous": "前へ",
    "play": "再生", "pause": "一時停止", "next": "次へ", "repeatOne": "曲をリピート",
    "repeatAlbum": "アルバムをリピート", "repeatOff": "リピートオフ", "torrentStats": "トレント統計",
    "seeders": "シーダー：{{count}}", "peers": "ピア：{{count}}",
    "download": "ダウンロード：{{speed}}", "upload": "アップロード：{{speed}}", "live": "ライブ"
  },
  "error": {
    "connectServer": "サーバーに接続できませんでした", "playbackBlocked": "ブラウザが再生をブロックしました",
    "noPeers": "再生に失敗しました。利用可能なピアがありません — 後でもう一度お試しいただくか、ネットワークをご確認ください。",
    "nextTrack": "次の曲を読み込めませんでした。", "prevTrack": "前の曲を読み込めませんでした。"
  }
}
```

**sw.json** (Swahili):
```json
{
  "nav": { "settings": "Mipangilio" },
  "search": {
    "heroTagline": "Tafuta na usikilize muziki kutoka kwenye mtandao wa torrent",
    "placeholder": "Tafuta wasanii, albamu, nyimbo...",
    "placeholderCompact": "Tafuta...",
    "searching": "Inatafuta...",
    "noResults": "Hakuna matokeo kwa \u201c{{query}}\u201d. Jaribu neno jingine la utafutaji.",
    "section": { "songs": "Nyimbo", "artists": "Wasanii", "albums": "Albamu" },
    "result": { "artist": "Msanii" }
  },
  "artist": {
    "notFound": "Msanii hajapatikana",
    "loadError": "Imeshindwa kupakia msanii",
    "alsoKnownAs": "Anajulikana pia kama: {{names}}",
    "releases_one": "toleo {{count}}",
    "releases_other": "matoleo {{count}}",
    "discography": "Diskografia"
  },
  "album": { "notFound": "Albamu haijapatikana", "tracklist": "Orodha ya nyimbo", "noTracks": "Hakuna nyimbo zinazopatikana" },
  "settings": {
    "title": "Mipangilio",
    "discography": "Diskografia",
    "discographyDescription": "Chagua ni aina gani za matoleo zinazoonekana kwenye kurasa za wasanii. Albamu za studio huonyeshwa kila wakati.",
    "language": "Lugha",
    "languageDescription": "Chagua lugha ya maonyesho ya programu."
  },
  "releaseType": {
    "album": "Albamu za studio", "ep": "EP", "single": "Single", "live": "Albamu za moja kwa moja",
    "compilation": "Kompilesheni", "soundtrack": "Sauti za filamu", "demo": "Demo", "remix": "Remix",
    "djmix": "Mchanganyiko wa DJ", "mixtape": "Mixtape", "spokenword": "Neno linalozungumzwa",
    "interview": "Mahojiano", "audiobook": "Vitabu vya sauti", "broadcast": "Matangazo", "other": "Nyingine"
  },
  "player": {
    "shuffleOn": "Shuffle imewashwa", "shuffleOff": "Shuffle imezimwa", "previous": "Iliyopita",
    "play": "Cheza", "pause": "Sitisha", "next": "Inayofuata", "repeatOne": "Rudia moja",
    "repeatAlbum": "Rudia albamu", "repeatOff": "Rudia imezimwa", "torrentStats": "Takwimu za torrent",
    "seeders": "Wasambazaji: {{count}}", "peers": "Wapeers: {{count}}",
    "download": "Pakua: {{speed}}", "upload": "Pakia: {{speed}}", "live": "Moja kwa moja"
  },
  "error": {
    "connectServer": "Imeshindwa kuunganisha na seva", "playbackBlocked": "Kicheza kimezuiwa na kivinjari",
    "noPeers": "Uchezaji umeshindwa. Hakuna wapeers wanaopatikana — jaribu tena baadaye au angalia mtandao.",
    "nextTrack": "Imeshindwa kupakia wimbo unaofuata.", "prevTrack": "Imeshindwa kupakia wimbo uliopita."
  }
}
```

**mr.json** (Marathi):
```json
{
  "nav": { "settings": "सेटिंग्ज" },
  "search": {
    "heroTagline": "टोरेंट नेटवर्कवरून संगीत शोधा आणि स्ट्रीम करा",
    "placeholder": "कलाकार, अल्बम, गाणी शोधा...",
    "placeholderCompact": "शोधा...",
    "searching": "शोधत आहोत...",
    "noResults": "\u201c{{query}}\u201d साठी कोणतेही परिणाम आढळले नाहीत. वेगळा शोध शब्द वापरून पहा.",
    "section": { "songs": "गाणी", "artists": "कलाकार", "albums": "अल्बम" },
    "result": { "artist": "कलाकार" }
  },
  "artist": {
    "notFound": "कलाकार आढळला नाही",
    "loadError": "कलाकार लोड करण्यात अयशस्वी",
    "alsoKnownAs": "या नावांनीही ओळखले जातात: {{names}}",
    "releases_one": "{{count}} प्रकाशन",
    "releases_other": "{{count}} प्रकाशने",
    "discography": "डिस्कोग्राफी"
  },
  "album": { "notFound": "अल्बम आढळला नाही", "tracklist": "ट्रॅकची यादी", "noTracks": "कोणतेही ट्रॅक उपलब्ध नाहीत" },
  "settings": {
    "title": "सेटिंग्ज",
    "discography": "डिस्कोग्राफी",
    "discographyDescription": "कलाकारांच्या पृष्ठांवर कोणत्या प्रकारची प्रकाशने दिसतात ते निवडा. स्टुडिओ अल्बम नेहमी दाखवले जातात.",
    "language": "भाषा",
    "languageDescription": "अ‍ॅपची प्रदर्शन भाषा निवडा."
  },
  "releaseType": {
    "album": "स्टुडिओ अल्बम", "ep": "ईपी", "single": "सिंगल्स", "live": "लाइव्ह अल्बम",
    "compilation": "संकलन", "soundtrack": "साउंडट्रॅक", "demo": "डेमो", "remix": "रीमिक्स",
    "djmix": "डीजे मिक्स", "mixtape": "मिक्सटेप", "spokenword": "स्पोकन वर्ड",
    "interview": "मुलाखती", "audiobook": "ऑडिओबुक", "broadcast": "प्रसारण", "other": "इतर"
  },
  "player": {
    "shuffleOn": "शफल चालू", "shuffleOff": "शफल बंद", "previous": "मागील",
    "play": "प्ले करा", "pause": "थांबवा", "next": "पुढील", "repeatOne": "एक पुन्हा चालवा",
    "repeatAlbum": "अल्बम पुन्हा चालवा", "repeatOff": "पुन्हा चालवणे बंद", "torrentStats": "टोरेंट आकडेवारी",
    "seeders": "सीडर: {{count}}", "peers": "पीअर्स: {{count}}",
    "download": "डाउनलोड: {{speed}}", "upload": "अपलोड: {{speed}}", "live": "लाइव्ह"
  },
  "error": {
    "connectServer": "सर्व्हरशी कनेक्ट करण्यात अयशस्वी", "playbackBlocked": "ब्राउझरने प्लेबॅक अवरोधित केला",
    "noPeers": "प्लेबॅक अयशस्वी. कोणतेही पीअर्स उपलब्ध नाहीत — नंतर पुन्हा प्रयत्न करा किंवा नेटवर्क तपासा.",
    "nextTrack": "पुढील ट्रॅक लोड करण्यात अयशस्वी.", "prevTrack": "मागील ट्रॅक लोड करण्यात अयशस्वी."
  }
}
```

**te.json** (Telugu):
```json
{
  "nav": { "settings": "సెట్టింగ్లు" },
  "search": {
    "heroTagline": "టొరెంట్ నెట్‌వర్క్ నుండి సంగీతాన్ని వెతకండి మరియు స్ట్రీమ్ చేయండి",
    "placeholder": "కళాకారులు, ఆల్బమ్లు, పాటలు వెతకండి...",
    "placeholderCompact": "వెతకండి...",
    "searching": "వెతుకుతోంది...",
    "noResults": "\u201c{{query}}\u201d కోసం ఫలితాలు లేవు. వేరే శోధన పదాన్ని ప్రయత్నించండి.",
    "section": { "songs": "పాటలు", "artists": "కళాకారులు", "albums": "ఆల్బమ్లు" },
    "result": { "artist": "కళాకారుడు" }
  },
  "artist": {
    "notFound": "కళాకారుడు కనుగొనబడలేదు",
    "loadError": "కళాకారుడిని లోడ్ చేయడంలో విఫలమైంది",
    "alsoKnownAs": "ఈ పేర్లతో కూడా ప్రసిద్ధి: {{names}}",
    "releases_one": "{{count}} విడుదల",
    "releases_other": "{{count}} విడుదలలు",
    "discography": "డిస్కోగ్రఫీ"
  },
  "album": { "notFound": "ఆల్బమ్ కనుగొనబడలేదు", "tracklist": "ట్రాక్ల జాబితా", "noTracks": "ట్రాక్లు అందుబాటులో లేవు" },
  "settings": {
    "title": "సెట్టింగ్లు",
    "discography": "డిస్కోగ్రఫీ",
    "discographyDescription": "కళాకారుల పేజీలలో ఏ విడుదల రకాలు కనిపించాలో ఎంచుకోండి. స్టూడియో ఆల్బమ్లు ఎల్లప్పుడూ చూపబడతాయి.",
    "language": "భాష",
    "languageDescription": "యాప్ ప్రదర్శన భాషను ఎంచుకోండి."
  },
  "releaseType": {
    "album": "స్టూడియో ఆల్బమ్లు", "ep": "ఈపీలు", "single": "సింగిల్స్", "live": "లైవ్ ఆల్బమ్లు",
    "compilation": "సంకలనాలు", "soundtrack": "సౌండ్‌ట్రాక్లు", "demo": "డెమోలు", "remix": "రీమిక్స్‌లు",
    "djmix": "డీజే మిక్స్‌లు", "mixtape": "మిక్స్టేప్‌లు", "spokenword": "స్పోకెన్ వర్డ్",
    "interview": "ఇంటర్వ్యూలు", "audiobook": "ఆడియోబుక్‌లు", "broadcast": "ప్రసారాలు", "other": "ఇతరాలు"
  },
  "player": {
    "shuffleOn": "షఫుల్ ఆన్", "shuffleOff": "షఫుల్ ఆఫ్", "previous": "మునుపటి",
    "play": "ప్లే", "pause": "పాజ్", "next": "తదుపరి", "repeatOne": "ఒకటి రిపీట్",
    "repeatAlbum": "ఆల్బమ్ రిపీట్", "repeatOff": "రిపీట్ ఆఫ్", "torrentStats": "టొరెంట్ గణాంకాలు",
    "seeders": "సీడర్లు: {{count}}", "peers": "పీర్లు: {{count}}",
    "download": "డౌన్‌లోడ్: {{speed}}", "upload": "అప్‌లోడ్: {{speed}}", "live": "లైవ్"
  },
  "error": {
    "connectServer": "సర్వర్‌కు కనెక్ట్ కావడంలో విఫలమైంది", "playbackBlocked": "బ్రౌజర్ ప్లేబ్యాక్‌ను నిరోధించింది",
    "noPeers": "ప్లేబ్యాక్ విఫలమైంది. పీర్లు అందుబాటులో లేరు — తర్వాత మళ్లీ ప్రయత్నించండి లేదా నెట్‌వర్క్ తనిఖీ చేయండి.",
    "nextTrack": "తదుపరి ట్రాక్ లోడ్ చేయడంలో విఫలమైంది.", "prevTrack": "మునుపటి ట్రాక్ లోడ్ చేయడంలో విఫలమైంది."
  }
}
```

**tr.json** (Turkish):
```json
{
  "nav": { "settings": "Ayarlar" },
  "search": {
    "heroTagline": "Torrent ağından müzik ara ve dinle",
    "placeholder": "Sanatçı, albüm, şarkı ara...",
    "placeholderCompact": "Ara...",
    "searching": "Aranıyor...",
    "noResults": "\u201c{{query}}\u201d için sonuç bulunamadı. Farklı bir arama terimi deneyin.",
    "section": { "songs": "Şarkılar", "artists": "Sanatçılar", "albums": "Albümler" },
    "result": { "artist": "Sanatçı" }
  },
  "artist": {
    "notFound": "Sanatçı bulunamadı",
    "loadError": "Sanatçı yüklenemedi",
    "alsoKnownAs": "Şu adlarıyla da bilinir: {{names}}",
    "releases_one": "{{count}} sürüm",
    "releases_other": "{{count}} sürüm",
    "discography": "Diskografi"
  },
  "album": { "notFound": "Albüm bulunamadı", "tracklist": "Parça listesi", "noTracks": "Kullanılabilir parça yok" },
  "settings": {
    "title": "Ayarlar",
    "discography": "Diskografi",
    "discographyDescription": "Sanatçı sayfalarında hangi sürüm türlerinin görüneceğini seçin. Stüdyo albümleri her zaman gösterilir.",
    "language": "Dil",
    "languageDescription": "Uygulamanın görüntüleme dilini seçin."
  },
  "releaseType": {
    "album": "Stüdyo albümleri", "ep": "EP'ler", "single": "Single'lar", "live": "Canlı albümler",
    "compilation": "Derlemeler", "soundtrack": "Film müzikleri", "demo": "Demolar", "remix": "Remiksler",
    "djmix": "DJ mixleri", "mixtape": "Mixtape'ler", "spokenword": "Spoken word",
    "interview": "Röportajlar", "audiobook": "Sesli kitaplar", "broadcast": "Yayınlar", "other": "Diğer"
  },
  "player": {
    "shuffleOn": "Karışık açık", "shuffleOff": "Karışık kapalı", "previous": "Önceki",
    "play": "Çal", "pause": "Duraklat", "next": "Sonraki", "repeatOne": "Birini tekrarla",
    "repeatAlbum": "Albümü tekrarla", "repeatOff": "Tekrarlama kapalı", "torrentStats": "Torrent istatistikleri",
    "seeders": "Seeders: {{count}}", "peers": "Peers: {{count}}",
    "download": "İndirme: {{speed}}", "upload": "Yükleme: {{speed}}", "live": "Canlı"
  },
  "error": {
    "connectServer": "Sunucuya bağlanılamadı", "playbackBlocked": "Tarayıcı oynatmayı engelledi",
    "noPeers": "Oynatma başarısız. Kullanılabilir peer yok — daha sonra tekrar deneyin veya ağı kontrol edin.",
    "nextTrack": "Sonraki parça yüklenemedi.", "prevTrack": "Önceki parça yüklenemedi."
  }
}
```

**ta.json** (Tamil):
```json
{
  "nav": { "settings": "அமைப்புகள்" },
  "search": {
    "heroTagline": "டோரண்ட் நெட்‌வொர்க்கிலிருந்து இசையைத் தேடி ஸ்ட்ரீம் செய்யவும்",
    "placeholder": "கலைஞர்கள், ஆல்பங்கள், பாடல்களைத் தேடு...",
    "placeholderCompact": "தேடு...",
    "searching": "தேடுகிறது...",
    "noResults": "\u201c{{query}}\u201d க்கான முடிவுகள் எதுவும் இல்லை. வேறு தேடல் சொல்லை முயற்சிக்கவும்.",
    "section": { "songs": "பாடல்கள்", "artists": "கலைஞர்கள்", "albums": "ஆல்பங்கள்" },
    "result": { "artist": "கலைஞர்" }
  },
  "artist": {
    "notFound": "கலைஞர் கிடைக்கவில்லை",
    "loadError": "கலைஞரை ஏற்ற முடியவில்லை",
    "alsoKnownAs": "இவ்வாறும் அறியப்படுகிறார்: {{names}}",
    "releases_one": "{{count}} வெளியீடு",
    "releases_other": "{{count}} வெளியீடுகள்",
    "discography": "இசைத்தொகுப்பு"
  },
  "album": { "notFound": "ஆல்பம் கிடைக்கவில்லை", "tracklist": "பாடல் பட்டியல்", "noTracks": "பாடல்கள் இல்லை" },
  "settings": {
    "title": "அமைப்புகள்",
    "discography": "இசைத்தொகுப்பு",
    "discographyDescription": "கலைஞர் பக்கங்களில் எந்த வகையான வெளியீடுகள் தோன்றும் என்பதைத் தேர்ந்தெடுக்கவும். ஸ்டுடியோ ஆல்பங்கள் எப்போதும் காட்டப்படும்.",
    "language": "மொழி",
    "languageDescription": "பயன்பாட்டின் காட்சி மொழியைத் தேர்ந்தெடுக்கவும்."
  },
  "releaseType": {
    "album": "ஸ்டுடியோ ஆல்பங்கள்", "ep": "ஈபிகள்", "single": "சிங்கிள்கள்", "live": "நேரடி ஆல்பங்கள்",
    "compilation": "தொகுப்புகள்", "soundtrack": "சவுண்ட்‌ட்ராக்குகள்", "demo": "டெமோக்கள்", "remix": "ரீமிக்ஸ்கள்",
    "djmix": "டிஜே மிக்ஸ்கள்", "mixtape": "மிக்ஸ்டேப்கள்", "spokenword": "ஸ்போக்கன் வேர்ட்",
    "interview": "நேர்காணல்கள்", "audiobook": "ஆடியோபுக்குகள்", "broadcast": "ஒளிபரப்புகள்", "other": "மற்றவை"
  },
  "player": {
    "shuffleOn": "ஷஃபிள் ஆன்", "shuffleOff": "ஷஃபிள் ஆஃப்", "previous": "முந்தையது",
    "play": "இயக்கு", "pause": "இடைநிறுத்து", "next": "அடுத்தது", "repeatOne": "ஒன்றை மீண்டும் இயக்கு",
    "repeatAlbum": "ஆல்பத்தை மீண்டும் இயக்கு", "repeatOff": "மீண்டும் இயக்குவதை நிறுத்து", "torrentStats": "டோரண்ட் புள்ளிவிவரங்கள்",
    "seeders": "சீடர்கள்: {{count}}", "peers": "பீர்கள்: {{count}}",
    "download": "பதிவிறக்கம்: {{speed}}", "upload": "பதிவேற்றம்: {{speed}}", "live": "நேரலை"
  },
  "error": {
    "connectServer": "சேவையகத்துடன் இணைக்க முடியவில்லை", "playbackBlocked": "உலாவி இயக்கத்தைத் தடுத்தது",
    "noPeers": "இயக்கம் தோல்வி. பீர்கள் கிடைக்கவில்லை — பின்னர் மீண்டும் முயற்சிக்கவும் அல்லது நெட்‌வொர்க்கைச் சரிபார்க்கவும்.",
    "nextTrack": "அடுத்த பாடலை ஏற்ற முடியவில்லை.", "prevTrack": "முந்தைய பாடலை ஏற்ற முடியவில்லை."
  }
}
```

**vi.json** (Vietnamese):
```json
{
  "nav": { "settings": "Cài đặt" },
  "search": {
    "heroTagline": "Tìm kiếm và phát nhạc từ mạng torrent",
    "placeholder": "Tìm kiếm nghệ sĩ, album, bài hát...",
    "placeholderCompact": "Tìm kiếm...",
    "searching": "Đang tìm kiếm...",
    "noResults": "Không tìm thấy kết quả cho \u201c{{query}}\u201d. Hãy thử từ khóa khác.",
    "section": { "songs": "Bài hát", "artists": "Nghệ sĩ", "albums": "Album" },
    "result": { "artist": "Nghệ sĩ" }
  },
  "artist": {
    "notFound": "Không tìm thấy nghệ sĩ",
    "loadError": "Không tải được nghệ sĩ",
    "alsoKnownAs": "Còn được biết đến với tên: {{names}}",
    "releases_one": "{{count}} bản phát hành",
    "releases_other": "{{count}} bản phát hành",
    "discography": "Danh sách đĩa nhạc"
  },
  "album": { "notFound": "Không tìm thấy album", "tracklist": "Danh sách bài hát", "noTracks": "Không có bài hát nào" },
  "settings": {
    "title": "Cài đặt",
    "discography": "Danh sách đĩa nhạc",
    "discographyDescription": "Chọn loại bản phát hành hiển thị trên trang nghệ sĩ. Album phòng thu luôn được hiển thị.",
    "language": "Ngôn ngữ",
    "languageDescription": "Chọn ngôn ngữ hiển thị của ứng dụng."
  },
  "releaseType": {
    "album": "Album phòng thu", "ep": "EP", "single": "Đĩa đơn", "live": "Album trực tiếp",
    "compilation": "Tuyển tập", "soundtrack": "Nhạc phim", "demo": "Bản demo", "remix": "Bản phối lại",
    "djmix": "Bản mix DJ", "mixtape": "Mixtape", "spokenword": "Văn nói",
    "interview": "Phỏng vấn", "audiobook": "Sách nói", "broadcast": "Chương trình phát sóng", "other": "Khác"
  },
  "player": {
    "shuffleOn": "Bật phát ngẫu nhiên", "shuffleOff": "Tắt phát ngẫu nhiên", "previous": "Trước",
    "play": "Phát", "pause": "Tạm dừng", "next": "Tiếp theo", "repeatOne": "Lặp một bài",
    "repeatAlbum": "Lặp album", "repeatOff": "Tắt lặp", "torrentStats": "Thống kê torrent",
    "seeders": "Seeder: {{count}}", "peers": "Peer: {{count}}",
    "download": "Tải xuống: {{speed}}", "upload": "Tải lên: {{speed}}", "live": "Trực tiếp"
  },
  "error": {
    "connectServer": "Không kết nối được máy chủ", "playbackBlocked": "Trình duyệt đã chặn phát nhạc",
    "noPeers": "Phát nhạc thất bại. Không có peer nào — hãy thử lại sau hoặc kiểm tra mạng.",
    "nextTrack": "Không tải được bài hát tiếp theo.", "prevTrack": "Không tải được bài hát trước đó."
  }
}
```

**ko.json** (Korean):
```json
{
  "nav": { "settings": "설정" },
  "search": {
    "heroTagline": "토렌트 네트워크에서 음악을 검색하고 스트리밍하세요",
    "placeholder": "아티스트, 앨범, 노래 검색...",
    "placeholderCompact": "검색...",
    "searching": "검색 중...",
    "noResults": "\u201c{{query}}\u201d에 대한 결과가 없습니다. 다른 검색어를 시도해 보세요.",
    "section": { "songs": "노래", "artists": "아티스트", "albums": "앨범" },
    "result": { "artist": "아티스트" }
  },
  "artist": {
    "notFound": "아티스트를 찾을 수 없습니다",
    "loadError": "아티스트를 불러오지 못했습니다",
    "alsoKnownAs": "다른 이름: {{names}}",
    "releases_one": "{{count}}개 발매",
    "releases_other": "{{count}}개 발매",
    "discography": "음반 목록"
  },
  "album": { "notFound": "앨범을 찾을 수 없습니다", "tracklist": "트랙 목록", "noTracks": "사용 가능한 트랙이 없습니다" },
  "settings": {
    "title": "설정",
    "discography": "음반 목록",
    "discographyDescription": "아티스트 페이지에 표시할 발매 유형을 선택하세요. 스튜디오 앨범은 항상 표시됩니다.",
    "language": "언어",
    "languageDescription": "앱의 표시 언어를 선택하세요."
  },
  "releaseType": {
    "album": "스튜디오 앨범", "ep": "EP", "single": "싱글", "live": "라이브 앨범",
    "compilation": "컴필레이션", "soundtrack": "사운드트랙", "demo": "데모", "remix": "리믹스",
    "djmix": "DJ 믹스", "mixtape": "믹스테이프", "spokenword": "스포큰 워드",
    "interview": "인터뷰", "audiobook": "오디오북", "broadcast": "방송", "other": "기타"
  },
  "player": {
    "shuffleOn": "셔플 켜짐", "shuffleOff": "셔플 꺼짐", "previous": "이전",
    "play": "재생", "pause": "일시정지", "next": "다음", "repeatOne": "한 곡 반복",
    "repeatAlbum": "앨범 반복", "repeatOff": "반복 꺼짐", "torrentStats": "토렌트 통계",
    "seeders": "시더: {{count}}", "peers": "피어: {{count}}",
    "download": "다운로드: {{speed}}", "upload": "업로드: {{speed}}", "live": "라이브"
  },
  "error": {
    "connectServer": "서버에 연결하지 못했습니다", "playbackBlocked": "브라우저가 재생을 차단했습니다",
    "noPeers": "재생에 실패했습니다. 사용 가능한 피어가 없습니다 — 나중에 다시 시도하거나 네트워크를 확인하세요.",
    "nextTrack": "다음 트랙을 불러오지 못했습니다.", "prevTrack": "이전 트랙을 불러오지 못했습니다."
  }
}
```

- [ ] **Step 22: Run the parity test**

Run: `pnpm --filter @music-p2p/client test -- i18n.test.ts`
Expected: PASS — all 20 locales contain every `en.json` key.

- [ ] **Step 23: Run the full client suite**

Run: `pnpm --filter @music-p2p/client test`
Expected: all tests PASS.

- [ ] **Step 24: Commit**

```bash
git add packages/client/src/i18n/locales
git add packages/client/__tests__/i18n.test.ts
git commit -m "feat(client): add translations for 19 languages and locale parity test"
```

---

### Task 3: Discography section labels → i18n keys

**Files:**
- Modify: `packages/client/src/lib/discography.ts`
- Modify: `packages/client/src/components/artist/ArtistPage.tsx` (label rendering only)
- Modify: `packages/client/src/components/settings/SettingsPage.tsx` (label rendering only)
- Test: `packages/client/__tests__/discography.test.ts`

**Interfaces:**
- Consumes: `t` from `useTranslation()`.
- Produces: `SECTION_ORDER` and `buildSections()` now carry i18n keys in their `label` field (`releaseType.<slug>`); `ArtistPage`/`SettingsPage` render `t(label)`.

- [ ] **Step 1: Update the existing tests (they must fail first)**

In `packages/client/__tests__/discography.test.ts`, change the two label assertions:
```ts
expect(last.label).toBe('releaseType.other');
```
and
```ts
expect(sections[0].label).toBe('releaseType.other');
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @music-p2p/client test -- discography.test.ts`
Expected: FAIL — `buildSections` still returns `'Other'`.

- [ ] **Step 3: Update `discography.ts` to return keys**

In `packages/client/src/lib/discography.ts`, change every label to its key:
```ts
export const SECTION_ORDER: Array<{ slug: ReleaseType; label: string }> = [
  { slug: 'album', label: 'releaseType.album' },
  { slug: 'ep', label: 'releaseType.ep' },
  { slug: 'single', label: 'releaseType.single' },
  { slug: 'live', label: 'releaseType.live' },
  { slug: 'compilation', label: 'releaseType.compilation' },
  { slug: 'soundtrack', label: 'releaseType.soundtrack' },
  { slug: 'demo', label: 'releaseType.demo' },
  { slug: 'remix', label: 'releaseType.remix' },
  { slug: 'djmix', label: 'releaseType.djmix' },
  { slug: 'mixtape', label: 'releaseType.mixtape' },
  { slug: 'spokenword', label: 'releaseType.spokenword' },
  { slug: 'interview', label: 'releaseType.interview' },
  { slug: 'audiobook', label: 'releaseType.audiobook' },
  { slug: 'broadcast', label: 'releaseType.broadcast' },
  { slug: 'other', label: 'releaseType.other' },
];
```
And in `buildSections`, the leftover-fallback label:
```ts
.map(([slug, items]) => ({ slug: slug as ReleaseType, label: 'releaseType.other', albums: items }));
```

- [ ] **Step 4: Update both render sites**

`packages/client/src/components/artist/ArtistPage.tsx` — add the hook and translate the section label. Add import:
```ts
import { useTranslation } from 'react-i18next';
```
At the top of `ArtistPage()`:
```ts
const { t } = useTranslation();
```
Change the section heading render (currently `<h3 ...>{section.label}</h3>`) to:
```tsx
<h3 className="text-base font-medium tracking-tight mb-3">{t(section.label)}</h3>
```

`packages/client/src/components/settings/SettingsPage.tsx` — add import:
```ts
import { useTranslation } from 'react-i18next';
```
Inside `SettingsPage()`:
```ts
const { t } = useTranslation();
```
Change the checkbox label render (currently `<span className="text-sm">{label}</span>`) to:
```tsx
<span className="text-sm">{t(label)}</span>
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter @music-p2p/client test -- discography.test.ts`
Expected: PASS.

- [ ] **Step 6: Run full suite + typecheck**

Run: `pnpm --filter @music-p2p/client test && pnpm --filter @music-p2p/client build`
Expected: all PASS, build succeeds (this also validates `resolveJsonModule`).

- [ ] **Step 7: Commit**

```bash
git add packages/client/src/lib/discography.ts packages/client/src/components/artist/ArtistPage.tsx packages/client/src/components/settings/SettingsPage.tsx packages/client/__tests__/discography.test.ts
git commit -m "feat(client): use i18n keys for discography section labels"
```

---

### Task 4: Search components + SearchBar RTL insets

**Files:**
- Modify: `packages/client/src/components/search/SearchPage.tsx`
- Modify: `packages/client/src/components/search/SearchBar.tsx`
- Modify: `packages/client/src/components/search/SearchResultList.tsx`

**Interfaces:**
- Consumes: `t` from `useTranslation()`, keys `search.*`.
- Produces: translated search UI with logical (RTL-safe) positioning in SearchBar.

- [ ] **Step 1: Migrate `SearchPage.tsx`**

Add import:
```ts
import { useTranslation } from 'react-i18next';
```
Inside `SearchPage()`:
```ts
const { t } = useTranslation();
```
Replace the three string renders:
```tsx
<p className="text-sm text-muted-foreground tracking-wide">
  {t('search.heroTagline')}
</p>
```
```tsx
<p className="text-xs text-muted-foreground">{t('search.searching')}</p>
```
```tsx
<p className="text-sm text-muted-foreground text-center py-16">
  {t('search.noResults', { query })}
</p>
```

- [ ] **Step 2: Migrate `SearchBar.tsx` (including RTL positioning)**

Add import:
```ts
import { useTranslation } from 'react-i18next';
```
Inside `SearchBar({ hero }: SearchBarProps)`:
```ts
const { t } = useTranslation();
```
Placeholder:
```tsx
placeholder={hero ? t('search.placeholder') : t('search.placeholderCompact')}
```
Spinner aria-label:
```tsx
aria-label={t('search.searching')}
```
RTL-safe positioning — swap directional utilities to logical variants:
- Hero search icon: `className="absolute left-5 top-1/2 ..."` → `start-5`
- Compact search icon: `className="absolute left-3 top-1/2 ..."` → `start-3`
- Hero input: `'h-16 pl-14 pr-14 text-lg glass ...'` → `'h-16 ps-14 pe-14 text-lg glass ...'`
- Compact input: `'h-9 pl-9 pr-8 text-sm ...'` → `'h-9 ps-9 pe-8 text-sm ...'`
- Hero clear button: `hero ? 'right-5' : 'right-2'` → `hero ? 'end-5' : 'end-2'`

- [ ] **Step 3: Migrate `SearchResultList.tsx`**

Add import:
```ts
import { useTranslation } from 'react-i18next';
```
At the top of `SearchResultList()`:
```ts
const { t } = useTranslation();
```
Replace section headings:
```tsx
<h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-4">
  {t('search.section.songs')}
</h3>
```
```tsx
<h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-4">
  {t('search.section.artists')}
</h3>
```
```tsx
<h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-4">
  {t('search.section.albums')}
</h3>
```
Artist card subtitle (currently `Artist`):
```tsx
<p className="text-[11px] uppercase tracking-wider text-muted-foreground">{t('search.result.artist')}</p>
```
`TrackCard` handlePlay button: `className="flex-1 flex items-center gap-2 text-left min-w-0"` → `text-start`.

- [ ] **Step 4: Run the full client suite + build**

Run: `pnpm --filter @music-p2p/client test && pnpm --filter @music-p2p/client build`
Expected: all PASS, build succeeds.

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/components/search
git commit -m "feat(client): translate search UI and make SearchBar RTL-safe"
```

---

### Task 5: Artist page + Album page

**Files:**
- Modify: `packages/client/src/components/artist/ArtistPage.tsx`
- Modify: `packages/client/src/components/album/AlbumPage.tsx`

**Interfaces:**
- Consumes: `t` from `useTranslation()`, keys `artist.*`, `album.*`.
- Produces: fully translated artist/album pages (metadata still raw).

- [ ] **Step 1: Migrate `ArtistPage.tsx`**

`useTranslation` is already imported and `t` defined (Task 3). Replace remaining strings:
```tsx
.catch(() => {
  setError(t('artist.loadError'));
});
```
```tsx
if (!artist) {
  return (
    <div className="container mx-auto px-4 py-16 text-center text-muted-foreground">
      {t('artist.notFound')}
    </div>
  );
}
```
Alias line (currently `Also known as: {artist.aliases.join(', ')}`):
```tsx
<p className="text-xs text-muted-foreground">
  {t('artist.alsoKnownAs', { names: artist.aliases.join(', ') })}
</p>
```
Releases count (currently `{artist.discography?.length ?? 0} releases`):
```tsx
<p className="text-xs text-muted-foreground mt-3">
  {t('artist.releases', { count: artist.discography?.length ?? 0 })}
</p>
```
Discography heading:
```tsx
<h2 className="text-lg font-medium tracking-tight mb-4">{t('artist.discography')}</h2>
```

- [ ] **Step 2: Migrate `AlbumPage.tsx`**

Add import:
```ts
import { useTranslation } from 'react-i18next';
```
Inside `AlbumPage()`:
```ts
const { t } = useTranslation();
```
The fetch error (currently `throw new Error('Album not found')`):
```ts
if (!res.ok) throw new Error(t('album.notFound'));
```
Error fallback (currently `{error || 'Album not found'}`):
```tsx
{error || t('album.notFound')}
```
Tracklist heading:
```tsx
<h2 className="text-lg font-medium tracking-tight mb-4">{t('album.tracklist')}</h2>
```
No-tracks message:
```tsx
<p className="text-sm text-muted-foreground text-center py-8">
  {t('album.noTracks')}
</p>
```
In `TrackRow`, `className="flex-1 flex items-center gap-2 text-left min-w-0"` → `text-start`.

- [ ] **Step 3: Run the full client suite + build**

Run: `pnpm --filter @music-p2p/client test && pnpm --filter @music-p2p/client build`
Expected: all PASS, build succeeds.

- [ ] **Step 4: Commit**

```bash
git add packages/client/src/components/artist packages/client/src/components/album
git commit -m "feat(client): translate artist and album pages"
```

---

### Task 6: Player, LiveBadge, Header

**Files:**
- Modify: `packages/client/src/components/player/Player.tsx`
- Modify: `packages/client/src/components/ui/LiveBadge.tsx`
- Modify: `packages/client/src/components/layout/Header.tsx`

**Interfaces:**
- Consumes: `t` from `useTranslation()`, keys `player.*`, `nav.settings`.
- Produces: translated player controls/stat tooltip; Header `ml-auto` → `ms-auto`.

- [ ] **Step 1: Migrate `Player.tsx`**

Add import:
```ts
import { useTranslation } from 'react-i18next';
```
Inside `Player()`:
```ts
const { t } = useTranslation();
```
Replace the button `title` attributes:
```tsx
title={shuffle ? t('player.shuffleOn') : t('player.shuffleOff')}
```
```tsx
title={t('player.previous')}
```
```tsx
title={isPlaying ? t('player.pause') : t('player.play')}
```
```tsx
title={t('player.next')}
```
```tsx
title={repeat === 'track' ? t('player.repeatOne') : repeat === 'album' ? t('player.repeatAlbum') : t('player.repeatOff')}
```
Torrent stats button aria-label:
```tsx
aria-label={t('player.torrentStats')}
```
Tooltip content lines:
```tsx
<span className="flex items-center gap-1.5"><Sprout size={13} className="shrink-0" /> {t('player.seeders', { count: torrentStats?.numSeeders ?? '–' })}</span>
<span className="flex items-center gap-1.5"><Users size={13} className="shrink-0" /> {t('player.peers', { count: torrentStats?.numPeers ?? '–' })}</span>
<span className="flex items-center gap-1.5"><ArrowDown size={13} className="shrink-0" /> {t('player.download', { speed: torrentStats ? formatSpeed(torrentStats.downloadSpeed) : '–' })}</span>
<span className="flex items-center gap-1.5"><ArrowUp size={13} className="shrink-0" /> {t('player.upload', { speed: torrentStats ? formatSpeed(torrentStats.uploadSpeed) : '–' })}</span>
```

- [ ] **Step 2: Migrate `LiveBadge.tsx`**

```tsx
import { useTranslation } from 'react-i18next';

export function LiveBadge() {
  const { t } = useTranslation();
  return (
    <span className="absolute top-2 right-2 text-[10px] font-medium uppercase tracking-wider border border-white/30 text-white/70 px-1.5 py-0.5 rounded-full glass">
      {t('player.live')}
    </span>
  );
}
```

- [ ] **Step 3: Migrate `Header.tsx` (with RTL fix)**

Add import:
```ts
import { useTranslation } from 'react-i18next';
```
Inside `Header()`:
```ts
const { t } = useTranslation();
```
Replace `aria-label="Settings"`:
```tsx
aria-label={t('nav.settings')}
```
Replace the right-side container `ml-auto` with logical `ms-auto`:
```tsx
<div className="ms-auto flex items-center">
```

- [ ] **Step 4: Run the full client suite + build**

Run: `pnpm --filter @music-p2p/client test && pnpm --filter @music-p2p/client build`
Expected: all PASS (App.test.tsx still finds "Music P2P" — it's not translated), build succeeds.

- [ ] **Step 5: Commit**

```bash
git add packages/client/src/components/player packages/client/src/components/ui/LiveBadge.tsx packages/client/src/components/layout/Header.tsx
git commit -m "feat(client): translate player, live badge, and header"
```

---

### Task 7: Settings page language switcher

**Files:**
- Modify: `packages/client/src/components/settings/SettingsPage.tsx`
- Test: `packages/client/__tests__/SettingsPage.test.tsx`

**Interfaces:**
- Consumes: `LANGUAGES` from `src/i18n`, `useTranslation()`, keys `settings.*`.
- Produces: a Language section with a 20-option native-name `<select>` that calls `i18n.changeLanguage()`.

- [ ] **Step 1: Write the failing test**

Create `packages/client/__tests__/SettingsPage.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SettingsPage } from '../src/components/settings/SettingsPage';
import i18n from '../src/i18n';

const mockToggle = vi.fn();

vi.mock('../src/stores/settingsStore', () => ({
  useSettingsStore: () => ({
    visibleReleaseTypes: [],
    toggleReleaseType: mockToggle,
  }),
}));

vi.mock('../src/lib/discography', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/discography')>();
  return {
    ...actual,
    TOGGLEABLE_SECTIONS: [{ slug: 'live', label: 'releaseType.live' }],
  };
});

describe('SettingsPage language switcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders a language select with all 20 languages', async () => {
    render(<SettingsPage />);
    const select = screen.getByLabelText('Language');
    expect(select).toBeTruthy();
    expect(select.querySelectorAll('option')).toHaveLength(20);
  });

  it('calls i18n.changeLanguage when a language is selected', async () => {
    const spy = vi.spyOn(i18n, 'changeLanguage').mockResolvedValue(i18n as never);
    render(<SettingsPage />);
    const select = screen.getByLabelText('Language') as HTMLSelectElement;
    select.value = 'es';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(spy).toHaveBeenCalledWith('es');
    spy.mockRestore();
  });
});
```
Note: `screen.getByLabelText('Language')` works because the select has an `aria-label={t('settings.language')}` and the default test language is English. (There is no active eslint config in this repo.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @music-p2p/client test -- SettingsPage.test.tsx`
Expected: FAIL — SettingsPage has no select.

- [ ] **Step 3: Rewrite `SettingsPage.tsx`**

Replace the whole file with:
```tsx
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
          onChange={(e) => i18n.changeLanguage(e.target.value)}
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
```
Note: the component uses only `{ t }` from `useTranslation()`; `i18n` and `LANGUAGES` come from the module import. The `currentLanguage()` helper normalizes `i18n.language` (which may be `en-US` in edge cases) against the 20 supported codes.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @music-p2p/client test -- SettingsPage.test.tsx`
Expected: PASS.

- [ ] **Step 5: Run the full client suite + build**

Run: `pnpm --filter @music-p2p/client test && pnpm --filter @music-p2p/client build`
Expected: all PASS, build succeeds.

- [ ] **Step 6: Commit**

```bash
git add packages/client/src/components/settings/SettingsPage.tsx packages/client/__tests__/SettingsPage.test.tsx
git commit -m "feat(client): add language switcher to settings page"
```

---

### Task 8: Toast/error strings in stores and api

**Files:**
- Modify: `packages/client/src/stores/playerStore.ts`
- Modify: `packages/client/src/api/index.ts`

**Interfaces:**
- Consumes: default `i18n` singleton from `@/i18n`, keys `error.*`.
- Produces: translated toasts/errors from non-React modules.

- [ ] **Step 1: Migrate `playerStore.ts`**

Add import:
```ts
import i18n from '@/i18n';
```
Replace the four user-facing error strings:
- `showError('Playback blocked by browser')` (two occurrences: inside `setupAudioEvents` canplay catch and in `togglePause`) → `showError(i18n.t('error.playbackBlocked'))`
- `showError('Playback failed. No peers available — try again later or check network.', { duration: 8000 })` (two occurrences) → `showError(i18n.t('error.noPeers'), { duration: 8000 })`
- `showError('Failed to load next track.')` → `showError(i18n.t('error.nextTrack'))`
- `showError('Failed to load previous track.')` → `showError(i18n.t('error.prevTrack'))`

Leave `console.*` messages untranslated (developer logs).

- [ ] **Step 2: Migrate `api/index.ts`**

Add import:
```ts
import i18n from '@/i18n';
```
Replace:
```ts
throw new PlayError('Failed to connect to server', 0);
```
with:
```ts
throw new PlayError(i18n.t('error.connectServer'), 0);
```

- [ ] **Step 3: Run the full client suite + build**

Run: `pnpm --filter @music-p2p/client test && pnpm --filter @music-p2p/client build`
Expected: all PASS (playerStore tests still pass — they don't assert the exact error text), build succeeds.

- [ ] **Step 4: Commit**

```bash
git add packages/client/src/stores/playerStore.ts packages/client/src/api/index.ts
git commit -m "feat(client): translate player and server error messages"
```

---

### Task 9: Final verification + docs

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1: Run every test in the monorepo**

Run: `pnpm test`
Expected: all packages' tests PASS (shared, client, server, metadata-service).

- [ ] **Step 2: Run the client build**

Run: `pnpm --filter @music-p2p/client build`
Expected: succeeds (validates TS strict mode + JSON imports + Vite).

- [ ] **Step 3: Manual smoke test of language switching**

Start the dev servers temporarily, open the app, go to `/settings`, switch to Español and then العربية (Arabic), confirm:
- The select shows native names and the selection persists after reload.
- Arabic flips the page to RTL (`dir="rtl"` on `<html>`), search page icon/clear button stay aligned, header settings gear stays right-aligned (logical side).
- Kill the dev processes afterwards.

Run: `pnpm dev` then kill after checking (per repo AGENTS.md, don't leave processes running).

- [ ] **Step 4: Update `AGENTS.md`**

Add a Client quirks bullet:
```
- i18n: client uses i18next + react-i18next + i18next-browser-languagedetector.
  20 locales in `src/i18n/locales/*.json` (en is the source of truth; a parity
  test in `__tests__/i18n.test.ts` keeps keys in sync). `App.tsx` sets
  `dir`/`lang` on <html>; `ar` and `ur` are RTL (minimal support via Tailwind
  logical utilities start-/end-/ms-/ps-/pe-/text-start).
```

- [ ] **Step 5: Commit**

```bash
git add AGENTS.md
git commit -m "docs: note client i18n setup in AGENTS.md"
```
