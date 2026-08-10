import { describe, it, expect, vi, afterEach } from 'vitest';

describe('authClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('routes API calls to an absolute same-origin /api/auth base URL', async () => {
    // Regression guard: better-auth 1.6.26 validates baseURL with
    // `new URL(url)` and rejects relative paths like "/api/auth" with
    // "Invalid base URL", crashing the module at load (blank SPA). The
    // module must now target the absolute same-origin /api/auth URL, which
    // Vite proxies to the Express server so the session cookie flows.
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: null, error: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();

    const { authClient } = await import('@/lib/auth-client');
    await (authClient.getSession as () => Promise<unknown>)();

    expect(fetchMock).toHaveBeenCalled();
    const requested = String(fetchMock.mock.calls[0][0]);
    const url = new URL(requested);
    expect(url.protocol).toMatch(/^https?:$/);
    expect(url.origin).toBe(window.location.origin);
    expect(url.pathname).toMatch(/^\/api\/auth\//);
  });
});