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
