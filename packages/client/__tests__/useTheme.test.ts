import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useThemeEffect } from '../src/lib/useTheme';
import { useSettingsStore } from '../src/stores/settingsStore';

function mockMatchMedia(matches: boolean) {
  const listeners = new Set<() => void>();
  const mql = {
    matches,
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (_event: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_event: string, cb: () => void) => listeners.delete(cb),
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  };
  const spy = vi.spyOn(window, 'matchMedia').mockReturnValue(mql as unknown as MediaQueryList);
  return { mql, listeners, spy };
}

describe('useThemeEffect', () => {
  beforeEach(() => {
    localStorage.clear();
    useSettingsStore.setState({ theme: 'system', resolvedTheme: 'light' });
    document.documentElement.classList.remove('dark');
    document.documentElement.style.colorScheme = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applies the resolved theme on mount', () => {
    mockMatchMedia(true);
    renderHook(() => useThemeEffect());
    expect(useSettingsStore.getState().resolvedTheme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('recomputes when the preference changes', () => {
    mockMatchMedia(false);
    renderHook(() => useThemeEffect());
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    act(() => useSettingsStore.getState().setTheme('dark'));
    expect(useSettingsStore.getState().resolvedTheme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('reacts to OS changes while in system mode', () => {
    const { mql, listeners } = mockMatchMedia(false);
    renderHook(() => useThemeEffect());
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    mql.matches = true;
    act(() => listeners.forEach((cb) => cb()));
    expect(useSettingsStore.getState().resolvedTheme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('stops tracking OS changes when an explicit theme is chosen', () => {
    const { listeners } = mockMatchMedia(false);
    renderHook(() => useThemeEffect());

    act(() => useSettingsStore.getState().setTheme('light'));
    expect(listeners.size).toBe(0);

    act(() => listeners.forEach((cb) => cb()));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('removes the matchMedia listener on unmount', () => {
    const { listeners } = mockMatchMedia(false);
    const { unmount } = renderHook(() => useThemeEffect());
    expect(listeners.size).toBe(1);

    unmount();
    expect(listeners.size).toBe(0);
  });
});
