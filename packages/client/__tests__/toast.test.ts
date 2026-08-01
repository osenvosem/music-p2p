import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('sonner', () => ({
  toast: { error: vi.fn() },
}));

import { toast } from 'sonner';
import { showError } from '../src/lib/toast';

describe('showError', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows a destructive toast with the message', () => {
    showError('Playback failed');
    expect(toast.error).toHaveBeenCalledWith(
      'Playback failed',
      expect.objectContaining({ id: 'Playback failed' })
    );
  });

  it('reuses the message as the toast id so identical errors collapse to one toast', () => {
    showError('Playback failed');
    showError('Playback failed');
    expect(toast.error).toHaveBeenCalledTimes(2);
    expect(toast.error).toHaveBeenLastCalledWith(
      'Playback failed',
      expect.objectContaining({ id: 'Playback failed' })
    );
  });

  it('passes a longer duration when requested', () => {
    showError('Playback failed', { duration: 8000 });
    expect(toast.error).toHaveBeenCalledWith(
      'Playback failed',
      expect.objectContaining({ id: 'Playback failed', duration: 8000 })
    );
  });
});
