import { describe, it, expect } from 'vitest';
import { AxiosError } from 'axios';
import { isRetryableError } from '../src/services/metadataClient.js';

function makeError(code?: string, status?: number): AxiosError {
  const err = new AxiosError('boom', code);
  if (status !== undefined) {
    (err as any).response = { status, data: {}, headers: {}, config: {}, statusText: '', request: {} };
  }
  return err;
}

describe('isRetryableError', () => {
  it('returns true for HTTP 503/429/502', () => {
    expect(isRetryableError(makeError(undefined, 503))).toBe(true);
    expect(isRetryableError(makeError(undefined, 429))).toBe(true);
    expect(isRetryableError(makeError(undefined, 502))).toBe(true);
  });

  it('returns true for transient network errors (no response)', () => {
    expect(isRetryableError(makeError('ECONNABORTED'))).toBe(true);
    expect(isRetryableError(makeError('ERR_NETWORK'))).toBe(true);
    expect(isRetryableError(makeError('ECONNRESET'))).toBe(true);
    expect(isRetryableError(makeError('ETIMEDOUT'))).toBe(true);
    expect(isRetryableError(makeError('EPIPE'))).toBe(true);
  });

  it('returns false for non-retryable errors', () => {
    expect(isRetryableError(makeError(undefined, 404))).toBe(false);
    expect(isRetryableError(makeError('ERR_BAD_REQUEST'))).toBe(false);
    expect(isRetryableError(new Error('boom'))).toBe(false);
    expect(isRetryableError(null)).toBe(false);
  });
});
