import { describe, it, expect, vi, beforeEach } from 'vitest';
import { resolveTheme, applyTheme, subscribeToSystemChanges } from '../src/lib/theme';

describe('resolveTheme', () => {
  it('maps system to dark when prefersDark is true', () => {
    expect(resolveTheme('system', true)).toBe('dark');
  });

  it('maps system to light when prefersDark is false', () => {
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('passes explicit light through regardless of prefersDark', () => {
    expect(resolveTheme('light', true)).toBe('light');
  });

  it('passes explicit dark through regardless of prefersDark', () => {
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});

describe('applyTheme', () => {
  beforeEach(() => {
    document.documentElement.classList.remove('dark');
    document.documentElement.style.colorScheme = '';
  });

  it('adds the dark class and sets color-scheme dark', () => {
    applyTheme('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('removes the dark class and sets color-scheme light', () => {
    applyTheme('dark');
    applyTheme('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');
  });
});

describe('subscribeToSystemChanges', () => {
  const mql = { addEventListener: vi.fn(), removeEventListener: vi.fn() };

  beforeEach(() => {
    mql.addEventListener.mockClear();
    mql.removeEventListener.mockClear();
  });

  it('registers a change listener only for the system preference', () => {
    const spy = vi.spyOn(window, 'matchMedia').mockReturnValue(mql as unknown as MediaQueryList);
    const onChange = vi.fn();
    const unsubscribe = subscribeToSystemChanges('system', onChange);
    expect(mql.addEventListener).toHaveBeenCalledWith('change', onChange);
    unsubscribe();
    expect(mql.removeEventListener).toHaveBeenCalledWith('change', onChange);
    spy.mockRestore();
  });

  it('does not register a listener for explicit themes', () => {
    const spy = vi.spyOn(window, 'matchMedia').mockReturnValue(mql as unknown as MediaQueryList);
    const unsubscribe = subscribeToSystemChanges('dark', vi.fn());
    expect(mql.addEventListener).not.toHaveBeenCalled();
    unsubscribe();
    spy.mockRestore();
  });
});
