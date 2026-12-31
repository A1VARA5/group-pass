// What a link may change in this browser, and what it may not. Both were found by Beo Halfhand in a peer review, 30 December 2026.
// And what an organiser gives their part for.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ecAdd, ecMulGenerator, jubjubSchnorrSign, CompactTypeField, CompactTypeVector } from "@midnightntwrk/midnight-js-protocol/v9/compact-runtime";
import { activeOrganiserSecret, countNumber, keysMark, locksMark, pureCircuits, randomSecret, votesMark, votesReal } from "./contract";
import { linkState, myVote, readLink, toCompare, voteLink } from "../lib/pass";

const shown = vi.hoisted(() => ({ votes: new Map<string, { keys: unknown[]; ends?: bigint; proofs?: unknown[] }>(), boxes: [] as { locks: unknown[] }[], ballots: [] as [Uint8Array, unknown][], voters: undefined as bigint | undefined, locks: [] as (string | undefined)[], early: "" as string }));
vi.mock("@midnightntwrk/midnight-js-contracts", () => ({ findDeployedContract: async () => ({ callTx: {} }) }));
vi.mock("./providers", () => ({ contractStateData: () => null }));
const sent = vi.hoisted(() => ({ calls: [] as string[], refuse: 0 }));
vi.mock("../../../contract/roomy.js", async (real) => ({ ...(await real<object>()), roomyCall: async (_: unknown, { circuitId, beforeSend }: { circuitId: string; beforeSend?: () => Promise<void> }) => { await beforeSend?.(); shown.early = JSON.stringify(saved?.cast ?? {}); sent.calls.push(circuitId); if (sent.refuse-- > 0) throw new Error("The network did not accept this. Nothing was charged to you."); return "went out"; } }));
vi.mock("./contract", async (real) => ({ ...(await real<object>()), ledger: () => record, takeLocks: () => shown.locks.shift() }));
import { proveLocks } from "../../../contract/witnesses.js";
import { openPass } from "./member-pass-api";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex"), PIZZA = new Uint8Array(32).fill(5), secrets = [1, 2, 3].map((n) => new Uint8Array(32).fill(n)), keys = (from: Uint8Array[]) => from.map((s) => pureCircuits.countingKey(s));
const HOME = "ab".repeat(32), ENDS = 4_000_000_000n, group = (h: string) => Uint8Array.from(Buffer.from(h, "hex"));
/** The proof an organiser's browser makes when they get ready to count. */
const proofs = (from: Uint8Array[], home = HOME) => from.map((s) => jubjubSchnorrSign(new CompactTypeVector(1, CompactTypeField), [pureCircuits.keyMark(group(home))], pureCircuits.scalarOf(s)));
const real = (from: Uint8Array[], more = {}) => ({ keys: keys(from), proofs: proofs(from), ends: ENDS, ...more });
const record = { results: { member: () => false }, proofs: { member: (id: Uint8Array) => shown.votes.get(hex(id))?.proofs !== undefined, lookup: (id: Uint8Array) => shown.votes.get(hex(id))!.proofs }, votes: { member: (id: Uint8Array) => shown.votes.has(hex(id)), lookup: (id: Uint8Array) => shown.votes.get(hex(id)) }, parts: { member: () => false }, voted: { member: () => shown.ballots.length > 0, lookup: () => Object.assign([...shown.ballots], { member: (m: Uint8Array) => shown.ballots.some(([x]) => hex(x) === hex(m)), lookup: (m: Uint8Array) => shown.ballots.find(([x]) => hex(x) === hex(m))![1] }) }, sealedVotes: { lookup: () => ({ read: () => shown.voters }) }, boxes: { member: () => shown.boxes.length > 0, lookup: () => ({ size: () => 16n, lookup: (i: bigint) => shown.boxes[Number(i)] ?? { locks: [0, 1, 2].map(() => ecMulGenerator(0n)) } }) } } as never;
let saved: any;
const providers = { privateStateProvider: { forContract: () => ({ get: async () => saved, set: async (_: string, s: unknown) => { saved = s; } }) }, publicDataProvider: { queryContractState: async () => ({}) } } as never;
const open = (link: string) => openPass(providers, HOME, readLink(link.slice(link.indexOf("#"))));
const organisers = (s: Uint8Array) => ({ organisers: { member: (k: Uint8Array) => hex(k) === hex(pureCircuits.organiserKey(s)) } }) as never;
beforeEach(() => { saved = null; shown.votes.clear(); vi.stubGlobal("navigator", { locks: { request: (_: string, work: () => Promise<unknown>) => work() } }); clock = () => Date.now(); vi.stubGlobal("fetch", async () => ({ headers: new Headers({ date: new Date(clock()).toUTCString() }), json: async () => block() })); block = () => ({ data: { block: { timestamp: Date.now() } } }); });
let block: () => unknown;
let clock = () => Date.now(); // the server's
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
  shown.votes.set(hex(PIZZA), real(secrets));
  const link = voteLink("https://x.test", PIZZA, record);
  await expect((await open("")).cast(PIZZA, true)).rejects.toThrow("Open the vote link from your group first");
  const pass = await open(link);
  expect([pass.voteNews, linkState(pass.state, PIZZA, HOME, record)]).toEqual(["fits", "fits"]);
  shown.locks = ["x"]; await pass.cast(PIZZA, true); expect(sent.calls).toEqual(["cast"]);
  await expect(pass.cast(new Uint8Array(32).fill(6), true)).rejects.toThrow("Open the vote link from your group first");
  expect(linkState((await open("")).state, PIZZA, HOME, record)).toBe("fits"); // still there after a reload
});

it("says so when the server shows other keys than the link, before and after", async () => {
  shown.votes.set(hex(PIZZA), real(secrets));
  const link = voteLink("https://x.test", PIZZA, record), others = [secrets[0]!, randomSecret(), randomSecret()], other = keys(others);
  shown.votes.set(hex(PIZZA), real(others));
  const lied = await open(link);
  expect(lied.voteNews).toBe("changed");
  expect(linkState(lied.state, PIZZA, HOME, record)).toBe("none"); // a link that doesn't fit is not kept
  shown.votes.set(hex(PIZZA), real(secrets));
  await open(link);
  shown.votes.set(hex(PIZZA), real(others));
  expect(linkState(saved, PIZZA, HOME, record)).toBe("changed");
  // A second link that fits the lie doesn't push the first one out.
  expect((await open(`#vote=${hex(PIZZA)}.${keysMark(PIZZA, { keys: other, ends: ENDS })}`)).voteNews).toBe("changed");
  expect(linkState(saved, PIZZA, HOME, record)).toBe("changed");
});

it("a link to a vote that isn't there yet is not kept, and half a link is no link", async () => {
  expect((await open(`#vote=${hex(PIZZA)}.${"00".repeat(32)}`)).voteNews).toBe("unknown");
  expect(saved.voteKeys).toBeUndefined();
  for (const bad of ["#vote=", `#vote=${hex(PIZZA)}`, `#vote=${hex(PIZZA)}.zz`]) expect(readLink(bad)).toEqual({});
});

type Ballot = { mark: Uint8Array<ArrayBufferLike>; vote: { locks: ReturnType<typeof ecMulGenerator>[]; proof: ReturnType<typeof jubjubSchnorrSign> } };
/** One real sealed vote, made like the contract asks for it. */
const ballot = (n: number, { id = PIZZA, mark = new Uint8Array(32).fill(n), home = HOME }: { id?: Uint8Array; mark?: Uint8Array; home?: string } = {}): Ballot => {
  const rs = [1n, 2n, 3n].map((i) => BigInt(n) * 1000n + i);
  const locks = rs.map((x) => ecMulGenerator(x)), all = pureCircuits.voteMark(group(home), id, mark, locks);
  return { mark, vote: { locks, proof: proveLocks(all, rs) } };
};
const sum = (all: Ballot[], times = all.map(() => 1)) => [0, 1, 2].map((i) => all.flatMap((b, n) => Array<Ballot>(times[n]!).fill(b)).reduce((a, b) => ecAdd(a, b.vote.locks[i]!), ecMulGenerator(0n)));
/** What the server says is in the boxes. */
const seal = (all: Ballot[], boxes = [{ locks: sum(all) }], voters = BigInt(all.length)) => { shown.ballots = all.map((b) => [b.mark, b.vote]); shown.boxes = boxes; shown.voters = voters; };
const ended = () => real(secrets, { ends: BigInt(Math.floor(Date.now() / 1000)) - 100n }), number = () => toCompare(PIZZA, HOME, record)!;
const said = async (work: Promise<unknown>) => { const end = work.then(String, (e: Error) => e.message); await vi.runAllTimersAsync(); return end; };
beforeEach(() => { shown.ballots = []; shown.boxes = []; shown.voters = undefined; shown.locks = []; sent.calls = []; sent.refuse = 0; });

it("an organiser's part goes out for the first sealed votes this browser saw, and never for others", async () => {
  vi.useFakeTimers(); try {
    shown.votes.set(hex(PIZZA), ended()); seal([1, 2, 3].map((n) => ballot(n)));
    await open(voteLink("https://x.test", PIZZA, record)); const pass = await open(`#organiser=${hex(secrets[0]!)}`), first = number();
    // Refused, and the page tries again by itself. An honest record is still the same one, so that has to work.
    sent.refuse = 1; expect(await said(pass.helpCount(PIZZA, 0, first))).toBe("false"); expect(sent.calls).toEqual(["helpCount", "helpCount"]);
    // Then the server shows other votes, all of them real.
    sent.calls = []; seal([1, 2, 4].map((n) => ballot(n))); expect(number()).not.toBe(first);
    for (const [who, n] of [[pass, first], [pass, number()], [await open(""), number()]] as const) expect(await said(who.helpCount(PIZZA, 0, n))).toContain("The sealed votes are not the ones you helped with before"); // also after a reload
    expect(sent.calls).toEqual([]);
  } finally { vi.useRealTimers(); }
});
it("the number that was compared is the one that counts", async () => {
  shown.votes.set(hex(PIZZA), ended()); seal([1, 2, 3].map((n) => ballot(n))); await open(voteLink("https://x.test", PIZZA, record)); const compared = number();
  expect(compared).toMatch(/^(\d{4} ){7}\d{4}$/); expect(countNumber(votesMark(record, PIZZA))).toBe(compared);
  seal([1, 2, 4].map((n) => ballot(n)));
  await expect((await open(`#organiser=${hex(secrets[0]!)}`)).helpCount(PIZZA, 0, compared)).rejects.toThrow("That's not the number of the votes on your page");
  expect([saved.sealed, sent.calls]).toEqual([undefined, []]); // nothing was settled either
});
const three = () => [1, 2, 3].map((n) => ballot(n)), moved = (from: Ballot, to: number[]) => ({ ...from, vote: { ...from.vote, locks: to.map((i) => from.vote.locks[i]!) } });
it.each<[string, () => void]>([
  ["every vote with its own weight in the boxes", () => { const all = three(); seal(all, [{ locks: sum(all, [1, 2, 4]) }]); }],
  ...[0, 1, 2].map((pair): [string, () => void] => [`a weight in lock ${pair} only`, () => { const all = three(), heavy = sum(all, [1, 2, 4]); seal(all, [{ locks: sum(all).map((x, i) => (i === pair ? heavy[i]! : x)) }]); }]),
  ["the same vote again under another name", () => { const all = three(); seal([...all, { ...all[0]!, mark: new Uint8Array(32).fill(9) }]); }],
  ["the same vote twice", () => { const all = three(); seal([...all, all[0]!]); }],
  ["a lock in the place of another one", () => { const [a, ...rest] = three(); seal([moved(a!, [1, 0, 2]), ...rest]); }],
  ["a vote from another question", () => seal([ballot(1, { id: new Uint8Array(32).fill(6) }), ballot(2), ballot(3)])],
  ["a vote from another group", () => seal([ballot(1, { home: "cd".repeat(32) }), ballot(2), ballot(3)])],
  ["a lock that is one off", () => { const [a, ...rest] = three(); seal([{ ...a!, vote: { ...a!.vote, locks: [ecAdd(a!.vote.locks[0]!, ecMulGenerator(1n)), ...a!.vote.locks.slice(1)] } }, ...rest]); }],
  ["more votes in the total than in the list", () => { const all = three(); seal(all, undefined, 4n); }],
])("nobody counts %s", async (_, lie) => {
  shown.votes.set(hex(PIZZA), ended()); seal(three()); expect(votesReal(record, group(HOME), PIZZA)).toBe(true); const good = number();
  await open(voteLink("https://x.test", PIZZA, record)); const pass = await open(`#organiser=${hex(secrets[0]!)}`);
  lie(); expect([votesReal(record, group(HOME), PIZZA), number()]).toEqual([false, undefined]);
  await expect(pass.helpCount(PIZZA, 0, good)).rejects.toThrow("These sealed votes are not the ones people made");
  expect([saved.sealed, sent.calls]).toEqual([undefined, []]);
});
it("a proof that was fine for one group is still refused for another, and other locks under the same names are another number", () => {
  shown.votes.set(hex(PIZZA), ended()); seal(three()); const first = number();
  expect([votesReal(record, group(HOME), PIZZA), votesReal(record, group("cd".repeat(32)), PIZZA)]).toEqual([true, false]);
  seal(three().map((b, i) => ballot(i + 4, { mark: b.mark }))); expect(votesReal(record, group(HOME), PIZZA)).toBe(true); expect(number()).not.toBe(first);
});
it("nobody counts a record that suddenly has no votes in it, and no set of votes gets agreed to there", async () => {
  shown.votes.set(hex(PIZZA), ended()); seal(three()); await open(voteLink("https://x.test", PIZZA, record)); const pass = await open(`#organiser=${hex(secrets[0]!)}`), good = number();
  shown.boxes = []; await expect(pass.helpCount(PIZZA, 0, good)).rejects.toThrow("These sealed votes are not the ones people made"); expect([saved.sealed, sent.calls]).toEqual([undefined, []]);
});
it("a phone that runs ahead doesn't agree to a set of votes before the last one is in", async () => {
  shown.votes.set(hex(PIZZA), ended()); seal(three()); await open(voteLink("https://x.test", PIZZA, record)); const pass = await open(`#organiser=${hex(secrets[0]!)}`);
  for (const time of [() => Date.now() - 60_000, () => NaN]) { if (Number.isNaN(time())) vi.stubGlobal("fetch", async () => ({ headers: new Headers() })); else clock = time; await expect(pass.helpCount(PIZZA, 0, number())).rejects.toThrow("The last votes can still come in"); }
  expect([saved.sealed, sent.calls]).toEqual([undefined, []]);
});
it("an indexer that's a few blocks behind ties nobody to a set without the last votes", async () => {
  shown.votes.set(hex(PIZZA), ended()); const ends = Number(shown.votes.get(hex(PIZZA))!.ends) * 1000; seal(three()); await open(voteLink("https://x.test", PIZZA, record)); const pass = await open(`#organiser=${hex(secrets[0]!)}`);
  for (const said of [{ data: { block: { timestamp: ends } } }, { data: { block: { timestamp: ends / 1000 + 9_000 } } }, { data: { block: null } }, { errors: [] }, null]) { block = () => said; await expect(pass.helpCount(PIZZA, 0, number())).rejects.toThrow("The last votes can still come in"); }
  expect([saved.sealed, sent.calls]).toEqual([undefined, []]);
  block = () => ({ data: { block: { timestamp: ends + 1 } } }); await pass.helpCount(PIZZA, 0, number()); expect(sent.calls).toEqual(["helpCount"]);
});
it("another end is another link, and whoever opened the vote notices it first", async () => {
  shown.votes.set(hex(PIZZA), real(secrets)); await open(voteLink("https://x.test", PIZZA, record)); let pass = await open(`#organiser=${hex(secrets[0]!)}`); expect(linkState(pass.state, PIZZA, HOME, record)).toBe("fits");
  shown.votes.set(hex(PIZZA), real(secrets, { ends: ENDS - 1000n })); expect(linkState(pass.state, PIZZA, HOME, record)).toBe("changed");
  // No link yet, and the server shows an earlier end from the start.
  saved = null; pass = await open(`#organiser=${hex(secrets[0]!)}`); await pass.openVote(PIZZA, ENDS, { organisers: [] } as never);
  expect(linkState(pass.state, PIZZA, HOME, record)).toBe("changed"); await expect(pass.standBehind(PIZZA, record)).rejects.toThrow("The counting keys or the end of this vote changed"); expect(saved.voteKeys?.[hex(PIZZA)]).toBeUndefined();
});
it("a vote with my old answer is not mine any more once I picked another one", async () => {
  shown.votes.set(hex(PIZZA), good()); const pass = await open(voteLink("https://x.test", PIZZA, record)); vi.useFakeTimers();
  try { shown.locks = Array.from({ length: 20 }, (_, i) => `yes ${i}`); sent.refuse = 99; await said(pass.cast(PIZZA, true)); expect(saved.cast[hex(PIZZA)].locks.length).toBeGreaterThan(0);
    sent.refuse = 0; shown.locks = ["no"]; await said(pass.cast(PIZZA, false)); expect(saved.cast[hex(PIZZA)]).toEqual({ locks: ["no"], older: Array.from({ length: 6 }, (_, i) => `yes ${i}`), landed: "no", at: expect.any(Number) }); } finally { vi.useRealTimers(); }
});
it("a voter's page writes the locks down before the vote leaves, and looks for them later", async () => {
  const gone = ended(); shown.votes.set(hex(PIZZA), gone); let pass = await open(voteLink("https://x.test", PIZZA, record)); expect(myVote(pass.state, PIZZA, HOME, record)).toBe("none");
  const mark = pureCircuits.ballotFor(pass.state.secret, PIZZA, group(HOME)), mine = ballot(7, { mark }), other = ballot(8, { mark }), locks = (b: Ballot) => locksMark(PIZZA, b.vote.locks);
  vi.useFakeTimers(); try { shown.locks = [locks(other), locks(mine)]; sent.refuse = 1; expect(await said(pass.cast(PIZZA, true))).toBe("undefined"); } finally { vi.useRealTimers(); } // the second try went out
  expect(JSON.parse(shown.early)[hex(PIZZA)]).toEqual({ locks: [locks(other), locks(mine)], older: [] });
  expect(saved.cast[hex(PIZZA)]).toEqual({ locks: [locks(other), locks(mine)], older: [], landed: locks(mine), at: expect.any(Number) });
  seal([ballot(1), ballot(2), mine]); pass = await open(""); expect(myVote(pass.state, PIZZA, HOME, record)).toBe("in");
  // The server swaps the vote for one of its own, under my name. The proof is fine, the locks are not mine.
  const swapped = [ballot(1), ballot(2), ballot(9, { mark })]; seal(swapped); expect([votesReal(record, group(HOME), PIZZA), myVote(pass.state, PIZZA, HOME, record)]).toEqual([true, "missing"]);
  // An organiser whose own vote was left out gives no part.
  shown.votes.set(hex(PIZZA), gone); pass = await open(`#organiser=${hex(A)}`);
  for (const all of [swapped, [ballot(1), ballot(2), ballot(3)]]) { seal(all); for (const without of [false, true]) await expect(pass.helpCount(PIZZA, 0, number(), without)).rejects.toThrow("Your own vote is not among the sealed ones"); }
  expect(sent.calls).toEqual(["cast", "cast"]);
});
it("a vote that never went out doesn't stop its organiser from counting", async () => {
  const gone = ended(); shown.votes.set(hex(PIZZA), gone); await open(voteLink("https://x.test", PIZZA, record)); const pass = await open(`#organiser=${hex(A)}`);
  vi.useFakeTimers(); try {
    shown.locks = Array.from({ length: 20 }, (_, i) => `try ${i}`); sent.refuse = 99; expect(await said(pass.cast(PIZZA, true))).toContain("did not accept"); expect(saved.cast[hex(PIZZA)].landed).toBeUndefined();
    sent.refuse = 0; sent.calls = []; shown.votes.set(hex(PIZZA), gone); seal(three()); expect(await said(pass.helpCount(PIZZA, 0, number()))).toContain("Your own vote is not among the sealed ones"); expect(sent.calls).toEqual([]);
    expect(await said(pass.helpCount(PIZZA, 0, number(), true))).toBe("false"); expect(sent.calls).toEqual(["helpCount"]); // but only when its owner says so
  } finally { vi.useRealTimers(); }
});

// The server helps itself to the third seat. Every one of these has two real keys in it, so two organisers would each find their own.
const [A, B, C] = secrets as [Uint8Array, Uint8Array, Uint8Array], good = () => real(secrets);
const BAD: [string, () => { keys: unknown[]; proofs?: unknown[] }][] = [
  ["a key without its own proof", () => ({ ...good(), keys: keys([A, B, randomSecret()]) })],
  ["a proof of somebody else's key", () => ({ ...good(), proofs: proofs([A, B, A]) })],
  ["a proof from another group", () => ({ ...good(), proofs: [...proofs([A, B]), ...proofs([C], "cd".repeat(32))] })],
  ["the same organiser twice, who could then open every vote alone", () => real([A, B, A])],
  ["a key that isn't on the curve", () => { const real = good(); return { ...real, keys: [real.keys[0], real.keys[1], { x: 1n, y: 1n }] }; }],
  ["no proofs at all", () => ({ keys: keys(secrets), ends: ENDS })],
];
it.each(BAD)("no link, no vote and no counting with %s", async (_, lie) => {
  shown.votes.set(hex(PIZZA), lie()); sent.calls = [];
  const link = voteLink("https://x.test", PIZZA, record), pass = await open(`#organiser=${hex(A)}`);
  expect(linkState(pass.state, PIZZA, HOME, record)).toBe("madeUp");
  await expect(pass.standBehind(PIZZA, record)).rejects.toThrow("One of the counting keys in this vote is made up");
  expect((await open(link)).voteNews).toBe("madeUp"); // the link fits the lie, and that's not enough
  expect(saved.voteKeys).toBeUndefined();
  // Kept from an earlier look, and the server only drops the proofs later.
  saved = { ...saved, voteKeys: { [hex(PIZZA)]: link.split(".").at(-1)! } };
  expect(linkState(saved, PIZZA, HOME, record)).toBe("madeUp");
  await expect((await open("")).helpCount(PIZZA, 0, "")).rejects.toThrow("One of the counting keys in this vote is made up");
  expect(sent.calls).toEqual([]);
});
it("an organiser gives out a link only for a vote with their own key in it", async () => {
  shown.votes.set(hex(PIZZA), good());
  await expect((await open(`#organiser=${hex(randomSecret())}`)).standBehind(PIZZA, record)).rejects.toThrow("Your counting key is not in this vote");
  expect(saved.voteKeys).toBeUndefined(); saved = null;
  const pass = await open(`#organiser=${hex(B)}`); await pass.standBehind(PIZZA, record);
  expect(linkState(pass.state, PIZZA, HOME, record)).toBe("fits");
});
it("an organiser doesn't count a question whose link they never opened", async () => {
  const now = BigInt(Math.floor(Date.now() / 1000)); shown.votes.set(hex(PIZZA), real(secrets, { ends: now - 100n })); sent.calls = [];
  await expect((await open(`#organiser=${hex(A)}`)).helpCount(PIZZA, 0, "")).rejects.toThrow("Open the vote link from your group first");
  await open(voteLink("https://x.test", PIZZA, record)); shown.votes.set(hex(PIZZA), real([A, randomSecret(), randomSecret()], { ends: now - 100n }));
  await expect((await open("")).helpCount(PIZZA, 0, "")).rejects.toThrow("The counting keys or the end of this vote changed");
  expect(sent.calls).toEqual([]);
});
