/**
 * legaCrypt - Trying a provider again when it is briefly unavailable.
 *
 * A provider that is rate limiting (429) or failing (5xx), or a request that
 * never got an answer, gets two more tries, a second and then four seconds
 * apart (longer if the provider says when to come back, up to 30 seconds).
 * Anything else, such as a wrong key or a refused address, will fail the same
 * way again, so it is returned at once.
 *
 * Past that, the outbox keeps the message open (outbox.ts): the hourly job
 * sends a due reminder or a release again, and a person waiting for a code
 * can ask for another.
 */

export interface Transport {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  sleep: (ms: number) => Promise<void>;
}

export const realTransport: Transport = {
  fetch: (url, init) => fetch(url, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export const RETRY_DELAYS_MS = [1_000, 4_000];
const MAX_WAIT_MS = 30_000;

/** Statuses worth another try. */
export type RetryOn = (status: number) => boolean;
export const rateLimitedOrDown: RetryOn = (status) => status === 429 || status >= 500;
export const rateLimitedOnly: RetryOn = (status) => status === 429;

function waitFor(res: Response, fallback: number): number {
  const seconds = Number(res.headers.get("retry-after"));
  return seconds > 0 ? Math.min(seconds * 1000, MAX_WAIT_MS) : fallback;
}

/**
 * POSTs, trying again as above. Returns the last response, or throws the
 * last network error when no attempt got an answer.
 */
export async function postWithRetry(
  transport: Transport,
  url: string,
  init: RequestInit,
  options: { retryOn: RetryOn; retryNetworkErrors: boolean }
): Promise<Response> {
  const delays = RETRY_DELAYS_MS;
  const attempt = async (n: number): Promise<Response> => {
    const last = n >= delays.length;
    let res: Response;
    try {
      res = await transport.fetch(url, init);
    } catch (err) {
      if (!options.retryNetworkErrors || last) throw err;
      await transport.sleep(delays[n]);
      return attempt(n + 1);
    }
    if (!options.retryOn(res.status) || last) return res;
    await transport.sleep(waitFor(res, delays[n]));
    return attempt(n + 1);
  };
  return attempt(0);
}
