import { usePlayerStore } from '@/stores/playerStore';

export function Player() {
  const {
    currentTrack,
    artistName,
    albumTitle,
    isPlaying,
    progress,
    duration,
    error,
    pause,
    resume,
    stop,
    setError,
  } = usePlayerStore();

  if (!currentTrack && !error) {
    return null;
  }

  // Error-only state (no track selected yet)
  if (error && !currentTrack) {
    return (
      <div className="fixed bottom-0 left-0 right-0 z-50 glass-strong">
        <div className="container mx-auto px-4 py-3 flex items-center gap-4">
          <div className="flex-1 min-w-0">
            <p className="text-xs text-red-400">{error}</p>
          </div>
          <button
            onClick={() => setError(null)}
            className="p-2 hover:scale-95 transition-transform"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M18 6L6 18" />
              <path d="M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    );
  }

  const formattedProgress = formatTime(progress);
  const formattedDuration = formatTime(duration);
  const progressPercent = duration > 0 ? (progress / duration) * 100 : 0;

  return (
    <div className="fixed bottom-0 left-0 right-0 z-50 glass-strong">
      <div className="h-0.5 bg-muted">
        <div
          className="h-full bg-foreground transition-all"
          style={{ width: `${progressPercent}%` }}
        />
      </div>
      <div className="container mx-auto px-4 py-3 flex items-center gap-4">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium truncate">{currentTrack!.title}</p>
          <p className="text-xs text-muted-foreground truncate">
            {artistName} \u00B7 {albumTitle}
          </p>
          {error && (
            <p className="text-xs text-red-400 truncate mt-0.5">{error}</p>
          )}
        </div>

        <div className="flex items-center gap-1">
          {!error && (
            <button
              onClick={isPlaying ? pause : resume}
              className="p-2 hover:scale-95 transition-transform"
            >
              {isPlaying ? (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                >
                  <rect x="6" y="4" width="4" height="16" rx="1" />
                  <rect x="14" y="4" width="4" height="16" rx="1" />
                </svg>
              ) : (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                >
                  <polygon points="6 3 20 12 6 21 6 3" />
                </svg>
              )}
            </button>
          )}

          <button
            onClick={stop}
            className="p-2 hover:scale-95 transition-transform"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="currentColor"
            >
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
          </button>
        </div>

        <div className="hidden sm:flex items-center gap-1 text-xs text-muted-foreground w-20 justify-end">
          <span>{formattedProgress}</span>
          <span>/</span>
          <span>{formattedDuration}</span>
        </div>
      </div>
    </div>
  );
}

function formatTime(seconds: number): string {
  if (!seconds || isNaN(seconds)) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
