/** What our server says when the network turned a call down. */
export const REFUSED = "The network did not accept this. Nothing was charged to you.";
export const BUSY = "Very busy, please try again in a minute";
/** The proof server takes 10 waiting jobs and then says no. Nothing was sent yet, so waiting is always safe. */
export const PROOFS_FULL = /queue full|code="429"/i;
import { LOST } from "../../../contract/roomy.js";
export { LOST };

/** Longer every time and never the same for two people. With 20 at once a fixed wait only moves the crowd. */
export const pause = (tried: number, waitMs: number, luck = Math.random()): number => waitMs * tried * (0.5 + luck);

/**
 * A call's work limit is fixed when its proof is made. If someone else's call
 * lands first the record is bigger, and the network can turn ours down for going
 * over the limit. So make a new proof from the new record and try again. This can't count
 * anyone twice: the contract checks every try from the start.
 * A bigger call, like a vote, isn't stopped at the door. It lands in a block and fails there. None of it counts then,
 * because our contract never uses kernel.checkpoint(), so that is safe to try again too.
 */
export async function again<T>(job: () => Promise<T>, tries = 6, waitMs = 7_000, when = [REFUSED, BUSY]): Promise<T> {
  let left = false;
  for (let tried = 1; ; tried++) {
    try { return await job(); } catch (error) {
      if (tried >= tries || !says(error, when)) throw left ? new OneLeftBefore("", { cause: error }) : error;
      left ||= everything(error).some((e) => (e as unknown) instanceof ServerSaidNo || e.code === LANDED_AND_FAILED);
      await new Promise((r) => setTimeout(r, pause(tried, waitMs))); // about a block, so the new record is there
    }
  }
}

/** An error and everything inside it. Wallets put the real reason in `failure` or `defect`, Midnight.js in `cause` or a list called `errors`. */
export function everything(error: unknown): Record<string, unknown>[] {
  const all = new Set<Record<string, unknown>>();
  const look = (e: unknown, deep: number): void => {
    if (typeof e === "string") e = { message: e };
    if (!e || typeof e !== "object" || deep > 8 || all.has(e as Record<string, unknown>)) return;
    const one = e as Record<string, unknown>;
    all.add(one);
    for (const inner of [one["cause"], one["failure"], one["defect"], ...(Array.isArray(one["errors"]) ? one["errors"] : [])]) look(inner, deep + 1);
  };
  look(error, 0);
  return [...all];
}

/** What our server can say about a call. Its words never decide anything else: with a text of its own it could make the page say that a person's wallet refused. */
export const SERVER_SAYS = [LOST, REFUSED, BUSY, "Too many tries, please wait an hour", "The free limit for today is used up", "This took too long, please try again"];
export const NOT_SENT = "Our server didn't send this call";
/** The server has the finished call by then, and it's good for about half an hour. A no from it is only its word. */
export const LATER = "It could still go through in the next half hour.";
export class ServerSaidNo extends Error {}
/** The last try failed, but one before it had already left. So whatever this one says, that one can still count. */
export class OneLeftBefore extends Error {}
export const EARLIER = "An earlier try could still go through in the next half hour.";

const LANDED_AND_FAILED = "MIDNIGHT_JS_C_TX_FAILED";

function says(error: unknown, when: string[]): boolean {
  const all = everything(error);
  if (all.some((e) => String(e.message).includes(LOST))) return false; // whatever else it says, that one may have landed
  return all.some((e) => { const m = String(e.message); return e.code === LANDED_AND_FAILED || PROOFS_FULL.test(m) || when.some((w) => m.includes(w)); });
}
