/** What our server says when the network turned a call down. */
export const REFUSED = "The network did not accept this. Nothing was charged to you.";
export const BUSY = "Very busy, please try again in a minute";
/** The proof server takes 10 waiting jobs and then says no. Nothing was sent yet, so waiting is always safe. */
export const PROOFS_FULL = /queue full|code="429"/i;
/** Nobody knows if it landed. Never tried again by itself, because the first one may still count. */
export const LOST = "We lost the connection halfway. It may still have worked, so wait a minute and look at this page again before you retry.";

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
  for (let tried = 1; ; tried++) {
    try { return await job(); } catch (error) {
      if (tried >= tries || !says(error, when)) throw error;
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

const LANDED_AND_FAILED = "MIDNIGHT_JS_C_TX_FAILED";

function says(error: unknown, when: string[]): boolean {
  const all = everything(error);
  return all.some((e) => { const m = String(e.message); return e.code === LANDED_AND_FAILED || PROOFS_FULL.test(m) || when.some((w) => m.includes(w)); });
}
