import { describe, expect, it } from 'vitest';
import { headerIdentity } from '../src/identity';

const KEY = 'k'.repeat(32);
const resolver = headerIdentity({ sharedKey: KEY, allowedDomain: 'sapp.edu.vn' });

function headers(key: string | string[] | undefined, email: string | string[] | undefined) {
  return { 'x-hub-key': key, 'x-user-email': email };
}

describe('headerIdentity', () => {
  it('accepts the right key and an email of the allowed domain', () => {
    expect(resolver.resolve(headers(KEY, 'ta.lead@sapp.edu.vn'))).toEqual({ email: 'ta.lead@sapp.edu.vn' });
  });

  it('normalises an email with uppercase letters and surrounding spaces', () => {
    expect(resolver.resolve(headers(KEY, '  TA.Lead@SAPP.edu.vn '))).toEqual({ email: 'ta.lead@sapp.edu.vn' });
  });

  it.each([
    ['a missing key', undefined],
    ['an empty key', ''],
    ['a wrong key of the same length', 'x'.repeat(32)],
    ['a shorter key', KEY.slice(0, 10)],
    ['a longer key', KEY + 'extra'],
    ['the key sent twice', [KEY, KEY]],
  ])('refuses %s', (_label, key) => {
    expect(resolver.resolve(headers(key, 'ta.lead@sapp.edu.vn'))).toBeNull();
  });

  it.each([
    ['a missing email', undefined],
    ['an empty email', ''],
    ['two addresses in one header', 'a@sapp.edu.vn, b@sapp.edu.vn'],
    ['the header sent twice', ['a@sapp.edu.vn', 'b@sapp.edu.vn']],
    ['another domain', 'someone@gmail.com'],
    ['a look-alike domain with the allowed one as prefix', 'x@sapp.edu.vn.evil.com'],
    ['a look-alike domain with the allowed one as suffix', 'x@evil-sapp.edu.vn'],
    ['a subdomain of the allowed domain', 'x@mail.sapp.edu.vn'],
    ['no local part', '@sapp.edu.vn'],
    ['unicode in the local part', 'nguyễn@sapp.edu.vn'],
  ])('refuses %s', (_label, email) => {
    expect(resolver.resolve(headers(KEY, email))).toBeNull();
  });

  it('refuses to start with a shared key shorter than 16 characters', () => {
    expect(() => headerIdentity({ sharedKey: 'short', allowedDomain: 'sapp.edu.vn' })).toThrow(
      'The shared key must be at least 16 characters.',
    );
  });

  it('refuses to start with an empty shared key', () => {
    expect(() => headerIdentity({ sharedKey: '', allowedDomain: 'sapp.edu.vn' })).toThrow(
      'The shared key must be at least 16 characters.',
    );
  });
});
