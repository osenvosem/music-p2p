import { describe, it, expect, beforeEach } from 'vitest';
import { useSettingsStore, loadVisibleTypes } from '../src/stores/settingsStore';
import type { ReleaseType } from '@music-p2p/shared';

const KEY = 'settings:discographyTypes';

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
