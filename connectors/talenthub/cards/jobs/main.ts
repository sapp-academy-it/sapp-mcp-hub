// The job card's entry: connects to the host through the MCP Apps SDK, then draws each tool result it is sent.
import { App } from '@modelcontextprotocol/ext-apps/app-with-deps';
import { startCard, type CardApp } from './card';

const root = document.getElementById('card');
if (root) void startCard(new App({ name: 'talenthub-jobs-card', version: '1.0.0' }) as unknown as CardApp, root);
