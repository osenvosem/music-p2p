# Design: i18n Translations (20 languages) + Settings language switcher

Date: 2026-08-07

## Summary

Translate the client UI into the 20 most popular languages by total speakers and
add a language switcher to the Settings page. Uses `i18next` + `react-i18next`
+ `i18next-browser-languagedetector`.

Scope: **client package only**. Server responses (artist/album/track names,
formats) are MusicBrainz metadata and are never translated.

## Languages

20 languages by total speakers. `zh` uses Simplified Chinese.

| Code | Language |
|------|----------|
| en   | English |
| zh   | Chinese (Simplified) |
| hi   | Hindi |
| es   | Spanish |
| fr   | French |
| ar   | Arabic (RTL) |
| bn   | Bengali |
| ru   | Russian |
| pt   | Portuguese |
| ur   | Urdu (RTL) |
| id   | Indonesian |
| de   | German |
| ja   | Japanese |
| sw   | Swahili |
| mr   | Marathi |
| te   | Telugu |
| tr   | Turkish |
| ta   | Tamil |
| vi   | Vietnamese |
| ko   | Korean |

RTL languages: `ar`, `ur`. (Urdu is RTL too; `dir="rtl"` applies to both.)

## Architecture

### Dependencies

Add to `packages/client/package.json`:

- `i18next`
- `react-i18next`
- `i18next-browser-languagedetector`

### i18n bootstrap

New module `packages/client/src/i18n/index.ts`:

- Initializes `i18next` with `initReactI18next()` and `LanguageDetector`.
- `detection: { order: ['localStorage', 'navigator'], caches: ['localStorage'] }`
  — browser language detected on first visit, manual choice persisted and wins.
- `fallbackLng: 'en'`, `interpolation: { escapeValue: false }` (React-safe).
- `resources`: 20 locales statically imported from `src/i18n/locales/*.json`.
- Exports the initialized `i18n` instance.

Imported in `src/main.tsx` before `<App />` so the singleton is ready for
non-React callers (`playerStore.ts`, `api/index.ts`).

### Locale files

`packages/client/src/i18n/locales/{en,zh,hi,es,fr,ar,bn,ru,pt,ur,id,de,ja,sw,mr,te,tr,ta,vi,ko}.json`

`en.json` is the source of truth. The 19 translated files mirror its exact key
shape (a CI-style check in tests ensures key parity for every locale).

### RTL support

`src/App.tsx` gains an effect that sets, based on `i18n.resolvedLanguage`:

- `document.documentElement.dir = 'rtl' | 'ltr'`
- `document.documentElement.lang = <code>`

Minimal directional fixes (Tailwind 4 logical utilities; flex/rtl-aware CSS
flips the rest automatically):

- `Header.tsx`: `ml-auto` → `ms-auto`.
- `SearchBar.tsx`: hero icon `left-5` → `start-5`; compact icon `left-3` →
  `start-3`; close button `right-5`/`right-2` → `end-5`/`end-2`; hero padding
  `pl-14 pr-14` → `ps-14 pe-14`; compact padding `pl-9 pr-8` → `ps-9 pe-8`.
- `AlbumPage.tsx` `TrackRow`: `text-left` → `text-start`.
- `SearchResultList.tsx` `TrackCard` handlePlay button: `text-left` → `text-start`.

### String migration

Replace hardcoded user-facing strings with `t()` keys. Components use the
`useTranslation()` hook; non-React modules (`playerStore.ts`, `api/index.ts`)
call the `i18n.t()` singleton directly.

`buildSections` / `SECTION_ORDER` in `src/lib/discography.ts` change their
`label` field to carry an **i18n key** (e.g. `releaseType.ep`) instead of
English text. `ArtistPage` and `SettingsPage` translate the key at render time.
The "unknown slug" fallback label also becomes the key `releaseType.other`.

Metadata (album/artist/track names, `album.format`, years) is rendered as-is,
never passed through `t()`.

### Settings UI

`SettingsPage.tsx` gains a "Language" section above Discography:

- Heading + description translated like the rest of the page.
- A `<select>` listing all 20 languages by **native name** (e.g. English,
  中文, हिन्दी, Español, Français, العربية…), controlled by `i18n.language`,
  calling `i18n.changeLanguage()` on change.

## String inventory (keys)

Shared layout:

- `nav.settings` — "Settings" (Header aria-label)

Search page:

- `search.heroTagline` — "Search and stream music from the torrent network"
- `search.placeholder` — "Search artists, albums, songs..."
- `search.placeholderCompact` — "Search..."
- `search.searching` — "Searching..." (text + aria-label)
- `search.noResults` — `No results found for "{{query}}". Try a different search term.`
- `search.section.songs` — "Songs"
- `search.section.artists` — "Artists"
- `search.section.albums` — "Albums"
- `search.result.artist` — "Artist" (card subtitle)

Artist page:

- `artist.notFound` — "Artist not found"
- `artist.loadError` — "Failed to load artist"
- `artist.alsoKnownAs` — `Also known as: {{names}}`
- `artist.releases` — `{{count}} releases` / `{{count}} release` (plural)
- `artist.discography` — "Discography"

Album page:

- `album.notFound` — "Album not found"
- `album.tracklist` — "Tracklist"
- `album.noTracks` — "No tracks available"

Settings:

- `settings.title` — "Settings"
- `settings.discography` — "Discography"
- `settings.discographyDescription` — "Choose which release types appear on
  artist pages. Studio albums are always shown."
- `settings.language` — "Language"
- `settings.languageDescription` — "Choose the app's display language."

Release types (used by ArtistPage sections + SettingsPage checkboxes):

- `releaseType.album` — "Studio albums"
- `releaseType.ep` — "EPs"
- `releaseType.single` — "Singles"
- `releaseType.live` — "Live albums"
- `releaseType.compilation` — "Compilations"
- `releaseType.soundtrack` — "Soundtracks"
- `releaseType.demo` — "Demos"
- `releaseType.remix` — "Remixes"
- `releaseType.djmix` — "DJ mixes"
- `releaseType.mixtape` — "Mixtapes"
- `releaseType.spokenword` — "Spoken word"
- `releaseType.interview` — "Interviews"
- `releaseType.audiobook` — "Audiobooks"
- `releaseType.broadcast` — "Broadcasts"
- `releaseType.other` — "Other"

Player:

- `player.shuffleOn` — "Shuffle on"
- `player.shuffleOff` — "Shuffle off"
- `player.previous` — "Previous"
- `player.play` — "Play"
- `player.pause` — "Pause"
- `player.next` — "Next"
- `player.repeatOne` — "Repeat one"
- `player.repeatAlbum` — "Repeat album"
- `player.repeatOff` — "Repeat off"
- `player.torrentStats` — "Torrent stats" (aria-label)
- `player.seeders` — `Seeders: {{count}}`
- `player.peers` — `Peers: {{count}}`
- `player.download` — `Download: {{speed}}`
- `player.upload` — `Upload: {{speed}}`
- `player.live` — "Live" (LiveBadge)

Errors / toasts:

- `error.connectServer` — "Failed to connect to server" (api/index.ts)
- `error.playbackBlocked` — "Playback blocked by browser" (playerStore)
- `error.noPeers` — "Playback failed. No peers available — try again later or
  check network." (playerStore)
- `error.nextTrack` — "Failed to load next track." (playerStore)
- `error.prevTrack` — "Failed to load previous track." (playerStore)

The brand name "Music P2P" in `Header.tsx` is **not** translated (proper noun).

## Error handling

- `fallbackLng: 'en'` means any missing key/translation renders English, never a
  raw key.
- All locales must contain the same keys (enforced by a parity test).

## Out of scope

- **Server-sourced error messages**: `PlayError` messages returned by the
  server (e.g. torrent failures) arrive as English strings and are displayed
  as-is via `showError()` / `setPlayError()`. Mapping arbitrary server strings
  client-side is fragile; a future server-side i18n pass would cover them.
- **Metadata**: artist/album/track names, formats, and years stay in their
  original language.
- **Right-to-left for Hebrew**: only `ar` and `ur` are RTL in this list.

## Testing

- `vitest.setup.ts` initializes the real i18n instance with `en` so existing
  component tests keep asserting English text unchanged.
- Update `discography.test.ts`: the two `label` assertions now expect
  `releaseType.other` (the key).
- New tests:
  - Settings page renders the Language section and switching calls
    `i18n.changeLanguage`.
  - Every locale file has exactly the same key set as `en.json` (parity test).
- Run `pnpm -r test` and client `pnpm build` to verify.
