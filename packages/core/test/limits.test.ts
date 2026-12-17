import { describe, expect, it } from 'vitest';
import { HubError } from '../src/errors';
import { concurrencyLimiter, ttlCache } from '../src/limits';

describe('concurrencyLimiter', () => {
  it('refuses a call over the cap with OVERLOADED instead of waiting', async () => {
    const limiter = concurrencyLimiter(1);
    let release!: () => void;
    const first = limiter.run(() => new Promise<void>((resolve) => (release = resolve)));
    const second = limiter.run(async () => 'ran');
    await expect(second).rejects.toMatchObject({ code: 'OVERLOADED' });
    await expect(second).rejects.toBeInstanceOf(HubError);
    release();
    await first;
  });

  it('frees the slot when a task throws, so the next call runs', async () => {
    const limiter = concurrencyLimiter(1);
    await expect(limiter.run(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(limiter.active).toBe(0);
    await expect(limiter.run(async () => 'ran')).resolves.toBe('ran');
  });

  it('refuses a cap that is not a positive integer', () => {
    expect(() => concurrencyLimiter(0)).toThrow('The concurrency limit must be a positive integer.');
  });
});

describe('ttlCache', () => {
  it('returns a value before it expires and nothing after', () => {
    let now = 1000;
    const cache = ttlCache<string>(500, () => now);
    cache.set('a@sapp.edu.vn', 'jobs');
    now = 1499;
    expect(cache.get('a@sapp.edu.vn')).toBe('jobs');
    now = 1500;
    expect(cache.get('a@sapp.edu.vn')).toBeUndefined();
  });

  it('forgets a deleted key at once', () => {
    const cache = ttlCache<string>(500, () => 0);
    cache.set('k', 'v');
    cache.delete('k');
    expect(cache.get('k')).toBeUndefined();
  });
});
