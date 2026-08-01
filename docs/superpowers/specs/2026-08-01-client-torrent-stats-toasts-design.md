# Toast Notifications + Client-Side Torrent Stats

## Overview

Two coupled changes to the client:

1. **Toasts.** Replace all inline error/message rendering (Player bar, AlbumPage per-track errors, SearchPage, ArtistPage) with shadcn's Sonner toasts.
2. **Client-side torrent stats.** Restore the client's WebTorrent as the actual P2P playback path (it currently never adds a torrent — audio streams over a server WebSocket instead), and display live seed/peer counts plus download/upload speeds from the client's torrent object in the right zone of the player bar.

No server-side changes.

## 1. Toast infrastructure (shadcn / Sonner)

- Add the `sonner` dependency and shadcn's `components/ui/sonner.tsx` wrapper (styled for the existing dark-glass theme). Add a minimal `components.json` for CLI compatibility.
- Mount `<Toaster />` in `packages/client/src/__root.tsx` so toasts are available app-wide.
- New helper `packages/client/src/lib/toast.ts`:
  - `showError(message, opts?)` — wraps `toast.error`. Dedups identical consecutive messages (dismisses the previous toast before showing the same message again) so progressive/retry flows don't stack identical toasts.
  - Playback-failure toasts use a longer duration (~8s) so they aren't missed; transient messages keep the Sonner default.
- Replace every inline error render:
  - **playerStore** — all `set({ error })` calls become `showError(...)`; remove `error`, `setError`, `clearError` from store state and the `PlayerState` interface.
  - **Player.tsx** — drop the inline error span + `X` button (and the `error`/`clearError` selectors).
  - **AlbumPage TrackRow** — drop the `playError` span and 5s auto-clear timer; call `showError` on `PlayError`; the duration column renders unconditionally.
  - **ArtistPage TrackRow** — replace `setError(err.message)` with `showError(err.message)`.
  - **SearchPage** — drop the inline error box; fire a toast on the `error` *transition* (null → value) via `useEffect`, deduped, so it shows once per failed search rather than per progressive-update.
- The WebRTC check in `playTrack` no longer hard-errors; absence of `RTCPeerConnection` just routes to the server-stream fallback (see §2).

## 2. Restore client-side P2P playback

The browser WebTorrent is currently initialized but never loads a torrent; audio arrives from `/api/torrent/stream`. Restore the P2P-first path (originally in commit `b1e5c0e`) so the client genuinely downloads/uploads in the swarm:

`playTrack` flow (keeping existing cleanup: stop previous audio, revoke blob URL, remove previous torrent from the client, save cache link):

1. If `window.RTCPeerConnection` is unavailable → go straight to the server-stream fallback.
2. **P2P path:** ensure `client` is initialized; `client.add(magnet, { strategy: 'sequential' })` using the wss-tracker magnet the server returns, with a 10s metadata timeout. Select `files[selectedFileIndex]`; if that index is missing or not an audio file, fall back to the first `.mp3` in the torrent. `file.select()` on it; preload the first 5% of sibling mp3 files (as the original P2P commit did). Stream via `file.renderTo(audio, { mediaType: 'audio/mpeg' })` and wire the existing audio events (`canplay`, `timeupdate`, `ended`, `waiting`, `error`). Start the stats collector (§3).
3. **Fallback:** if `client.add` times out, or no `canplay` within ~15s, remove the P2P torrent from the client and run the **existing** server-WebSocket streaming logic, extracted into a `streamViaServer()` helper. Fallback means `torrentStats` stays `null`.

No server changes: the server already seeds via `wss://tracker.openwebtorrent.com` and the play/preload responses already return magnets with WebRTC trackers, so the browser discovers the server (and other browsers) as peers.

## 3. Client-side torrent stats

- Extend `packages/client/src/webtorrent.d.ts`: `Torrent` gains `numPeers`, `downloadSpeed`, `uploadSpeed`, `progress`, `downloaded`, `uploaded`, `length`, `wires`, `bitfield`, `pieces`, `pieceLength`; `TorrentFile` gains `select`, `index`, `offset`, `_startPiece`, `_endPiece`; add minimal `Wire` (`peerPieces`) and `BitField` (`get`, `buffer`, `setAll`) types.
- New `packages/client/src/utils/torrentStats.ts`:
  - `countSeeders(torrent)` — count wires whose `peerPieces` bitfield covers all pieces (same logic WebTorrent uses internally at `lib/torrent.js:1415`); defensive against empty/absent bitfields.
  - `formatSpeed(bytesPerSec)` — "0 B/s", "1.2 MB/s", etc.
  - `collectStats(torrent)` → `{ numPeers, numSeeders, downloadSpeed, uploadSpeed }`.
- Player store: add `torrentStats: TorrentStats | null`. While a P2P torrent is live, run a 1s interval that reads `collectStats(torrent)` and `set({ torrentStats })`. Clear the interval and reset to `null` on stop, destroy, track change, and server-fallback.

## 4. Player UI — stats widget (right zone)

Right zone of the player bar becomes the torrent stats widget:

- Layout: `[Sprout <seeds>] [Users <peers>] · [↓ <down>] [↑ <up>]` — lucide icons (`Sprout`, `Users`, `ArrowDown`, `ArrowUp`), counts plain, speeds via `formatSpeed`; `text-xs text-muted-foreground tabular-nums`; hairline dividers (`border-white/10`) between groups; matches the existing dark-glass aesthetic.
- Idle/fallback (no client torrent, `torrentStats` null): render dimmed "–" placeholders so the bar layout never shifts.
- Responsive: speeds hidden below `lg`; whole widget hidden below `sm`.
- The previous right-zone album-title line is dropped (redundant with the album page). Left zone keeps track title + artist.

## 5. Testing

- Unit tests:
  - `countSeeders` — seeder, leecher, empty bitfield, mismatched buffer length, no wires.
  - `formatSpeed` — 0, B, KB, MB, GB boundaries.
- Store tests (`packages/client/__tests__/playerStore.test.ts`): extend `FakeWebTorrent` with `add`/`renderTo`/stat fields; cover P2P path starts stats polling, add-timeout falls back to server stream, stats cleared on stop. Mock `sonner` to assert error toasts fire.
- Verify `pnpm test`, `pnpm build`, and lint before completion.
