import { afterEach, expect, it, vi } from "vitest";
import { openPass } from "./member-pass-api";

vi.mock("@midnightntwrk/midnight-js-contracts", () => ({ findDeployedContract: async () => ({ callTx: {} }) }));
afterEach(() => vi.unstubAllGlobals());

it("two tabs opened at the same moment end up as one member", async () => {
  // Stands in for the browser's own lock, which all tabs share.
  let last: Promise<unknown> = Promise.resolve();
  const request = (_: string, work: () => Promise<unknown>) => (last = last.then(work));
  vi.stubGlobal("navigator", { locks: { request } });
  let saved: unknown = null;
  const slow = () => new Promise((r) => setTimeout(r, 5));
  const store = { get: async () => { await slow(); return saved; }, set: async (_: string, s: unknown) => { await slow(); saved = s; } };
  const providers = { privateStateProvider: { forContract: () => store } } as never;
  const [a, b] = await Promise.all([openPass(providers, "aa", {}), openPass(providers, "aa", {})]);
  expect(a.state.secret).toEqual(b.state.secret);
});
