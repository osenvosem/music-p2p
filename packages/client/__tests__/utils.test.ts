import { describe, it, expect } from 'vitest';

describe('formatTime', () => {
  function formatTime(seconds: number): string {
    if (!seconds || isNaN(seconds)) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }

  it('should format 0 seconds', () => {
    expect(formatTime(0)).toBe('0:00');
  });

  it('should format seconds less than a minute', () => {
    expect(formatTime(45)).toBe('0:45');
  });

  it('should format minutes and seconds', () => {
    expect(formatTime(245)).toBe('4:05');
  });

  it('should handle NaN', () => {
    expect(formatTime(NaN)).toBe('0:00');
  });

  it('should handle large durations', () => {
    expect(formatTime(3661)).toBe('61:01');
  });
});

describe('Track matching algorithm', () => {
  function normalizeTrackTitle(title: string): string {
    return title
      .toLowerCase()
      .replace(/['"]/g, '')
      .replace(/\([^)]*\)/g, '')
      .replace(/[0-9]+\s*-?\s*/g, '')
      .replace(/[\-_]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  it('should normalize track with number prefix', () => {
    expect(normalizeTrackTitle('01 - Hello World')).toBe('hello world');
  });

  it('should remove parenthetical content', () => {
    expect(normalizeTrackTitle('Song (Radio Edit)')).toBe('song');
  });

  it('should handle dashes and underscores', () => {
    expect(normalizeTrackTitle('My-Great_Song')).toBe('my great song');
  });
});
