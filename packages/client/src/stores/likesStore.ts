import { create } from 'zustand';
import { getLikes, likeTrack, unlikeTrack, type RecordLikeInput } from '@/api';
import { showError } from '@/lib/toast';
import i18n from '@/i18n';

interface LikesState {
  likedIds: Set<string>;
  loaded: boolean;
  userId: string | null;
  ensureLoaded: (userId: string) => Promise<void>;
  reset: () => void;
  isLiked: (trackId: string) => boolean;
  toggleLike: (input: RecordLikeInput) => Promise<boolean>;
}

export const useLikesStore = create<LikesState>((set, get) => ({
  likedIds: new Set<string>(),
  loaded: false,
  userId: null,

  ensureLoaded: async (userId) => {
    if (get().loaded && get().userId === userId) return;
    try {
      const { items } = await getLikes(500, 0);
      set({ likedIds: new Set(items.map((i) => i.trackId)), loaded: true, userId });
    } catch {
      set({ loaded: true, userId });
    }
  },

  reset: () => {
    set({ likedIds: new Set<string>(), loaded: false, userId: null });
  },

  isLiked: (trackId) => get().likedIds.has(trackId),

  toggleLike: async (input) => {
    const { likedIds } = get();
    const id = input.trackId;
    const wasLiked = likedIds.has(id);
    const next = new Set(likedIds);
    if (wasLiked) next.delete(id);
    else next.add(id);
    set({ likedIds: next });
    try {
      if (wasLiked) await unlikeTrack(id);
      else await likeTrack(input);
      return !wasLiked;
    } catch {
      set({ likedIds });
      showError(i18n.t('error.saveLike'));
      return wasLiked;
    }
  },
}));
