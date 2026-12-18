// What a TalentHub mini app page uses to talk to the hub, as `window.sappHub`. The page draws its screen from
// onData (the result its screen opened with) and asks for more with call(action, params); every failure arrives
// as a message a person can read.
import type { App } from '@modelcontextprotocol/ext-apps/app-with-deps';

/** The part of the MCP Apps `App` the bridge uses, typed from the SDK so an API change fails the typecheck. */
export type BridgeApp = Pick<App, 'ontoolresult' | 'connect' | 'callServerTool' | 'openLink'>;

/** Set by the hub for each page: which screen it is, and the tool its data calls go to. */
export interface BridgeConfig {
  app: string;
  dataTool: string;
}

export type ScreenData = Record<string, unknown>;

export interface SappHub {
  /** The screen's id, like "overview". */
  readonly app: string;
  /** Settles once the host has connected; rejects when it cannot. */
  readonly ready: Promise<void>;
  /** Called with the screen's data when it opens, and again if the host sends a new result. */
  onData(listener: (data: ScreenData) => void): void;
  /** Called with a readable message when the screen's data or the host connection fails. */
  onError(listener: (message: string) => void): void;
  /** Runs one data action of this screen as the signed-in person; rejects with an Error whose message is readable. */
  call(action: string, params?: ScreenData): Promise<ScreenData>;
  /** Asks the host to open a link; false when it would not. */
  openLink(url: string): Promise<boolean>;
}

type ToolResult = Awaited<ReturnType<BridgeApp['callServerTool']>>;

export const DATA_FAILED_MESSAGE = 'Không lấy được dữ liệu từ TalentHub.';
export const HOST_FAILED_MESSAGE = 'Không kết nối được với khung chat.';

/** The first text of a result: the hub puts its readable message there. */
export function messageOf(result: Pick<ToolResult, 'content'>): string {
  for (const item of result.content ?? []) {
    if (item.type === 'text' && item.text.trim() !== '') return item.text;
  }
  return DATA_FAILED_MESSAGE;
}

function dataOf(result: Pick<ToolResult, 'structuredContent'>): ScreenData {
  const data = result.structuredContent;
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

/** Wires the bridge to the host. The result handler is set before connecting, so no result is missed. */
export function createBridge(app: BridgeApp, config: BridgeConfig): SappHub {
  type Last = { kind: 'data'; data: ScreenData } | { kind: 'error'; message: string };
  let last: Last | undefined;
  const dataListeners: ((data: ScreenData) => void)[] = [];
  const errorListeners: ((message: string) => void)[] = [];

  const emit = (next: Last) => {
    last = next;
    if (next.kind === 'data') for (const listener of dataListeners) listener(next.data);
    else for (const listener of errorListeners) listener(next.message);
  };

  app.ontoolresult = (result) => {
    emit(result.isError ? { kind: 'error', message: messageOf(result) } : { kind: 'data', data: dataOf(result) });
  };

  const ready = app.connect().then(
    () => undefined,
    (err: unknown) => {
      if (!last) emit({ kind: 'error', message: HOST_FAILED_MESSAGE });
      throw err;
    },
  );
  // A page that never waits on `ready` still hears about the failure through onError.
  ready.catch(() => undefined);

  return {
    app: config.app,
    ready,
    onData(listener) {
      dataListeners.push(listener);
      // A page that subscribes after the result arrived still gets it.
      if (last?.kind === 'data') listener(last.data);
    },
    onError(listener) {
      errorListeners.push(listener);
      if (last?.kind === 'error') listener(last.message);
    },
    async call(action, params = {}) {
      try {
        await ready;
      } catch {
        throw new Error(HOST_FAILED_MESSAGE);
      }
      let result: ToolResult;
      try {
        result = await app.callServerTool({ name: config.dataTool, arguments: { app: config.app, action, params } });
      } catch {
        throw new Error(DATA_FAILED_MESSAGE);
      }
      if (result.isError) throw new Error(messageOf(result));
      return dataOf(result);
    },
    async openLink(url) {
      try {
        const answer = await app.openLink({ url });
        return !answer?.isError;
      } catch {
        return false;
      }
    },
  };
}
