import { describe, it, expect } from 'vitest';
import { getCorsOrigins, getProwlarrUrl, getRateLimitConfig } from '../src/config.js';

describe('getCorsOrigins', () => {
  it('defaults to localhost:3000', () => {
    expect(getCorsOrigins({} as NodeJS.ProcessEnv)).toEqual(['http://localhost:3000']);
  });

  it('parses a comma-separated allowlist', () => {
    expect(getCorsOrigins({ CORS_ORIGINS: 'http://localhost:3000, https://music.example.com' } as NodeJS.ProcessEnv))
      .toEqual(['http://localhost:3000', 'https://music.example.com']);
  });

  it('drops empty entries', () => {
    expect(getCorsOrigins({ CORS_ORIGINS: 'http://localhost:3000,,' } as NodeJS.ProcessEnv))
      .toEqual(['http://localhost:3000']);
  });
});

describe('getProwlarrUrl', () => {
  it('prefers PROWLARR_URL over PROWLARR_API_URL', () => {
    expect(getProwlarrUrl({ PROWLARR_URL: 'http://a', PROWLARR_API_URL: 'http://b' } as NodeJS.ProcessEnv)).toBe('http://a');
  });

  it('falls back to PROWLARR_API_URL', () => {
    expect(getProwlarrUrl({ PROWLARR_API_URL: 'http://b' } as NodeJS.ProcessEnv)).toBe('http://b');
  });

  it('defaults to the LAN default when neither is set', () => {
    expect(getProwlarrUrl({} as NodeJS.ProcessEnv)).toBe('http://192.168.8.100:9696');
  });
});

describe('getRateLimitConfig', () => {
  it('configures a global and a stricter play limiter', () => {
    const cfg = getRateLimitConfig();
    expect(cfg.global.limit).toBe(300);
    expect(cfg.global.windowMs).toBe(15 * 60 * 1000);
    expect(cfg.play.limit).toBe(30);
    expect(cfg.play.windowMs).toBe(15 * 60 * 1000);
  });
});
