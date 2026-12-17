import { defineConnector, defineTool } from '@sapp-mcp-hub/core';
import { z } from 'zod';

/**
 * A working example and the template for new connectors: copy this folder, change the id,
 * and register the copy in connectors/registry.
 */
export const exampleConnector = defineConnector({
  id: 'example',
  title: 'Example',
  description: 'Connector mẫu để kiểm tra kết nối tới hub.',
  tools: [
    defineTool({
      name: 'example_ping',
      title: 'Ping',
      description: 'Kiểm tra kết nối tới hub. Trả về email người gọi và connector đang dùng.',
      readOnly: true,
      inputSchema: z.object({
        message: z.string().max(200).optional().describe('Một câu tùy ý để hub trả lại.'),
      }),
      async handler(args, context) {
        const data = { connector: context.connectorId, user: context.identity.email, message: args.message ?? null };
        return { text: `pong from ${data.connector} for ${data.user}`, data };
      },
    }),
  ],
});
