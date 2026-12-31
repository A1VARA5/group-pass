import { expect, it, vi } from "vitest";
import { again, BUSY, EARLIER, ServerSaidNo, pause, REFUSED } from "./again";
import { LOST, plainReason } from "./pass";

const no = () => new Error("Unexpected error", { cause: new Error(REFUSED) });

it("makes a new call when the network turned the first one down", async () => {
  const job = vi.fn().mockRejectedValueOnce(no()).mockResolvedValue("in");
  expect(await again(job, 3, 0)).toBe("in");
  expect(job).toHaveBeenCalledTimes(2);
});
it("gives up in the end, with the real reason", async () => {
  const job = vi.fn().mockImplementation(async () => { throw no(); });
  await expect(again(job, 3, 0)).rejects.toThrow("Unexpected error");
  expect(job).toHaveBeenCalledTimes(3);
});
it("never repeats anything else, like a no in the wallet", async () => {
  const job = vi.fn().mockRejectedValue(new Error("User rejected"));
  await expect(again(job, 3, 0)).rejects.toThrow("User rejected");
  expect(job).toHaveBeenCalledTimes(1);
});
it("waits for the chain's clock, which runs behind the one on this computer", async () => {
  const early = () => new Error("Unexpected error", { cause: new Error("failed assert: Voting is still open") });
  const job = vi.fn().mockRejectedValueOnce(early()).mockRejectedValueOnce(early()).mockResolvedValue("in");
  expect(await again(job, 5, 0, [REFUSED, "Voting is still open"])).toBe("in");
  expect(job).toHaveBeenCalledTimes(3);
  await expect(again(vi.fn().mockRejectedValue(early()), 5, 0)).rejects.toThrow("Unexpected error"); // only where we asked for it
});
it("also makes a new call when the first one landed but failed, like two votes in the same box", async () => {
  const failed = () => Object.assign(new Error("Transaction failed"), { code: "MIDNIGHT_JS_C_TX_FAILED" });
  const job = vi.fn().mockRejectedValueOnce(failed()).mockRejectedValueOnce(new Error("Unexpected error", { cause: failed() })).mockResolvedValue("in");
  expect(await again(job, 3, 0)).toBe("in");
  expect(job).toHaveBeenCalledTimes(3);
});
it("spreads people out, so a room full of phones doesn't try again at the same moment", () => {
  expect([pause(1, 7_000, 0), pause(1, 7_000, 1), pause(3, 7_000, 0), pause(3, 7_000, 1)]).toEqual([3_500, 10_500, 10_500, 31_500]);
  expect(new Set(Array.from({ length: 20 }, () => pause(2, 7_000))).size).toBeGreaterThan(15);
});
it("waits for its turn when the server is busy, and says so if that never comes", async () => {
  const job = vi.fn().mockRejectedValueOnce(new Error("x", { cause: new Error(BUSY) })).mockResolvedValue("in");
  expect(await again(job, 3, 0)).toBe("in");
  await expect(again(vi.fn().mockRejectedValue(new Error(BUSY)), 2, 0)).rejects.toThrow(BUSY);
});
it("finds the reason in a list of errors too, and never repeats a call that may have worked", async () => {
  const listed = (m: string) => Object.assign(new Error("x", { cause: new Error("Failed to fetch") }), { errors: [new Error("y", { cause: new Error(m) })] });
  const job = vi.fn().mockRejectedValueOnce(listed(REFUSED)).mockResolvedValue("in");
  expect(await again(job, 3, 0)).toBe("in");
  for (const both of [`${LOST} ${REFUSED}`, `${LOST} ${BUSY}`]) { const once = vi.fn().mockRejectedValue(new Error(both)); await expect(again(once, 3, 0)).rejects.toThrow(LOST); expect(once).toHaveBeenCalledTimes(1); }
  const lost = vi.fn().mockRejectedValue(listed(LOST));
  await expect(again(lost, 3, 0)).rejects.toThrow("x");
  expect(lost).toHaveBeenCalledTimes(1);
});
it("waits when the proof server is full, because nothing was sent yet", async () => {
  for (const words of ['Failed Proof Server response: url="http://127.0.0.1:6300/prove", code="429", status="Too Many Requests"', "Failed to prove: Job Queue full"]) {
    const job = vi.fn().mockRejectedValueOnce(new Error("proveTx rejected the transaction", { cause: new Error(words) })).mockResolvedValue("in");
    expect(await again(job, 3, 0)).toBe("in");
  }
});

it("a try that already left is never forgotten, whatever the next one says", async () => {
  const after = async (...errors: unknown[]) => { const job = vi.fn(); for (const e of errors) job.mockRejectedValueOnce(e); return plainReason(await again(job, errors.length, 0).catch((e: unknown) => e)); }, failed = Object.assign(new Error("x"), { code: "MIDNIGHT_JS_C_TX_FAILED" });
  for (const first of [new ServerSaidNo(REFUSED), failed]) { expect(await after(first, new Error("user denied"))).toBe(LOST); expect(await after(first, new Error("You are not a member"))).toBe(`You are not a member. ${EARLIER}`); }
  expect(await after(new Error(PROOFS), new Error("user denied"))).toContain("You said no in your wallet"); // nothing had left there
});
const PROOFS = "Failed Proof Server response: code=\"429\"";
