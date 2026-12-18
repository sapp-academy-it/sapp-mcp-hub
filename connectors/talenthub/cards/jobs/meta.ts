// What a job-list tool tells its card beside the data, in the result's `_meta`. Shared by the connector (which
// writes it) and the card (which reads it); no DOM here, so server code may import it.

/** Which tool the card is showing: the heading and the empty message depend on it. */
export type CardMode = { kind: 'jobs' } | { kind: 'overdue'; withinDays: number };

export interface CardMeta {
  mode: CardMode;
  /** The TalentHub web app, so the card can offer it even when no job is listed. */
  link: string;
}

/** The `_meta` key of the card's metadata. */
export const CARD_META_KEY = 'sapp/talenthub-card';

const isWindow = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 60;

/** The card's metadata from a result's `_meta`, keeping only well-formed parts. */
export function readCardMeta(meta: unknown): { mode?: CardMode; link?: unknown } {
  if (typeof meta !== 'object' || meta === null) return {};
  const value = (meta as Record<string, unknown>)[CARD_META_KEY];
  if (typeof value !== 'object' || value === null) return {};
  const { mode, link } = value as { mode?: unknown; link?: unknown };
  let parsed: CardMode | undefined;
  if (typeof mode === 'object' && mode !== null) {
    const m = mode as { kind?: unknown; withinDays?: unknown };
    if (m.kind === 'jobs') parsed = { kind: 'jobs' };
    else if (m.kind === 'overdue' && isWindow(m.withinDays)) parsed = { kind: 'overdue', withinDays: m.withinDays };
  }
  return { mode: parsed, link };
}
