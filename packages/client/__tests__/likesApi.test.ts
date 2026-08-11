import { describe, it, expect, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('axios', () => ({
  default: { create: vi.fn(() => ({ get: mocks.get, post: mocks.post, delete: mocks.delete })) },
}));

import { getLikes, likeTrack, unlikeTrack } from '@/api';

describe('likes api', () => {
  it('getLikes hits GET /likes with limit/offset', async () => {
    mocks.get.mockResolvedValueOnce({ data: { items: [], total: 0 } });
    await getLikes(500, 0);
    expect(mocks.get).toHaveBeenCalledWith('/likes', { params: { limit: 500, offset: 0 } });
  });

  it('likeTrack posts to /likes and unlikeTrack deletes by trackId', async () => {
    mocks.post.mockResolvedValueOnce({ data: {} });
    mocks.delete.mockResolvedValueOnce({ data: {} });
    await likeTrack({ trackId: 't1', trackTitle: 'One' });
    await unlikeTrack('t1');
    expect(mocks.post).toHaveBeenCalledWith('/likes', { trackId: 't1', trackTitle: 'One' });
    expect(mocks.delete).toHaveBeenCalledWith('/likes/t1');
  });
});
