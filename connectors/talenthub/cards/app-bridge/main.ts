// The bridge the hub adds to every TalentHub mini app page (see src/apps.ts). It is not a card of its own: card.html
// holds only the script, which the hub puts in the page's <head>, after the line that sets window.__SAPP_HUB_APP__.
import { App } from '@modelcontextprotocol/ext-apps/app-with-deps';
import { createBridge, type BridgeConfig, type SappHub } from './bridge';

const page = window as unknown as { __SAPP_HUB_APP__?: BridgeConfig; sappHub?: SappHub };
const config = page.__SAPP_HUB_APP__;
if (config) page.sappHub = createBridge(new App({ name: 'sapp-hub-bridge', version: '1.0.0' }), config);
