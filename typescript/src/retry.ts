// Retries inside fetch, under the generated client (platform ADR 0089 D13,
// ADR 0077 D9). The SDK puts one Idempotency-Key on each POST and PATCH
// before the first attempt, so every retry of a call repeats the same key
// and the server answers it once.

export interface RetryPolicy {
  /** Attempts after the first. */
  maxRetries: number;
  /** Delay before the first retry, doubled each time (with full jitter). */
  baseDelayMs: number;
  /** No single wait is longer than this, Retry-After included. */
  maxDelayMs: number;
}

export const DEFAULT_RETRY: RetryPolicy = { maxRetries: 3, baseDelayMs: 250, maxDelayMs: 20_000 };

type Sleep = (ms: number) => Promise<void>;
const sleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function retryingFetch(
  base: typeof fetch,
  policy: RetryPolicy = DEFAULT_RETRY,
  wait: Sleep = sleep,
  random: () => number = Math.random,
): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    for (let attempt = 0; ; attempt++) {
      const last = attempt >= policy.maxRetries;
      let response: Response;
      try {
        response = await base(request.clone());
      } catch (error) {
        if (last || request.signal.aborted) throw error;
        await wait(backoff(policy, attempt, random));
        continue;
      }
      if (last || !(await retryable(response))) return response;
      await response.body?.cancel();
      await wait(retryAfter(response, policy) ?? backoff(policy, attempt, random));
    }
  };
}

async function retryable(response: Response): Promise<boolean> {
  if (response.status === 429 || response.status >= 500) return true;
  if (response.status !== 409) return false;
  // 409 request-in-progress: the same key is still running; ask again.
  try {
    const problem: unknown = await response.clone().json();
    return typeof problem === "object" && problem !== null && (problem as { code?: unknown }).code === "request-in-progress";
  } catch {
    return false;
  }
}

function backoff(policy: RetryPolicy, attempt: number, random: () => number): number {
  return Math.floor(random() * Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** attempt));
}

function retryAfter(response: Response, policy: RetryPolicy): number | undefined {
  const value = response.headers.get("Retry-After");
  if (value === null) return undefined;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
  return Number.isNaN(ms) ? undefined : Math.min(policy.maxDelayMs, Math.max(0, ms));
}
