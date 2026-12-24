import { createHash, timingSafeEqual } from 'node:crypto';

/** Who is calling. Taken from an authenticated source only, never from tool arguments. */
export interface Identity {
  email: string;
}

export type HeaderBag = Record<string, string | string[] | undefined>;

/** Turns request headers into an identity, or null when the caller is not authenticated. */
export interface IdentityResolver {
  resolve(headers: HeaderBag): Identity | null;
  /**
   * Whether the request carries the right shared key, whatever its email. A caller with the key but no usable email
   * (a client probing the server before any user exists) may be served the handshake and the fixed tool list only.
   */
  hasKey?(headers: HeaderBag): boolean;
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
 * Splits a combined key header value, `<shared key>:<email>`, at its last `:`.
 * An email never contains `:`, so a shared key that contains one still splits right.
 */
function splitCombined(value: string): { key: string; email: string } | null {
  const at = value.lastIndexOf(':');
  if (at < 0) return null;
  return { key: value.slice(0, at), email: value.slice(at + 1) };
}

/**
 * Identity from headers, in one of two forms that never mix:
 * - two headers (librechat.yaml): the key header holds the shared key alone, the email header the user's email;
 * - one header (an MCP server made in the LibreChat UI, which sets one fixed header): the key header holds
 *   `<shared key>:<email>`. This form applies only when the email header is absent altogether.
 * The shared key proves the request comes from the trusted client; the email is then checked the same way in both.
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

  // Compare digests so that keys of any length take the same time.
  const matches = (key: string) => timingSafeEqual(digest(key), expected);

  return {
    hasKey(headers) {
      const keyValue = single(headers[keyHeader]);
      if (keyValue === null) return false;
      if (headers[emailHeader] !== undefined) return matches(keyValue);
      // No email header: the plain key, or the combined form with an email part that may not be usable.
      if (matches(keyValue)) return true;
      const combined = splitCombined(keyValue);
      return combined !== null && matches(combined.key);
    },
    resolve(headers) {
      const keyValue = single(headers[keyHeader]);
      if (keyValue === null) return null;

      let key: string;
      let raw: string | null;
      if (headers[emailHeader] === undefined) {
        const combined = splitCombined(keyValue);
        if (combined === null) return null;
        key = combined.key;
        raw = combined.email;
      } else {
        key = keyValue;
        raw = single(headers[emailHeader]);
      }

      if (!matches(key)) return null;
      if (raw === null) return null;
      const email = raw.trim().toLowerCase();
      if (!EMAIL_PATTERN.test(email)) return null;
      if (email.slice(email.indexOf('@') + 1) !== domain) return null;
      return { email };
    },
  };
}
