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

  describe('combined key header (<key>:<email>, no email header)', () => {
    const only = (value: string | string[] | undefined) => ({ 'x-hub-key': value });

    it('accepts the right key and an email of the allowed domain', () => {
      expect(resolver.resolve(only(`${KEY}:ta.lead@sapp.edu.vn`))).toEqual({ email: 'ta.lead@sapp.edu.vn' });
    });

    it('normalises an email part with uppercase letters and surrounding spaces', () => {
      expect(resolver.resolve(only(`${KEY}:  TA.Lead@SAPP.edu.vn `))).toEqual({ email: 'ta.lead@sapp.edu.vn' });
    });

    it('splits at the last colon, so a key holding ":" and "#" still works', () => {
      const odd = 'ab:cd#ef:0123456789xyz';
      const oddResolver = headerIdentity({ sharedKey: odd, allowedDomain: 'sapp.edu.vn' });
      expect(oddResolver.resolve(only(`${odd}:ta.lead@sapp.edu.vn`))).toEqual({ email: 'ta.lead@sapp.edu.vn' });
      expect(oddResolver.resolve(headers(odd, 'ta.lead@sapp.edu.vn'))).toEqual({ email: 'ta.lead@sapp.edu.vn' });
      expect(oddResolver.resolve(only(odd))).toBeNull();
    });

    it.each([
      ['the key alone', KEY],
      ['the key and an empty email', `${KEY}:`],
      ['only a colon', ':'],
      ['an empty value', ''],
      ['an email with no key', ':ta.lead@sapp.edu.vn'],
      ['a wrong key', `${'x'.repeat(32)}:ta.lead@sapp.edu.vn`],
      ['a prefix of the key', `${KEY.slice(0, 20)}:ta.lead@sapp.edu.vn`],
      ['the key with extra characters', `${KEY}extra:ta.lead@sapp.edu.vn`],
      ['another domain', `${KEY}:someone@gmail.com`],
      ['a look-alike domain', `${KEY}:x@sapp.edu.vn.evil.com`],
      ['two @ in the email part', `${KEY}:a@b@sapp.edu.vn`],
      ['the header sent twice', [`${KEY}:a@sapp.edu.vn`, `${KEY}:a@sapp.edu.vn`]],
      ['the header sent twice, joined by Node into one value', `${KEY}:a@sapp.edu.vn, ${KEY}:b@sapp.edu.vn`],
    ])('refuses %s', (_label, value) => {
      expect(resolver.resolve(only(value))).toBeNull();
    });
  });

  describe('the two forms do not mix', () => {
    it('reads a combined value as a plain key when the email header is present, and refuses it', () => {
      expect(resolver.resolve(headers(`${KEY}:ta.lead@sapp.edu.vn`, 'ta.lead@sapp.edu.vn'))).toBeNull();
    });

    it('takes the email from the email header, never from the key header, in the two-header form', () => {
      expect(resolver.resolve(headers(KEY, 'b@sapp.edu.vn'))).toEqual({ email: 'b@sapp.edu.vn' });
    });

    it.each([
      ['empty', ''],
      ['sent twice', ['a@sapp.edu.vn', 'b@sapp.edu.vn']],
      ['sent twice, joined by Node into one value', 'a@sapp.edu.vn, b@sapp.edu.vn'],
    ])('does not fall back to the combined form when the email header is %s', (_label, email) => {
      expect(resolver.resolve(headers(`${KEY}:ta.lead@sapp.edu.vn`, email))).toBeNull();
    });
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
