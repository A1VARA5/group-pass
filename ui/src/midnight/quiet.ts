// What the network answers comes through our server. Its errors used to go to the page as they were, so a server could write "You already voted" or "user denied" itself.
export const NO_ANSWER = "The network is not answering right now";
/** A block or a record takes a second or two. One look that never ends would hold up every call after it. */
export const LOOK_MS = 30_000;

/** A plain question to our own server, with the same limit and the same one sentence. */
export const ask = (url: string, how: RequestInit = {}, waitMs = LOOK_MS): Promise<Response> => fetch(url, { ...how, signal: AbortSignal.timeout(waitMs) }).catch(() => { throw new Error(NO_ANSWER); });

/** The same reader, but every error is one fixed sentence, and no look takes for ever. Only waiting for a call to land may take longer: `roomyCall` has a limit for that. */
export function quiet<T extends object>(reader: T, waitMs = LOOK_MS): T {
  return new Proxy(reader, {
    get(target, name) {
      const what = Reflect.get(target, name, target) as unknown;
      if (typeof what !== "function") return what;
      return (...args: unknown[]) => {
        const answer = (what as (...a: unknown[]) => unknown).apply(target, args);
        if (!(answer instanceof Promise)) return answer;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, no) => { if (name !== "watchForTxData") timer = setTimeout(() => no(new Error(NO_ANSWER)), waitMs); });
        return Promise.race([answer.catch(() => { throw new Error(NO_ANSWER); }), late]).finally(() => clearTimeout(timer));
      };
    },
  });
}
