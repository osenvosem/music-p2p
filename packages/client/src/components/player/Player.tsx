import { Shuffle, Repeat, Repeat1, RepeatOff, SkipBack, SkipForward, Play, Pause, X } from 'lucide-react';
import { usePlayerStore } from '@/stores/playerStore';
import { formatTime } from '@/utils/formatTime';

export function Player() {
  const {
    currentTrack,
    artistName,
    albumTitle,
    albumImageUrl,
    isPlaying,
    error,
    progress,
    duration,
    buffered,
    shuffle,
    repeat,
    togglePause,
    playNext,
    playPrev,
    toggleShuffle,
    toggleRepeat,
    seek,
    clearError,
  } = usePlayerStore();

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

  return (
    <div className="fixed bottom-0 left-0 right-0 z-50">
      {/* Progress bar — full width at top */}
      <div
        className="relative h-1 bg-white/10 cursor-pointer group"
        onClick={handleProgressBarClick}
      >
        {/* Buffered portion */}
        <div
          className="absolute top-0 left-0 h-full bg-white/20"
          style={{ width: `${bufferedPercent}%` }}
        />
        {/* Played portion */}
        <div
          className="absolute top-0 left-0 h-full bg-accent-green transition-all duration-200"
          style={{ width: `${progressPercent}%` }}
        />
        <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity bg-white/5" />
      </div>

      <div className="bg-surface/95 backdrop-blur-lg border-t border-white/10">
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
          </div>

          {/* Center: controls */}
          <div className="flex flex-col items-center gap-1 flex-1">
            <div className="flex items-center gap-3">
              <button
                onClick={toggleShuffle}
                className={`hover:text-white transition-colors ${shuffle ? 'text-accent-green' : 'text-muted-foreground'}`}
                title={shuffle ? 'Shuffle on' : 'Shuffle off'}
              >
                <Shuffle size={16} />
              </button>

              <button
                onClick={playPrev}
                className="text-muted-foreground hover:text-white transition-colors"
                title="Previous"
              >
                <SkipBack size={18} />
              </button>

              <button
                onClick={togglePause}
                className="text-white hover:text-accent-green transition-colors"
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={22} /> : <Play size={22} />}
              </button>

              <button
                onClick={playNext}
                className="text-muted-foreground hover:text-white transition-colors"
                title="Next"
              >
                <SkipForward size={18} />
              </button>

              <button
                onClick={toggleRepeat}
                className={`hover:text-white transition-colors ${repeat !== 'off' ? 'text-accent-green' : 'text-muted-foreground'}`}
                title={repeat === 'track' ? 'Repeat one' : repeat === 'album' ? 'Repeat album' : 'Repeat off'}
              >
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

          {/* Right: error or album */}
          <div className="w-1/4 flex justify-end min-w-0">
            {error ? (
              <div className="flex items-center gap-2 text-red-400 text-xs">
                <span className="truncate">{error}</span>
                <button onClick={clearError} className="text-muted-foreground hover:text-white shrink-0">
                  <X size={14} />
                </button>
              </div>
            ) : (
              albumTitle && <p className="text-xs text-muted-foreground truncate">{albumTitle}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
