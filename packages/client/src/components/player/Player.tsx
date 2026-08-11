import { Shuffle, Repeat, Repeat1, RepeatOff, SkipBack, SkipForward, Play, Pause, Sprout, Users, ArrowDown, ArrowUp, Network, Heart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useAuthStore } from '@/stores/authStore';
import { useLikesStore } from '@/stores/likesStore';
import { usePlayerStore } from '@/stores/playerStore';
import { formatTime } from '@/utils/formatTime';
import { formatSpeed } from '@/utils/torrentStats';

export function Player() {
  const { t } = useTranslation();
  const {
    currentTrack,
    artistName,
    albumTitle,
    albumImageUrl,
    isPlaying,
    progress,
    duration,
    buffered,
    shuffle,
    repeat,
    torrentStats,
    togglePause,
    playNext,
    playPrev,
    toggleShuffle,
    toggleRepeat,
    seek,
  } = usePlayerStore();

  const user = useAuthStore((s) => s.user);
  const likedIds = useLikesStore((s) => s.likedIds);
  const toggleLike = useLikesStore((s) => s.toggleLike);

  if (!currentTrack) return null;

  const progressPercent = duration ? (progress / duration) * 100 : 0;
  const bufferedPercent = duration ? (buffered / duration) * 100 : 0;

  const handleProgressBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    seek(ratio * duration);
  };

  const RepeatIcon = repeat === 'track' ? Repeat1 : repeat === 'album' ? Repeat : RepeatOff;

  const liked = user ? likedIds.has(currentTrack.id) : false;
  const handleLike = () => {
    if (!user) return;
    const { albumId } = currentTrack as { albumId?: string };
    void toggleLike({
      trackId: currentTrack.id,
      trackTitle: currentTrack.title,
      trackPosition: currentTrack.position,
      albumId: albumId ?? null,
      albumTitle,
      artistName,
      albumImageUrl: albumImageUrl || null,
    });
  };

  return (
    <div className="fixed bottom-0 left-0 right-0 z-50">
      {/* Progress bar — full width at top */}
      <div
        className="relative h-1 bg-foreground/10 cursor-pointer group"
        onClick={handleProgressBarClick}
      >
        {/* Buffered portion */}
        <div
          className="absolute top-0 left-0 h-full bg-foreground/20"
          style={{ width: `${bufferedPercent}%` }}
        />
        {/* Played portion */}
        <div
          className="absolute top-0 left-0 h-full bg-accent-green transition-all duration-200"
          style={{ width: `${progressPercent}%` }}
        />
        <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity bg-foreground/5" />
      </div>

      <div className="bg-popover backdrop-blur-lg border-t border-border">
        <div className="flex items-center gap-4 px-4 py-2.5 max-w-screen-2xl mx-auto">
          {/* Left: track info */}
          <div className="flex items-center gap-3 min-w-0 w-1/4">
            <div className="w-10 h-10 shrink-0 overflow-hidden bg-muted rounded flex items-center justify-center">
              {albumImageUrl ? (
                <img src={albumImageUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                <span className="text-xs font-medium text-muted-foreground">{currentTrack.title.charAt(0)}</span>
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium truncate">{currentTrack.title}</p>
              {artistName && <p className="text-xs text-muted-foreground truncate">{artistName}</p>}
            </div>
            {user && (
              <button
                onClick={handleLike}
                aria-label={liked ? t('player.liked') : t('player.like')}
                title={liked ? t('player.liked') : t('player.like')}
                className={`shrink-0 transition-colors ${liked ? 'text-accent-green' : 'text-muted-foreground hover:text-foreground'}`}
              >
                <Heart size={16} className={liked ? 'fill-current' : ''} />
              </button>
            )}
          </div>

          {/* Center: controls */}
          <div className="flex flex-col items-center gap-1 flex-1">
            <div className="flex items-center gap-3">
              <button onClick={toggleShuffle} className={`hover:text-foreground transition-colors ${shuffle ? 'text-accent-green' : 'text-muted-foreground'}`} title={shuffle ? t('player.shuffleOn') : t('player.shuffleOff')}>
                <Shuffle size={16} />
              </button>
              <button onClick={playPrev} className="text-muted-foreground hover:text-foreground transition-colors" title={t('player.previous')}>
                <SkipBack size={18} />
              </button>
              <button onClick={togglePause} className="text-foreground hover:text-accent-green transition-colors" title={isPlaying ? t('player.pause') : t('player.play')}>
                {isPlaying ? <Pause size={22} /> : <Play size={22} />}
              </button>
              <button onClick={playNext} className="text-muted-foreground hover:text-foreground transition-colors" title={t('player.next')}>
                <SkipForward size={18} />
              </button>
              <button onClick={toggleRepeat} className={`hover:text-foreground transition-colors ${repeat !== 'off' ? 'text-accent-green' : 'text-muted-foreground'}`} title={repeat === 'track' ? t('player.repeatOne') : repeat === 'album' ? t('player.repeatAlbum') : t('player.repeatOff')}>
                <RepeatIcon size={16} />
              </button>
            </div>

            {/* Time display */}
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <span>{formatTime(progress)}</span>
              <span>/</span>
              <span>{formatTime(duration)}</span>
            </div>
          </div>

          {/* Right: torrent swarm stats */}
          <div className="w-1/4 flex justify-end min-w-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  className={`flex items-center gap-1 text-xs tabular-nums ${torrentStats ? 'text-muted-foreground hover:text-foreground' : 'text-muted-foreground/40'} transition-colors`}
                  aria-label={t('player.torrentStats')}
                >
                  <Network size={14} className="shrink-0" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" align="end" className="text-xs tabular-nums">
                <div className="flex flex-col gap-1">
                  <span className="flex items-center gap-1.5"><Sprout size={13} className="shrink-0" /> {t('player.seeders', { count: torrentStats?.numSeeders ?? '–' })}</span>
                  <span className="flex items-center gap-1.5"><Users size={13} className="shrink-0" /> {t('player.peers', { count: torrentStats?.numPeers ?? '–' })}</span>
                  <span className="flex items-center gap-1.5"><ArrowDown size={13} className="shrink-0" /> {t('player.download', { speed: torrentStats ? formatSpeed(torrentStats.downloadSpeed) : '–' })}</span>
                  <span className="flex items-center gap-1.5"><ArrowUp size={13} className="shrink-0" /> {t('player.upload', { speed: torrentStats ? formatSpeed(torrentStats.uploadSpeed) : '–' })}</span>
                </div>
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  );
}
