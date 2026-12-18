// Draws the job card from a tool result. Every value from the result is set as text, never as HTML.

import { readCardMeta, type CardMode } from './meta';

export type { CardMode } from './meta';

/** The part of a tool result the card reads. */
export interface CardResult {
  isError?: boolean;
  content?: unknown;
  structuredContent?: unknown;
  _meta?: unknown;
}

export interface JobRow {
  title: string;
  division: string;
  status: string;
  headcount: number;
  dueOn: string | null;
  daysLeft: number | null;
  link?: string;
}

const GENERIC_ERROR = 'Đã có lỗi khi xử lý yêu cầu.';
const DAYS_SOON = 7;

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

const isText = (v: unknown): v is string => typeof v === 'string';
const isNumberOrNull = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v));

/** The jobs of a result, or undefined when the result does not have the shape the tools send. */
export function readJobs(structured: unknown): JobRow[] | undefined {
  if (typeof structured !== 'object' || structured === null) return undefined;
  const jobs = (structured as { jobs?: unknown }).jobs;
  if (!Array.isArray(jobs)) return undefined;
  const rows: JobRow[] = [];
  for (const job of jobs) {
    if (typeof job !== 'object' || job === null) return undefined;
    const j = job as Record<string, unknown>;
    if (!isText(j.title) || !isText(j.division) || !isText(j.status)) return undefined;
    if (typeof j.headcount !== 'number' || !Number.isFinite(j.headcount)) return undefined;
    if (!(j.dueOn === null || isText(j.dueOn)) || !isNumberOrNull(j.daysLeft)) return undefined;
    rows.push({
      title: j.title,
      division: j.division,
      status: j.status,
      headcount: j.headcount,
      dueOn: j.dueOn,
      daysLeft: j.daysLeft,
      link: safeLink(j.link),
    });
  }
  return rows;
}

function firstText(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const block = content.find((c) => typeof c === 'object' && c !== null && (c as { type?: unknown }).type === 'text');
  const text = (block as { text?: unknown } | undefined)?.text;
  return isText(text) && text.trim() !== '' ? text : undefined;
}

/** yyyy-mm-dd as dd/mm/yyyy; anything else is shown as it came. */
export function formatDate(value: string | null): string {
  if (value === null) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value;
}

export function describeDaysLeft(days: number | null): { text: string; tone: 'late' | 'soon' | 'plain' } {
  if (days === null) return { text: '—', tone: 'plain' };
  if (days < 0) return { text: `Quá hạn ${-days} ngày`, tone: 'late' };
  if (days === 0) return { text: 'Hết hạn hôm nay', tone: 'soon' };
  return { text: `${days} ngày`, tone: days <= DAYS_SOON ? 'soon' : 'plain' };
}

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function heading(mode: CardMode): string {
  return mode.kind === 'overdue'
    ? `Tin quá hạn hoặc đến hạn trong ${mode.withinDays} ngày`
    : 'Tin tuyển dụng';
}

function emptyMessage(mode: CardMode): string {
  return mode.kind === 'overdue'
    ? `Không có tin nào quá hạn hoặc đến hạn trong ${mode.withinDays} ngày tới.`
    : 'Không có tin tuyển dụng nào bạn được xem.';
}

export function renderLoading(root: HTMLElement): void {
  root.replaceChildren(el(root.ownerDocument, 'p', 'notice', 'Đang tải dữ liệu từ TalentHub…'));
}

/**
 * Draws a result into root. `open` is called with the TalentHub link when the user presses the button;
 * the card never navigates by itself.
 */
export function renderResult(root: HTMLElement, result: CardResult, mode: CardMode, open: (url: string) => void): void {
  const doc = root.ownerDocument;
  if (result.isError) {
    root.replaceChildren(el(doc, 'p', 'notice error', firstText(result.content) ?? GENERIC_ERROR));
    return;
  }
  const jobs = readJobs(result.structuredContent);
  if (!jobs) {
    root.replaceChildren(el(doc, 'p', 'notice error', GENERIC_ERROR));
    return;
  }

  const head = el(doc, 'header', 'head');
  head.append(el(doc, 'h1', undefined, heading(mode)), el(doc, 'span', 'tag', `${jobs.length} tin`));
  const parts: HTMLElement[] = [head];

  if (jobs.length === 0) {
    parts.push(el(doc, 'p', 'notice', emptyMessage(mode)));
  } else {
    const table = el(doc, 'table');
    const headRow = el(doc, 'tr');
    for (const name of ['Vị trí', 'Trạng thái', 'SL', 'Hạn tuyển', 'Còn lại']) headRow.append(el(doc, 'th', undefined, name));
    table.append(el(doc, 'thead'), el(doc, 'tbody'));
    table.tHead!.append(headRow);
    for (const job of jobs) {
      const days = describeDaysLeft(job.daysLeft);
      const row = el(doc, 'tr', days.tone === 'late' ? 'late' : undefined);
      const position = el(doc, 'td', 'position');
      position.append(el(doc, 'div', 'title', job.title), el(doc, 'div', 'muted small', job.division));
      row.append(
        position,
        el(doc, 'td', undefined, job.status),
        el(doc, 'td', 'num', String(job.headcount)),
        el(doc, 'td', 'nowrap', formatDate(job.dueOn)),
        el(doc, 'td', `nowrap days ${days.tone}`, days.text),
      );
      table.tBodies[0]!.append(row);
    }
    const wrap = el(doc, 'div', 'table-wrap');
    wrap.append(table);
    parts.push(wrap);
  }

  // The tool's own TalentHub address first, so the button is there even when no job is listed.
  const link = safeLink(readCardMeta(result._meta).link) ?? jobs.find((job) => job.link)?.link;
  if (link) {
    const actions = el(doc, 'footer', 'actions');
    const button = el(doc, 'button', 'btn', 'Mở trong TalentHub');
    button.type = 'button';
    button.addEventListener('click', () => open(link));
    actions.append(button);
    parts.push(actions);
  }
  root.replaceChildren(...parts);
}

/** Shown when the host would not open the link: the address as text, so the user can copy it. */
export function renderLinkFailed(root: HTMLElement, url: string): void {
  const doc = root.ownerDocument;
  root.querySelector('.link-failed')?.remove();
  const note = el(doc, 'p', 'notice error link-failed', 'Khung chat không mở được liên kết. Địa chỉ TalentHub: ');
  note.append(el(doc, 'span', 'mono', url));
  root.append(note);
}
