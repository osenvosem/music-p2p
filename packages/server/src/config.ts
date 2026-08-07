import type { Options } from 'express-rate-limit';

export function getCorsOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.CORS_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// Prowlarr URL: `.env` historically used PROWLARR_API_URL, `.env.example`
// used PROWLARR_URL. Accept both, preferring the documented PROWLARR_URL.
export function getProwlarrUrl(env: NodeJS.ProcessEnv = process.env): string {
  return env.PROWLARR_URL || env.PROWLARR_API_URL || 'http://192.168.8.100:9696';
}

export function getRateLimitConfig(env: NodeJS.ProcessEnv = process.env): { global: Partial<Options>; play: Partial<Options> } {
  const parseLimit = (raw: string | undefined, fallback: number): number => {
    if (!raw) return fallback;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  const base: Partial<Options> = {
    standardHeaders: 'draft-6',
    validate: { xForwardedForHeader: false },
  };
  return {
    global: { ...base, windowMs: 15 * 60 * 1000, limit: parseLimit(env.RATE_LIMIT_GLOBAL, 300) },
    play: {
      ...base,
      windowMs: 15 * 60 * 1000,
      limit: parseLimit(env.RATE_LIMIT_PLAY, 30),
      // Happy-path playback (successful /play + /preload responses) shouldn't
      // count against the window; only 4xx/5xx responses do.
      skipSuccessfulRequests: true,
      requestWasSuccessful: (_req, res) => res.statusCode < 400,
    },
  };
}
