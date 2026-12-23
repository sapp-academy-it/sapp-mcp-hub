// The trial's second half: the tool a button of the TalentHub page calls, and the shim that lets the page call it.
// Only the page card calls the tool (visibility "app"); the assistant does not see it.
import { defineTool, HubError, type ToolDefinition } from '@sapp-mcp-hub/core';
import { z } from 'zod';
import { ACTION_FN_PATTERN, MAX_ACTION_PARAMS_CHARS, PAGE_ACTION_TOOL, paramsChars } from '../cards/page/protocol';
import { html as shimScript } from './cards/page-shim.generated';
import { insertAtHead, type Call } from './apps';

export { PAGE_ACTION_TOOL };

/** The page with `google.script.run` defined at the start of its <head>, before the page's own scripts run. */
export function withActionShim(html: string): string {
  return insertAtHead(html, shimScript.trim());
}

export function pageActionTool(call: Call): ToolDefinition {
  return defineTool({
    name: PAGE_ACTION_TOOL,
    title: 'Thao tác trên trang TalentHub',
    description: 'Dùng bởi trang TalentHub trong khung chat để chạy thao tác của nút bấm, với quyền của người đang đăng nhập.',
    // Not read-only: an action may write in TalentHub.
    visibility: ['app'],
    // Strict: a "caller" or any other extra field is refused, so the caller is always the hub's identity.
    inputSchema: z.object({ fn: z.string(), params: z.array(z.unknown()) }).strict(),
    async handler(args, context) {
      if (!ACTION_FN_PATTERN.test(args.fn) || paramsChars(args.params) > MAX_ACTION_PARAMS_CHARS) {
        throw new HubError('INVALID_INPUT');
      }
      const data = await call('mcp_action', context.identity.email, { fn: args.fn, params: args.params });
      return { text: JSON.stringify({ result: data.result ?? null }), data: { result: data.result ?? null } };
    },
  });
}
