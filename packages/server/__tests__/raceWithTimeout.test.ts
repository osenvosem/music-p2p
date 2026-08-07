import { describe, it, expect, vi, afterEach } from 'vitest';
import { raceWithTimeout } from '../src/utils/raceWithTimeout.js';

afterEach(() => { vi.useRealTimers(); });

describe('raceWithTimeout', () => {
  it('resolves with the promise result when it wins', async () => {
    await expect(raceWithTimeout(Promise.resolve(42), 1000)).resolves.toBe(42);
  });

  it('rejects with the timeout error when the promise is slow', async () => {
    vi.useFakeTimers();
    const slow = new Promise<number>(() => {});
    const p = raceWithTimeout(slow, 500, 'seed timeout');
    const assertion = expect(p).rejects.toThrow('seed timeout');
    await vi.advanceTimersByTimeAsync(500);
    await assertion;
  });

  it('clears the losing timer when the promise resolves first', async () => {
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    await expect(raceWithTimeout(Promise.resolve(7), 500)).resolves.toBe(7);
    expect(clearSpy).toHaveBeenCalled();
  });
});
