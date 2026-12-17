import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

const KEY = 'k'.repeat(32);
const BASE = { HUB_SHARED_KEY: KEY, HUB_CONNECTORS: 'example' };

describe('loadConfig', () => {
  it('applies the defaults', () => {
    const config = loadConfig(BASE);
    expect(config).toEqual({
      PORT: 8080,
      HUB_SHARED_KEY: KEY,
      HUB_ALLOWED_EMAIL_DOMAIN: 'sapp.edu.vn',
      HUB_CONNECTORS: ['example'],
      HUB_MAX_CONCURRENT: 20,
      HUB_BODY_LIMIT: '1mb',
    });
  });

  it('splits HUB_CONNECTORS and drops blanks', () => {
    expect(loadConfig({ HUB_SHARED_KEY: KEY, HUB_CONNECTORS: ' example, ,talenthub ' }).HUB_CONNECTORS).toEqual([
      'example',
      'talenthub',
    ]);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['only commas and spaces', ' , ,'],
  ])('refuses HUB_CONNECTORS that is %s, instead of serving every connector', (_label, value) => {
    expect(() => loadConfig({ HUB_SHARED_KEY: KEY, HUB_CONNECTORS: value })).toThrow(
      'HUB_CONNECTORS: HUB_CONNECTORS is required: the comma-separated connector ids to serve.',
    );
  });

  it('refuses to start without a shared key', () => {
    expect(() => loadConfig({})).toThrow('HUB_SHARED_KEY: HUB_SHARED_KEY is required.');
  });

  it('refuses a shared key shorter than 16 characters', () => {
    expect(() => loadConfig({ HUB_SHARED_KEY: 'short' })).toThrow(
      'HUB_SHARED_KEY: HUB_SHARED_KEY must be at least 16 characters.',
    );
  });

  it('refuses a port that is not a number', () => {
    expect(() => loadConfig({ ...BASE, PORT: 'eighty' })).toThrow('- PORT:');
  });
});

describe('HUB_BODY_LIMIT', () => {
  it('accepts a size in kb or mb', () => {
    expect(loadConfig({ ...BASE, HUB_BODY_LIMIT: '512kb' }).HUB_BODY_LIMIT).toBe('512kb');
  });

  it.each(['1m', '1', '0mb', 'abc', '-1mb'])('refuses %j, which would make every request fail or mean something else', (value) => {
    expect(() => loadConfig({ ...BASE, HUB_BODY_LIMIT: value })).toThrow(
      'HUB_BODY_LIMIT: HUB_BODY_LIMIT must be a size in kb or mb, like 512kb or 1mb.',
    );
  });
});
