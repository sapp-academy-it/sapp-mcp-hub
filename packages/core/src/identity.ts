import { createHash, timingSafeEqual } from 'node:crypto';

/** Who is calling. Taken from an authenticated source only, never from tool arguments. */
export interface Identity {
  email: string;
}

export type HeaderBag = Record<string, string | string[] | undefined>;

/** Turns request headers into an identity, or null when the caller is not authenticated. */
export interface IdentityResolver {
  resolve(headers: HeaderBag): Identity | null;
}

export interface HeaderIdentityOptions {
  /** Secret shared between the hub and its client (LibreChat). */
  sharedKey: string;
  /** Only emails of this exact domain are accepted, for example "sapp.edu.vn". */
  allowedDomain: string;
  keyHeader?: string;
  emailHeader?: string;
}

export const DEFAULT_KEY_HEADER = 'x-hub-key';
export const DEFAULT_EMAIL_HEADER = 'x-user-email';
export const MIN_SHARED_KEY_LENGTH = 16;

const EMAIL_PATTERN = /^[a-z0-9._%+-]+@([a-z0-9-]+\.)+[a-z]{2,}$/;

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function single(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string') return null;
  return value;
}

/**
 * Identity from two headers: a shared key proving the request comes from the trusted client,
 * and the user's email that the client fills in.
 */
export function headerIdentity(options: HeaderIdentityOptions): IdentityResolver {
  if (options.sharedKey.length < MIN_SHARED_KEY_LENGTH) {
    throw new Error(`The shared key must be at least ${MIN_SHARED_KEY_LENGTH} characters.`);
  }
  const domain = options.allowedDomain.trim().toLowerCase();
  if (!domain) throw new Error('The allowed email domain must not be empty.');

  const expected = digest(options.sharedKey);
  const keyHeader = (options.keyHeader ?? DEFAULT_KEY_HEADER).toLowerCase();
  const emailHeader = (options.emailHeader ?? DEFAULT_EMAIL_HEADER).toLowerCase();

  return {
    resolve(headers) {
      const key = single(headers[keyHeader]);
      // Compare digests so that keys of any length take the same time.
      if (key === null || !timingSafeEqual(digest(key), expected)) return null;

      const raw = single(headers[emailHeader]);
      if (raw === null) return null;
      const email = raw.trim().toLowerCase();
      if (!EMAIL_PATTERN.test(email)) return null;
      if (email.slice(email.indexOf('@') + 1) !== domain) return null;
      return { email };
    },
  };
}
