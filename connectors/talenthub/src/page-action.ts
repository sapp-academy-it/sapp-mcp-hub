// The page's second half: the tool a button of the TalentHub page calls, and the shim that lets the page call it.
// Only the page card calls the tool (visibility "app"); the assistant does not see it.
import { defineTool, HubError, type ToolDefinition } from '@sapp-mcp-hub/core';
import { z } from 'zod';
import {
  ACTION_FN_PATTERN,
  ACTION_META_KEY,
  MAX_ACTION_PARAMS_BYTES,
  PAGE_ACTION_STATUS_TOOL,
  PAGE_ACTION_TOOL,
  paramsBytes,
  PRESS_ID_PATTERN,
  RESULT_UNKNOWN_MESSAGE,
} from '../cards/page/protocol';
import { html as shimScript } from './cards/page-shim.generated';
import type { Call } from './index';
import type { PageTokens } from './page-token';

export { PAGE_ACTION_STATUS_TOOL, PAGE_ACTION_TOOL };

export const EXPIRED_MESSAGE = 'Trang đã hết hạn, hãy mở lại trang.';

/** The page with `google.script.run` defined at the start of its <head>, before the page's own scripts run. */
export function withActionShim(html: string): string {
  return insertAtHead(html, shimScript.trim());
}

/** Refuses a call whose token was not given to this user's card. */
function checkToken(tokens: PageTokens, token: string, email: string): void {
  // Visibility "app" only hides a tool from the list: a call by name is served, so the card's token decides.
  const checked = tokens.verify(token, email);
  // A page left open past its time, or open while the hub restarted, is told to reopen: not that it lost its rights.
  if (checked === 'expired') throw new HubError('NO_PERMISSION', EXPIRED_MESSAGE);
  if (checked !== 'ok') throw new HubError('NO_PERMISSION');
}

export function pageActionTool(call: Call, tokens: () => PageTokens): ToolDefinition {
  return defineTool({
    name: PAGE_ACTION_TOOL,
    title: 'Thao tác trên trang TalentHub',
    description:
      'Dùng bởi trang TalentHub trong khung chat để chạy thao tác của nút bấm, với quyền của người đang đăng nhập. Cần mã do talenthub_open_page cấp cho thẻ; trợ lý không dùng.',
    // Not read-only: an action may write in TalentHub.
    visibility: ['app'],
    // Strict: a "caller" or any other extra field is refused, so the caller is always the hub's identity.
    inputSchema: z.object({ fn: z.string(), params: z.array(z.unknown()), pressId: z.string(), token: z.string() }).strict(),
    async handler(args, context) {
      checkToken(tokens(), args.token, context.identity.email);
      if (!ACTION_FN_PATTERN.test(args.fn) || !PRESS_ID_PATTERN.test(args.pressId) || paramsBytes(args.params) > MAX_ACTION_PARAMS_BYTES) {
        throw new HubError('INVALID_INPUT');
      }
      const data = await call('mcp_action', context.identity.email, { fn: args.fn, params: args.params, pressId: args.pressId }).catch((err: unknown) => {
        // The default text means no usable answer came (a wait given up, a failure on the way): the action may still be
        // writing, so the card is told exactly that and asks. ACTION_FAILED carries TalentHub's own message instead.
        const unknown = err instanceof HubError && err.code === 'UPSTREAM_FAILED' && err.message === new HubError('UPSTREAM_FAILED').message;
        throw unknown ? new HubError('UPSTREAM_FAILED', RESULT_UNKNOWN_MESSAGE) : err;
      });
      // The result may hold candidate data: it goes to the card in `_meta`, the text is a fixed line.
      return { text: 'Đã chạy thao tác.', meta: { [ACTION_META_KEY]: { result: data.result ?? null } } };
    },
  });
}

/** What the card asks when it got no answer for a press. It runs no action, so a host need not ask the person first. */
export function pageActionStatusTool(call: Call, tokens: () => PageTokens): ToolDefinition {
  return defineTool({
    name: PAGE_ACTION_STATUS_TOOL,
    title: 'Kết quả thao tác trên trang TalentHub',
    description:
      'Dùng bởi trang TalentHub trong khung chat để hỏi một lần bấm nút đã chạy xong chưa; không chạy thao tác nào. Cần mã do talenthub_open_page cấp cho thẻ; trợ lý không dùng.',
    readOnly: true,
    visibility: ['app'],
    inputSchema: z.object({ pressId: z.string(), token: z.string() }).strict(),
    async handler(args, context) {
      checkToken(tokens(), args.token, context.identity.email);
      if (!PRESS_ID_PATTERN.test(args.pressId)) throw new HubError('INVALID_INPUT');
      const { state } = await call('mcp_actionStatus', context.identity.email, { pressId: args.pressId });
      return { text: 'Đã hỏi kết quả thao tác.', meta: { [ACTION_META_KEY]: { state } } };
    },
  });
}

/**
 * The page with `snippet` at the start of <head>, so it runs before the page's own scripts. A `<meta charset>` that
 * opens the head stays first, so a browser still finds it in the page's first bytes. With no <head>, the snippet goes
 * after the doctype, or at the very start.
 */
export function insertAtHead(html: string, snippet: string): string {
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) {
    let at = head.index + head[0].length;
    const charset = /^\s*<meta\s[^>]*charset[^>]*>/i.exec(html.slice(at));
    if (charset) at += charset[0].length;
    return html.slice(0, at) + snippet + html.slice(at);
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return doctype[0] + snippet + html.slice(doctype[0].length);
  return snippet + html;
}
