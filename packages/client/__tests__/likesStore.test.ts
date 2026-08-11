import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useLikesStore } from '../src/stores/likesStore';
import { getLikes, likeTrack, unlikeTrack } from '@/api';
import { showError } from '@/lib/toast';

vi.mock('@/api', () => ({ getLikes: vi.fn(), likeTrack: vi.fn(), unlikeTrack: vi.fn() }));
vi.mock('@/lib/toast', () => ({ showError: vi.fn() }));

const getLikesMock = getLikes as unknown as ReturnType<typeof vi.fn>;
const likeTrackMock = likeTrack as unknown as ReturnType<typeof vi.fn>;
const unlikeTrackMock = unlikeTrack as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  useLikesStore.getState().reset();
});

describe('likesStore', () => {
  it('loads liked ids for a user and is idempotent per user', async () => {
    getLikesMock.mockResolvedValue({
      items: [{ id: 1, trackId: 't1', trackTitle: 'One', trackPosition: null, albumId: null, albumTitle: null, artistName: null, albumImageUrl: null, likedAt: 'x' }],
      total: 1,
    });
    await useLikesStore.getState().ensureLoaded('u1');
    expect(useLikesStore.getState().isLiked('t1')).toBe(true);
    expect(useLikesStore.getState().isLiked('t2')).toBe(false);
    expect(useLikesStore.getState().loaded).toBe(true);
    getLikesMock.mockClear();
    await useLikesStore.getState().ensureLoaded('u1');
    expect(getLikesMock).not.toHaveBeenCalled();
  });

  it('relies on a non-fatal load failure', async () => {
    getLikesMock.mockRejectedValue(new Error('boom'));
    await useLikesStore.getState().ensureLoaded('u1');
    expect(useLikesStore.getState().loaded).toBe(true);
    expect(useLikesStore.getState().isLiked('t1')).toBe(false);
  });

  it('toggles optimistically and rolls back on failure', async () => {
    getLikesMock.mockResolvedValue({ items: [], total: 0 });
    await useLikesStore.getState().ensureLoaded('u1');

    likeTrackMock.mockResolvedValue(undefined);
    const liked = await useLikesStore.getState().toggleLike({ trackId: 't1', trackTitle: 'One' });
    expect(liked).toBe(true);
    expect(useLikesStore.getState().isLiked('t1')).toBe(true);
    expect(likeTrackMock).toHaveBeenCalledWith({ trackId: 't1', trackTitle: 'One' });

    unlikeTrackMock.mockRejectedValue(new Error('boom'));
    const now = await useLikesStore.getState().toggleLike({ trackId: 't1', trackTitle: 'One' });
    expect(now).toBe(true);
    expect(useLikesStore.getState().isLiked('t1')).toBe(true);
    expect(showError).toHaveBeenCalled();
  });

  it('reset clears liked ids', async () => {
    getLikesMock.mockResolvedValue({ items: [], total: 0 });
    await useLikesStore.getState().ensureLoaded('u1');
    useLikesStore.getState().toggleLike({ trackId: 't1', trackTitle: 'One' });
    useLikesStore.getState().reset();
    expect(useLikesStore.getState().isLiked('t1')).toBe(false);
    expect(useLikesStore.getState().loaded).toBe(false);
    expect(useLikesStore.getState().userId).toBeNull();
  });
});
