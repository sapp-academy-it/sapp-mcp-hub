import { HubError } from '@sapp-mcp-hub/core';

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const APPS_SCRIPT_API = 'https://script.googleapis.com/v1/scripts';

/** A long script run can take 6 minutes, so a token is refreshed once it has less than this left. */
const TOKEN_REFRESH_MARGIN_MS = 7 * 60 * 1000;

export interface AppsScriptClientOptions {
  /** Deployment id of the script's API executable deployment. */
  deploymentId: string;
  clientId: string;
  clientSecret: string;
  /** Refresh token of the account the script runs as. */
  refreshToken: string;
  /** Run the latest saved code instead of the deployment; only works for the script owner. */
  devMode?: boolean;
  timeoutMs?: number;
  fetch?: typeof fetch;
  now?: () => number;
  tokenUrl?: string;
  apiBase?: string;
}

export interface AppsScriptClient {
  /** Runs a function of the script and returns its return value. Every failure is a HubError UPSTREAM_FAILED. */
  run(functionName: string, parameters: unknown[]): Promise<unknown>;
}

interface Token {
  value: string;
  expiresAt: number;
}

function upstream(): HubError {
  return new HubError('UPSTREAM_FAILED');
}

/** Waits for a promise, but gives up as UPSTREAM_FAILED once the deadline passes. */
function beforeDeadline<T>(promise: Promise<T>, deadline: AbortSignal): Promise<T> {
  if (deadline.aborted) return Promise.reject(upstream());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(upstream());
    deadline.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        deadline.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        deadline.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/** Lets the connection go without reading a reply the client does not use. */
async function discard(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => undefined);
}

export function appsScriptClient(options: AppsScriptClientOptions): AppsScriptClient {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const tokenUrl = options.tokenUrl ?? GOOGLE_TOKEN_URL;
  const runUrl = `${options.apiBase ?? APPS_SCRIPT_API}/${encodeURIComponent(options.deploymentId)}:run`;

  let token: Token | undefined;
  let refreshing: Promise<Token> | undefined;

  async function send(url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
    try {
      return await doFetch(url, { ...init, signal });
    } catch {
      // Network error or deadline: nothing from the failure is passed on.
      throw upstream();
    }
  }

  async function refresh(): Promise<Token> {
    // Shared by concurrent calls, so it has its own limit; each call still waits no longer than its own deadline.
    const res = await send(
      tokenUrl,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: options.clientId,
          client_secret: options.clientSecret,
          refresh_token: options.refreshToken,
        }),
      },
      AbortSignal.timeout(timeoutMs),
    );
    if (!res.ok) {
      await discard(res);
      throw upstream();
    }
    const body = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null;
    if (typeof body?.access_token !== 'string' || typeof body.expires_in !== 'number') throw upstream();
    return { value: body.access_token, expiresAt: now() + body.expires_in * 1000 };
  }

  async function accessToken(deadline: AbortSignal): Promise<string> {
    if (token && token.expiresAt - now() > TOKEN_REFRESH_MARGIN_MS) return token.value;
    // One refresh at a time: concurrent calls wait for the same request.
    refreshing ??= refresh()
      .then((fresh) => (token = fresh))
      .finally(() => {
        refreshing = undefined;
      });
    return (await beforeDeadline(refreshing, deadline)).value;
  }

  async function callOnce(functionName: string, parameters: unknown[], deadline: AbortSignal): Promise<Response> {
    const bearer = await accessToken(deadline);
    return send(
      runUrl,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
        body: JSON.stringify({ function: functionName, parameters, devMode: options.devMode ?? false }),
      },
      deadline,
    );
  }

  return {
    async run(functionName, parameters) {
      // One deadline for the whole call: token, run, and the retry after a 401 all count against it.
      const deadline = AbortSignal.timeout(timeoutMs);
      let res = await callOnce(functionName, parameters, deadline);
      if (res.status === 401) {
        // The token was revoked or expired early: get a new one and try once more.
        await discard(res);
        token = undefined;
        res = await callOnce(functionName, parameters, deadline);
      }
      if (!res.ok) {
        await discard(res);
        throw upstream();
      }
      const body = (await res.json().catch(() => null)) as
        | { done?: unknown; error?: unknown; response?: { result?: unknown } }
        | null;
      // A script exception comes back as `error` in a successful HTTP reply; its message is never used.
      if (!body || body.done !== true || body.error !== undefined || !body.response) throw upstream();
      return body.response.result;
    },
  };
}
