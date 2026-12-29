/** What our server says when the network turned a call down. */
export const REFUSED = "The network did not accept this. Nothing was charged to you.";

/**
 * A call's work limit is fixed when its proof is made. If someone else's call
 * lands first the record is bigger, and the network can turn ours down for going
 * over the limit. So make a new proof from the new record and try again. This can't count
 * anyone twice: the contract checks every try from the start.
 */
export async function again<T>(job: () => Promise<T>, tries = 3, waitMs = 7_000): Promise<T> {
  for (let left = tries - 1; ; left--) {
    try { return await job(); } catch (error) {
      if (left <= 0 || !refused(error)) throw error;
      await new Promise((r) => setTimeout(r, waitMs)); // one block, so the new record is there
    }
  }
}

function refused(error: unknown): boolean {
  for (let e = error, i = 0; e instanceof Error && i < 8; e = e.cause, i++) if (e.message.includes(REFUSED)) return true;
  return false;
}
