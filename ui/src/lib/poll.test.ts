import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keepAsking } from "./poll";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

it("shows the first answer at once and every later one", async () => {
  let n = 0;
  const show = vi.fn();
  const stop = keepAsking(async () => ++n, show, vi.fn(), 1000);
  await wait(0);
  expect(show).toHaveBeenLastCalledWith(1);
  await wait(1000);
  expect(show).toHaveBeenLastCalledWith(2);
  stop();
  await wait(5000);
  expect(show).toHaveBeenCalledTimes(2);
});
it("says when it is lost, and comes back by itself", async () => {
  const ask = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue("back");
  const show = vi.fn(), lost = vi.fn();
  const stop = keepAsking(ask, show, lost, 1000);
  await wait(0);
  expect(lost).toHaveBeenCalledTimes(1);
  await wait(1000);
  expect(show).toHaveBeenCalledWith("back");
  stop();
});
it("never asks twice at once, and an answer after stopping is not shown", async () => {
  let answer = (_: string) => {};
  const ask = vi.fn(() => new Promise<string>((r) => { answer = r; }));
  const show = vi.fn();
  const stop = keepAsking(ask, show, vi.fn(), 1000);
  await wait(10_000);
  expect(ask).toHaveBeenCalledTimes(1);
  stop();
  answer("late");
  await wait(5000);
  expect(show).not.toHaveBeenCalled();
  expect(ask).toHaveBeenCalledTimes(1);
});
it("rests while nobody is looking, and asks right away when they come back", async () => {
  let away = false;
  const hidden = vi.spyOn(document, "hidden", "get").mockImplementation(() => away);
  const ask = vi.fn().mockResolvedValue(1);
  const stop = keepAsking(ask, vi.fn(), vi.fn(), 1000);
  await wait(0);
  away = true;
  await wait(10_000);
  expect(ask).toHaveBeenCalledTimes(1);
  away = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(0);
  expect(ask).toHaveBeenCalledTimes(2);
  stop();
  hidden.mockRestore();
});
