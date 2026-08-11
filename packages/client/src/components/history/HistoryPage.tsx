import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PlayHistoryEntry } from '@music-p2p/shared';
import { getHistory, deleteHistoryEntry, clearHistory, playTrack as playTrackApi, PlayError } from '@/api';
import { usePlayerStore } from '@/stores/playerStore';
import { Button } from '@/components/ui/button';
import { showError } from '@/lib/toast';
import { Trash2, Heart } from 'lucide-react';
import { useLikesStore } from '@/stores/likesStore';

export function HistoryPage() {
  const { t } = useTranslation();
  const playTrackAction = usePlayerStore((s) => s.playTrack);
  const likedIds = useLikesStore((s) => s.likedIds);
  const toggleLike = useLikesStore((s) => s.toggleLike);
  const [items, setItems] = useState<PlayHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getHistory();
      setItems(res.items);
    } catch {
      showError(t('error.loadHistory'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void refresh(); }, [refresh]);

  const replay = async (entry: PlayHistoryEntry) => {
    try {
      const torrentData = await playTrackApi(
        entry.trackId,
        entry.albumId ?? '',
        entry.trackTitle,
        entry.artistName ?? '',
        entry.albumTitle ?? '',
        entry.trackPosition ?? undefined
      );
      await playTrackAction(
        { id: entry.trackId, title: entry.trackTitle, position: entry.trackPosition ?? 0, type_: 'track' as const },
        entry.artistName ?? '',
        entry.albumTitle ?? '',
        torrentData,
        undefined,
        entry.albumImageUrl ?? undefined
      );
    } catch (err) {
      if (err instanceof PlayError) showError(err.message);
    }
  };

  const remove = async (id: number) => {
    try { await deleteHistoryEntry(id); } catch { /* keep the row */ }
    setItems((prev) => prev.filter((i) => i.id !== id));
  };

  const clearAll = async () => {
    if (!window.confirm(t('history.clearConfirm'))) return;
    try { await clearHistory(); } catch { /* keep the rows */ }
    setItems([]);
  };

  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t('history.title')}</h1>
        {items.length > 0 && (
          <Button variant="ghost" onClick={() => void clearAll()}>{t('history.clear')}</Button>
        )}
      </div>
      {loading ? (
        <p className="text-sm text-muted-foreground">{t('search.searching')}</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('history.empty')}</p>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((entry) => (
            <li key={entry.id} className="flex items-center gap-3 py-2.5">
              <button className="flex-1 text-start" onClick={() => void replay(entry)} aria-label={t('history.replay')}>
                <span className="block text-sm font-medium">{entry.trackTitle}</span>
                <span className="block text-xs text-muted-foreground">
                  {[entry.artistName, entry.albumTitle].filter(Boolean).join(' · ')}
                </span>
              </button>
              {(() => {
                const liked = likedIds.has(entry.trackId);
                return (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={liked ? t('player.liked') : t('player.like')}
                    title={liked ? t('player.liked') : t('player.like')}
                    onClick={() => void toggleLike({
                      trackId: entry.trackId,
                      trackTitle: entry.trackTitle,
                      trackPosition: entry.trackPosition,
                      albumId: entry.albumId,
                      albumTitle: entry.albumTitle,
                      artistName: entry.artistName,
                      albumImageUrl: entry.albumImageUrl,
                    })}
                  >
                    <Heart className={`h-4 w-4 ${liked ? 'fill-current text-accent-green' : ''}`} />
                  </Button>
                );
              })()}
              <Button variant="ghost" size="icon" aria-label={t('history.remove')} onClick={() => void remove(entry.id)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
