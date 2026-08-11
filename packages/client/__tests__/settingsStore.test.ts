import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useSettingsStore, loadVisibleTypes, loadTheme } from '../src/stores/settingsStore';
import type { ReleaseType } from '@music-p2p/shared';

const KEY = 'settings:discographyTypes';
const THEME_KEY = 'settings:theme';

beforeEach(() => {
  localStorage.clear();
  useSettingsStore.setState({ visibleReleaseTypes: [] });
});

describe('settingsStore', () => {
  it('defaults to no visible types when storage is absent', () => {
    expect(useSettingsStore.getState().visibleReleaseTypes).toEqual([]);
  });

  it('toggles a type on then off', () => {
    useSettingsStore.getState().toggleReleaseType('live');
    expect(useSettingsStore.getState().visibleReleaseTypes).toEqual(['live']);
    useSettingsStore.getState().toggleReleaseType('live');
    expect(useSettingsStore.getState().visibleReleaseTypes).toEqual([]);
  });

  it('persists the selection to localStorage', () => {
    useSettingsStore.getState().toggleReleaseType('live');
    expect(JSON.parse(localStorage.getItem(KEY) ?? '[]')).toEqual(['live']);
  });

  it('loads an existing selection from localStorage', () => {
    localStorage.setItem(KEY, JSON.stringify(['single', 'ep']));
    expect(loadVisibleTypes()).toEqual(['single', 'ep']);
  });

  it('ignores toggling the album type', () => {
    useSettingsStore.getState().toggleReleaseType('album' as ReleaseType);
    expect(useSettingsStore.getState().visibleReleaseTypes).toEqual([]);
  });

  it('setVisibleTypes replaces the selection and persists it', () => {
    useSettingsStore.getState().setVisibleTypes(['live', 'ep']);
    expect(useSettingsStore.getState().visibleReleaseTypes).toEqual(['live', 'ep']);
    expect(JSON.parse(localStorage.getItem(KEY) ?? '[]')).toEqual(['live', 'ep']);
  });

  it('setVisibleTypes drops the album slug and unknown slugs', () => {
    useSettingsStore.getState().setVisibleTypes(['album', 'bogus', 'live'] as ReleaseType[]);
    expect(useSettingsStore.getState().visibleReleaseTypes).toEqual(['live']);
  });
});

describe('loadVisibleTypes', () => {
  it('returns an empty array when storage is absent', () => {
    expect(loadVisibleTypes()).toEqual([]);
  });

  it('returns an empty array when stored JSON is invalid', () => {
    localStorage.setItem(KEY, '{not json');
    expect(loadVisibleTypes()).toEqual([]);
  });

  it('drops non-array and unknown values, and the album slug', () => {
    localStorage.setItem(KEY, JSON.stringify(['album', 'bogus', 'live', 42]));
    expect(loadVisibleTypes()).toEqual(['live']);
  });

  it('returns an empty array when the stored value is a non-array', () => {
    localStorage.setItem(KEY, JSON.stringify(42));
    expect(loadVisibleTypes()).toEqual([]);
  });
});

describe('settingsStore theme', () => {
  beforeEach(() => {
    localStorage.clear();
    useSettingsStore.setState({ theme: 'system', resolvedTheme: 'light' });
  });

  it('defaults theme to system when storage is absent', async () => {
    vi.resetModules();
    const { useSettingsStore: freshStore } = await import('../src/stores/settingsStore');
    expect(freshStore.getState().theme).toBe('system');
  });

  it('initializes theme from a stored value on module load', async () => {
    localStorage.setItem(THEME_KEY, 'dark');
    vi.resetModules();
    const { useSettingsStore: freshStore } = await import('../src/stores/settingsStore');
    expect(freshStore.getState().theme).toBe('dark');
  });

  it('initializes resolvedTheme from the system query on module load', async () => {
    vi.resetModules();
    const { useSettingsStore: freshStore } = await import('../src/stores/settingsStore');
    expect(freshStore.getState().resolvedTheme).toBe('light');

    localStorage.setItem(THEME_KEY, 'dark');
    vi.resetModules();
    const { useSettingsStore: darkStore } = await import('../src/stores/settingsStore');
    expect(darkStore.getState().resolvedTheme).toBe('dark');
  });

  it('setTheme updates state and persists to localStorage', () => {
    useSettingsStore.getState().setTheme('dark');
    expect(useSettingsStore.getState().theme).toBe('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
  });

  it('setResolvedTheme updates the derived theme', () => {
    useSettingsStore.getState().setResolvedTheme('dark');
    expect(useSettingsStore.getState().resolvedTheme).toBe('dark');
  });
});

describe('loadTheme', () => {
  it('returns system when storage is absent', () => {
    expect(loadTheme()).toBe('system');
  });

  it('returns the stored value when it is valid', () => {
    localStorage.setItem(THEME_KEY, 'light');
    expect(loadTheme()).toBe('light');
  });

  it('falls back to system for unknown values', () => {
    localStorage.setItem(THEME_KEY, 'neon');
    expect(loadTheme()).toBe('system');
  });

  it('falls back to system for invalid JSON-ish content', () => {
    localStorage.setItem(THEME_KEY, '{broken');
    expect(loadTheme()).toBe('system');
  });
});
