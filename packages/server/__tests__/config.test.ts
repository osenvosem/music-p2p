import { describe, it, expect } from 'vitest';
import { getCorsOrigins } from '../src/config.js';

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
