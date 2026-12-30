import { expect, it, vi } from "vitest";
import { again, REFUSED } from "./again";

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
