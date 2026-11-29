// What every resource shares: the generated client, set up once with the
// token and the retrying fetch, and the two ways a call returns.

import { createClient, type Client } from "./generated/client/index.js";
import { SagamentoError } from "./error.js";
import { DEFAULT_RETRY, retryingFetch, type RetryPolicy } from "./retry.js";

export interface SagamentoOptions {
  /** An access token, or a function that returns a current one. */
  token: string | (() => string | Promise<string>);
  /** Defaults to https://api.sagamento.com. */
  baseUrl?: string;
  /** Defaults to the runtime's fetch. */
  fetch?: typeof fetch;
  retry?: Partial<RetryPolicy>;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

interface Result<T> {
  data?: T;
  error?: unknown;
  response?: Response;
}

export class Core {
  readonly client: Client;

  constructor(options: SagamentoOptions) {
    const token = options.token;
    this.client = createClient({
      baseUrl: options.baseUrl ?? "https://api.sagamento.com",
      fetch: retryingFetch(options.fetch ?? globalThis.fetch.bind(globalThis), { ...DEFAULT_RETRY, ...options.retry }),
      auth: () => (typeof token === "function" ? token() : token),
    });
  }

  async call<T>(result: Promise<Result<T>>): Promise<T> {
    const { data, error, response } = await result;
    if (response === undefined) throw error;
    if (!response.ok) throw SagamentoError.from(response, error);
    return data as T;
  }

  async *each<T>(page: (cursor: string | undefined) => Promise<Page<T>>): AsyncGenerator<T, void, undefined> {
    let cursor: string | undefined;
    do {
      const current = await page(cursor);
      yield* current.items;
      cursor = current.nextCursor ?? undefined;
    } while (cursor !== undefined);
  }
}

export function idempotencyKey(): string {
  return globalThis.crypto.randomUUID();
}
