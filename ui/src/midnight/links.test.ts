// What a link may change in this browser, and what it may not. Both were found by Beo Halfhand in a peer review, 30 December 2026.
// And what an organiser gives their part for.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { activeOrganiserSecret, keysMark, pureCircuits, randomSecret } from "./contract";
import { linkState, readLink, voteLink } from "../lib/pass";

const shown = vi.hoisted(() => ({ votes: new Map<string, { keys: unknown[]; ends?: bigint }>(), boxes: [] as { locks: unknown[]; without: unknown[] }[], next: undefined as (() => void) | undefined }));
vi.mock("@midnightntwrk/midnight-js-contracts", () => ({ findDeployedContract: async () => ({ callTx: {} }) }));
vi.mock("./providers", () => ({ contractStateData: () => null }));
const sent = vi.hoisted(() => ({ calls: [] as string[], refuse: 0 }));
vi.mock("../../../contract/roomy.js", () => ({ roomyCall: async (_: unknown, { circuitId }: { circuitId: string }) => { sent.calls.push(circuitId); if (sent.refuse-- > 0) throw new Error("The network did not accept this. Nothing was charged to you."); return "went out"; } }));
vi.mock("./contract", async (real) => ({ ...(await real<object>()), ledger: () => record }));
import { openPass } from "./member-pass-api";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex"), PIZZA = new Uint8Array(32).fill(5), secrets = [1, 2, 3].map((n) => new Uint8Array(32).fill(n)), keys = (from: Uint8Array[]) => from.map((s) => pureCircuits.countingKey(s));
const record = { votes: { member: (id: Uint8Array) => shown.votes.has(hex(id)), lookup: (id: Uint8Array) => shown.votes.get(hex(id)) }, parts: { member: () => false }, boxes: { member: () => shown.boxes.length > 0, lookup: () => shown.boxes.map((b, i) => [BigInt(i), b]) } } as never;
let saved: any;
const providers = { privateStateProvider: { forContract: () => ({ get: async () => saved, set: async (_: string, s: unknown) => { saved = s; } }) }, publicDataProvider: { queryContractState: async () => ({}) } } as never;
const open = (link: string) => openPass(providers, "aa", readLink(link.slice(link.indexOf("#"))));
const organisers = (s: Uint8Array) => ({ organisers: { member: (k: Uint8Array) => hex(k) === hex(pureCircuits.organiserKey(s)) } }) as never;
beforeEach(() => { saved = null; shown.votes.clear(); vi.stubGlobal("navigator", { locks: { request: (_: string, work: () => Promise<unknown>) => work() } }); });
afterEach(() => vi.unstubAllGlobals());

it("an organiser link never replaces a secret before a yes", async () => {
  const mine = randomSecret(), other = `#organiser=${"ab".repeat(32)}`;
  expect((await open(`#organiser=${hex(mine)}`)).asksToReplace).toBe(false); // the first one just works
  expect((await open(`#organiser=${hex(mine)}`)).asksToReplace).toBe(false); // the same one again too
  const pass = await open(other);
  expect(pass.asksToReplace).toBe(true);
  expect(activeOrganiserSecret(saved, organisers(mine))).toEqual(mine);
  await pass.replaceOrganiser();
  expect(hex(saved.organiserSecret)).toBe("ab".repeat(32));
});

it("also not the fresh one that is still waiting for its second yes", async () => {
  const pass = await open("");
  await pass.organiserCode({ organisers: { member: () => false } } as never);
  const fresh = saved.nextOrganiserSecret, after = await open(`#organiser=${"ab".repeat(32)}`);
  expect(after.asksToReplace).toBe(true);
  expect([saved.nextOrganiserSecret, saved.organiserSecret]).toEqual([fresh, undefined]);
});

it("nobody votes without the link of that vote", async () => {
  shown.votes.set(hex(PIZZA), { keys: keys(secrets) });
  const link = voteLink("https://x.test", PIZZA, record);
  await expect((await open("")).cast(PIZZA, true)).rejects.toThrow("Open the vote link from your group first");
  const pass = await open(link);
  expect([pass.voteNews, linkState(pass.state, PIZZA, record)]).toEqual(["fits", "fits"]);
  expect(await pass.cast(PIZZA, true)).toBe("went out");
  await expect(pass.cast(new Uint8Array(32).fill(6), true)).rejects.toThrow("Open the vote link from your group first");
  expect(linkState((await open("")).state, PIZZA, record)).toBe("fits"); // still there after a reload
});

it("says so when the server shows other keys than the link, before and after", async () => {
  shown.votes.set(hex(PIZZA), { keys: keys(secrets) });
  const link = voteLink("https://x.test", PIZZA, record), other = keys([secrets[0]!, randomSecret(), randomSecret()]);
  shown.votes.set(hex(PIZZA), { keys: other });
  const lied = await open(link);
  expect(lied.voteNews).toBe("changed");
  expect(linkState(lied.state, PIZZA, record)).toBe("none"); // a link that doesn't fit is not kept
  shown.votes.set(hex(PIZZA), { keys: keys(secrets) });
  await open(link);
  shown.votes.set(hex(PIZZA), { keys: other });
  expect(linkState(saved, PIZZA, record)).toBe("changed");
  // A second link that fits the lie doesn't push the first one out.
  expect((await open(`#vote=${hex(PIZZA)}.${keysMark(PIZZA, other)}`)).voteNews).toBe("changed");
  expect(linkState(saved, PIZZA, record)).toBe("changed");
});

it("a link to a vote that isn't there yet is not kept, and half a link is no link", async () => {
  expect((await open(`#vote=${hex(PIZZA)}.${"00".repeat(32)}`)).voteNews).toBe("unknown");
  expect(saved.voteKeys).toBeUndefined();
  for (const bad of ["#vote=", `#vote=${hex(PIZZA)}`, `#vote=${hex(PIZZA)}.zz`]) expect(readLink(bad)).toEqual({});
});

const box = (n: number) => { const [p] = keys([new Uint8Array(32).fill(n)]); return { locks: [p, p, p], without: [p, p, p] }; };
it("an organiser's part goes out for the first sealed votes this browser saw, and never for others", async () => {
  vi.useFakeTimers(); try {
    const now = BigInt(Math.floor(Date.now() / 1000)); shown.votes.set(hex(PIZZA), { keys: keys(secrets), ends: now - 100n }); shown.boxes = [box(8), box(9)]; sent.calls = []; sent.refuse = 0;
    const pass = await open(`#organiser=${hex(secrets[0]!)}`);
    // Refused, and the page tries again by itself. An honest record is still the same one, so that has to work.
    sent.refuse = 1; const good = pass.helpCount(PIZZA, 0); await vi.runAllTimersAsync(); expect(await good).toBe(false); expect(sent.calls).toEqual(["helpCount", "helpCount"]);
    // Between two tries the server shows somebody else's vote.
    sent.calls = []; shown.boxes = [box(10), box(9)]; const lied = pass.helpCount(PIZZA, 0).catch((e: Error) => e.message); await vi.runAllTimersAsync();
    expect(await lied).toContain("The sealed votes are not the ones you helped with before"); expect(sent.calls).toEqual([]);
    const later = (await open("")).helpCount(PIZZA, 0).catch((e: Error) => e.message); await vi.runAllTimersAsync(); expect(await later).toContain("The sealed votes are not the ones"); // also after a reload
  } finally { vi.useRealTimers(); shown.boxes = []; }
});
it("right after the end it waits a moment, so a late vote isn't mistaken for a lie", async () => {
  vi.useFakeTimers(); try {
    const now = BigInt(Math.floor(Date.now() / 1000)); shown.votes.set(hex(PIZZA), { keys: keys(secrets), ends: now - 1n }); shown.boxes = [box(8)]; sent.calls = []; sent.refuse = 0;
    const work = (await open(`#organiser=${hex(secrets[0]!)}`)).helpCount(PIZZA, 0); await vi.advanceTimersByTimeAsync(30_000); expect(sent.calls).toEqual([]);
    shown.boxes = [box(8), box(9)]; await vi.runAllTimersAsync(); expect(await work).toBe(false); expect(sent.calls).toEqual(["helpCount"]);
  } finally { vi.useRealTimers(); shown.boxes = []; }
});
