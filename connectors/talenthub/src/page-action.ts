// The trial's second half: the tool a button of the TalentHub page calls, and the shim that lets the page call it.
// Only the page card calls the tool (visibility "app"); the assistant does not see it.
import { defineTool, HubError, type ToolDefinition } from '@sapp-mcp-hub/core';
import { z } from 'zod';
import { ACTION_FN_PATTERN, ACTION_META_KEY, MAX_ACTION_PARAMS_BYTES, PAGE_ACTION_TOOL, paramsBytes } from '../cards/page/protocol';
import { html as shimScript } from './cards/page-shim.generated';
import { insertAtHead, type Call } from './apps';
import type { PageTokens } from './page-token';

export { PAGE_ACTION_TOOL };

export const EXPIRED_MESSAGE = 'Trang đã hết hạn, hãy mở lại trang.';

/** The page with `google.script.run` defined at the start of its <head>, before the page's own scripts run. */
export function withActionShim(html: string): string {
  return insertAtHead(html, shimScript.trim());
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
    inputSchema: z.object({ fn: z.string(), params: z.array(z.unknown()), token: z.string() }).strict(),
    async handler(args, context) {
      // Visibility "app" only hides the tool from the list: a call by name is served, so the card's token decides.
      const checked = tokens().verify(args.token, context.identity.email);
      // A page left open past its time, or open while the hub restarted, is told to reopen: not that it lost its rights.
      if (checked === 'expired') throw new HubError('NO_PERMISSION', EXPIRED_MESSAGE);
      if (checked !== 'ok') throw new HubError('NO_PERMISSION');
      if (!ACTION_FN_PATTERN.test(args.fn) || paramsBytes(args.params) > MAX_ACTION_PARAMS_BYTES) {
        throw new HubError('INVALID_INPUT');
      }
      const data = await call('mcp_action', context.identity.email, { fn: args.fn, params: args.params });
      // The result may hold candidate data: it goes to the card in `_meta`, the text is a fixed line.
      return { text: 'Đã chạy thao tác.', meta: { [ACTION_META_KEY]: { result: data.result ?? null } } };
    },
  });
}
