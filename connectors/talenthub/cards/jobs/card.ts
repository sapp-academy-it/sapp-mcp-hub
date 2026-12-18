// The job card's wiring to its host: which tool ran, each result, and the button's link. Kept apart from main.ts so
// tests can drive it with a fake App.
import { readCardMeta, type CardMode } from './meta';
import { renderLinkFailed, renderLoading, renderResult, type CardResult } from './render';

const OVERDUE_TOOL = 'talenthub_overdue_jobs';
const OVERDUE_DEFAULT_DAYS = 7;

/** The part of the MCP Apps `App` the card uses. */
export interface CardApp {
  ontoolinput: ((params: { arguments?: Record<string, unknown> }) => void) | undefined;
  ontoolresult: ((result: CardResult) => void) | undefined;
  connect(): Promise<void>;
  getHostContext(): { toolInfo?: { tool: { name: string } } } | undefined;
  openLink(params: { url: string }): Promise<{ isError?: boolean }>;
}

/**
 * Which tool the card shows, most reliable first: what the result itself says, then the tool the host names, then
 * the arguments the model passed (only the overdue tool takes withinDays).
 */
export function resolveMode(result: CardResult | undefined, toolName: string | undefined, args: Record<string, unknown> | undefined): CardMode {
  const fromResult = readCardMeta(result?._meta).mode;
  if (fromResult) return fromResult;
  const days = args?.withinDays;
  const window = typeof days === 'number' && Number.isInteger(days) && days >= 0 && days <= 60 ? days : undefined;
  if (toolName === OVERDUE_TOOL) return { kind: 'overdue', withinDays: window ?? OVERDUE_DEFAULT_DAYS };
  if (toolName !== undefined) return { kind: 'jobs' };
  return window !== undefined ? { kind: 'overdue', withinDays: window } : { kind: 'jobs' };
}

/** Wires the card to the host. Handlers are set before connecting, so no notification is missed. */
export function startCard(app: CardApp, root: HTMLElement): Promise<void> {
  let args: Record<string, unknown> | undefined;
  let last: CardResult | undefined;
  let connected = false;

  const open = (url: string) => {
    app.openLink({ url }).then(
      (answer) => {
        if (answer?.isError) renderLinkFailed(root, url);
      },
      () => renderLinkFailed(root, url),
    );
  };
  const draw = () => {
    if (!last) return;
    const tool = connected ? app.getHostContext()?.toolInfo?.tool.name : undefined;
    renderResult(root, last, resolveMode(last, tool, args), open);
  };

  app.ontoolinput = (params) => {
    args = params.arguments;
    draw();
  };
  app.ontoolresult = (result) => {
    last = result;
    draw();
  };

  renderLoading(root);
  return app.connect().then(
    () => {
      connected = true;
      draw();
    },
    () => {
      root.textContent = 'Không kết nối được với khung chat.';
    },
  );
}
