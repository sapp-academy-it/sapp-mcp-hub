// The page card's entry: connects to the host through the MCP Apps SDK, then draws each tool result it is sent.
import { App } from '@modelcontextprotocol/ext-apps/app-with-deps';
import { startPageCard } from './card';

const root = document.getElementById('card');
if (root) void startPageCard(new App({ name: 'talenthub-page-card', version: '1.0.0' }), root);
