// The capability that lets a page's card run actions. `talenthub_page_action` is hidden from the assistant's tool list,
// but a tool call by name is served to anyone; so `talenthub_open_page` gives the card, in `_meta` (which the model
// never gets), a token that names the user and an expiry, and the action tool refuses a call without a good one.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { TOKEN_PATTERN } from '../cards/page/protocol';

/** How long a token lives: a page open longer than this must be opened again. */
export const TOKEN_TTL_MS = 30 * 60 * 1000;

export interface PageTokens {
  /** A token for this user, valid for TOKEN_TTL_MS. */
  mint(email: string): string;
  /** Whether `token` was minted here for exactly this user and has not expired. */
  verify(token: unknown, email: string): boolean;
}

/** Tokens signed with a key of 32 random bytes kept in memory only: a restart ends every token. */
export function pageTokens(now: () => number = Date.now): PageTokens {
  const key = randomBytes(32);
  const sign = (email: string, expiresAt: string) => createHmac('sha256', key).update(`${email}\n${expiresAt}`).digest('hex');
  return {
    mint(email) {
      const expiresAt = String(now() + TOKEN_TTL_MS);
      return `${expiresAt}.${sign(email, expiresAt)}`;
    },
    verify(token, email) {
      if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return false;
      const [expiresAt = '', mac = ''] = token.split('.');
      const good = Buffer.from(sign(email, expiresAt), 'hex');
      const given = Buffer.from(mac, 'hex');
      // Constant time; both are 32 bytes here because the pattern fixed the length.
      return given.length === good.length && timingSafeEqual(given, good) && Number(expiresAt) > now();
    },
  };
}
