// What the page tool sends its card in the result's `_meta`: the TalentHub page and the web app's address. Shared by
// the connector (which writes it) and the card (which reads it); no DOM here, so server code may import it.
// The page holds candidate data: it travels in `_meta` only, which hosts give to the card and not to the model.

export interface PageMeta {
  /** The TalentHub web app page, built by TalentHub for the user who asked. */
  html: string;
  /** The TalentHub web app, offered as a button above the page. */
  link: string;
  /** Lets this page's card run actions as the user who opened it; the model never gets it. */
  token: string;
}

/** The `_meta` key of the page card's metadata. */
export const PAGE_META_KEY = 'sapp/talenthub-page';

/** The page card's metadata from a result's `_meta`, or nothing when it is missing or malformed. */
export function readPageMeta(meta: unknown): { html?: string; link?: unknown; token?: string } {
  if (typeof meta !== 'object' || meta === null) return {};
  const value = (meta as Record<string, unknown>)[PAGE_META_KEY];
  if (typeof value !== 'object' || value === null) return {};
  const { html, link, token } = value as { html?: unknown; link?: unknown; token?: unknown };
  return { html: typeof html === 'string' && html !== '' ? html : undefined, link, token: typeof token === 'string' ? token : undefined };
}
