// Draws the page card: the TalentHub page in a sandboxed frame, under a bar with the "Open in TalentHub" button.
//
// The page is TalentHub's own code. It runs in an iframe with `sandbox="allow-scripts"` only: no same origin, so it
// cannot read or change this card's document; no top navigation, popups or forms. The card's MCP Apps connection
// listens to `window.parent` only, so a message the page posts is not taken as the host's. A message the page posts to
// `window.top` reaches the host itself, which must check its source (the MCP Apps host bridge does). What the
// card does for the page is run its `google.script.run` calls through the hub and ask the host to open a web link, right after a person
// acted in the page (see card.ts).

import { readPageMeta } from './meta';
import { CHECKING_MESSAGE } from './protocol';

/** What a tool call answers, as the card receives it. */
export interface CardResult {
  isError?: boolean;
  content?: unknown;
  structuredContent?: unknown;
  _meta?: unknown;
}

/** The link if it is an http or https address, else nothing: a card never opens another scheme. */
export function safeLink(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const GENERIC_ERROR = 'Đã có lỗi khi xử lý yêu cầu.';

/** The sandbox of the frame the page runs in: its scripts run, nothing else is allowed. */
export const PAGE_SANDBOX = 'allow-scripts';

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function firstText(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const block = content.find((c) => typeof c === 'object' && c !== null && (c as { type?: unknown }).type === 'text');
  const text = (block as { text?: unknown } | undefined)?.text;
  return typeof text === 'string' && text.trim() !== '' ? text : undefined;
}

export function renderLoading(root: HTMLElement): void {
  root.replaceChildren(el(root.ownerDocument, 'p', 'notice', 'Đang mở trang TalentHub…'));
}

/**
 * Draws a result into root: an error as its message, a page in its sandboxed frame. `open` is called with the
 * TalentHub link when the user presses the button; the card never navigates by itself.
 */
export function renderPage(root: HTMLElement, result: CardResult, open: (url: string) => void): void {
  const doc = root.ownerDocument;
  if (result.isError) {
    root.replaceChildren(el(doc, 'p', 'notice error', firstText(result.content) ?? GENERIC_ERROR));
    return;
  }
  const { html, link } = readPageMeta(result._meta);
  if (html === undefined) {
    root.replaceChildren(el(doc, 'p', 'notice error', GENERIC_ERROR));
    return;
  }

  const bar = el(doc, 'header', 'bar');
  bar.append(el(doc, 'h1', undefined, 'TalentHub'));
  const safe = safeLink(link);
  if (safe) {
    const button = el(doc, 'button', 'btn', 'Mở trong TalentHub');
    button.type = 'button';
    button.addEventListener('click', () => open(safe));
    bar.append(button);
  }

  const frame = el(doc, 'iframe', 'page');
  frame.setAttribute('sandbox', PAGE_SANDBOX);
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.title = 'Trang TalentHub';
  // srcdoc is a property: the page is parsed in the frame's own document, never into this one.
  frame.srcdoc = html;
  root.replaceChildren(bar, frame);
}

/** Shown above the page while the card asks TalentHub what became of a press; `on` false takes it away. */
export function renderChecking(root: HTMLElement, on: boolean): void {
  root.querySelector('.checking')?.remove();
  if (on) root.insertBefore(el(root.ownerDocument, 'p', 'notice checking', CHECKING_MESSAGE), root.querySelector('iframe'));
}

/** Shown when the host would not open the link: the address as text, so the user can copy it. */
export function renderLinkFailed(root: HTMLElement, url: string): void {
  const doc = root.ownerDocument;
  root.querySelector('.link-failed')?.remove();
  const note = el(doc, 'p', 'notice error link-failed', 'Khung chat không mở được liên kết. Địa chỉ: ');
  note.append(el(doc, 'span', 'mono', url));
  root.insertBefore(note, root.querySelector('iframe'));
}
