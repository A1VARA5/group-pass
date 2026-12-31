// @vitest-environment node
// The real page code against a server that answers every look at the chain with whatever helps it. Only the last step, proving and sending, is replaced.
// All of these worked before 31 December 2026: every answer for one press each, the answers of two people, and the score while people still vote.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
await vi.hoisted(async () => { const { JSDOM } = (await import("jsdom" as string)) as any; const w = new JSDOM("<!doctype html><body></body>", { url: "https://x.test/", pretendToBeVisual: true }).window as any; for (const k of ["window", "document", "HTMLElement", "HTMLInputElement", "HTMLIFrameElement", "Node", "Element", "Event", "MouseEvent", "KeyboardEvent", "MutationObserver", "getComputedStyle", "DocumentFragment"]) Object.defineProperty(globalThis, k, { value: k === "window" ? w : w[k], configurable: true, writable: true }); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { LedgerParameters, ZswapChainState } from "@midnightntwrk/midnight-js-protocol/v9";
import { ContractOperation, CompactTypeField, CompactTypeUnsignedInteger, ContractState, StateMap, StateValue, ecAdd, ecMul, ecMulGenerator, type JubjubPoint } from "@midnightntwrk/midnight-js-protocol/v9/compact-runtime";
import { NodeZkConfigProvider } from "@midnightntwrk/midnight-js-node-zk-config-provider";
import { SerializedContractState, SerializedLedgerParameters, SerializedZswapChainState, SucceedEntirely } from "@midnightntwrk/midnight-js-types";
import { group, name } from "../../../src/test/group.js";
import { Contract, ledger, pureCircuits, zkConfigPath } from "../../../contract/index.js";
import { CIRCUITS } from "../../../src/server/rules.js";
import { activeOrganiserSecret, CURVE_ORDER, proveLocks, randomScalar } from "../../../contract/witnesses.js";
import { locksMark, NO_TOTAL, votesReal } from "../../../contract/count.js";
import { everything } from "../lib/again";
import { myVote, plainReason, requests, shortKey, toCompare, voteLink, readLink } from "../lib/pass";

const net = vi.hoisted(() => ({ sent: [] as any[], fail: undefined as undefined | (() => void), lost: false, watch: undefined as undefined | ((p: any) => Promise<any>) }));
vi.mock("@midnightntwrk/midnight-js-contracts", async (real) => ({ ...(await real<object>()), findDeployedContract: async () => ({}), submitTx: async (p: any, { unprovenTx, circuitId }: any) => { if (net.watch) return net.watch(p); if (net.lost) { await p.midnightProvider.submitTx(unprovenTx); throw new Error("Response not successful: Received status code 502"); } net.sent.push({ circuitId, tx: unprovenTx }); net.fail?.(); return { status: SucceedEntirely }; } }));
import { openPass } from "./member-pass-api";
import { Actions } from "../components/private-side";
import { PublicSide } from "../components/public-side";

const PIZZA = name("Pizza?"), NOW = 1_800_000_000, ENDS = BigInt(NOW + 600), un = (s: string) => Uint8Array.from(Buffer.from(s, "hex"));
const key = new Uint8Array(readFileSync("../src/test/any.verifier"));
const zk = Object.assign(new NodeZkConfigProvider<string>(zkConfigPath), { getVerifierKey: async () => key as never, getVerifierKeys: async (ids: string[]) => ids.map((id) => [id, key]) as never });
const G = (n: bigint) => ecMulGenerator(((n % CURVE_ORDER) + CURVE_ORDER) % CURVE_ORDER);
const wrap = (data: any) => { const s = new ContractState(); s.data = data; for (const c of CIRCUITS) { const op = new ContractOperation(); op.verifierKey = key; s.setOperation(c, op); } return { contractState: SerializedContractState.fromBytes("v9", s.serialize()), ledgerParameters: SerializedLedgerParameters.fromBytes("v9", LedgerParameters.initialParameters().serialize()), zswapChainState: SerializedZswapChainState.fromBytes("v9", new ZswapChainState().serialize()) }; };

type Entry = { mark: Uint8Array; locks: JubjubPoint[]; proof: any };
type W = Awaited<ReturnType<typeof world>>;
/** A real group and real votes, each alone in its own box, so the server knows the locks and masked answer of each. */
async function world(answers: boolean[]) {
  const g = await group(answers.length); await g.allReady(); const before = (g.sim as any).state; await g.openVote(PIZZA, ENDS); const empty = (g.sim as any).state;
  const seen: (Entry & { without: JubjubPoint[] })[] = [], home = un(g.sim.address);
  for (const [i, a] of answers.entries()) { await g.by(g.people[i]!, "cast", PIZZA, a, BigInt(i)); const mark = pureCircuits.ballotFor(g.people[i]!.secret, PIZZA, home), v = g.read().voted.lookup(PIZZA).lookup(mark), b = g.read().boxes.lookup(PIZZA).lookup(BigInt(i)); seen.push({ mark, locks: v.locks, proof: v.proof, without: b.without }); }
  const real = (g.sim as any).state, keys = g.read().votes.lookup(PIZZA).keys, link = voteLink("https://x.test", PIZZA, g.read());
  return { g, before, empty, real, seen, home, keys, link, address: g.sim.address };
}
/** What the server can make alone: a lock with its own randomness. */
const own = (r = randomScalar()) => ({ r, lock: G(r) });
/** A false record: any list of ballots, their locks added up in the boxes. */
async function forge(w: W, list: Entry[], { base = w.empty, noCheck = false } = {}) {
  const sim = w.g.sim as any, keep = sim.state, p = (Contract as any).prototype, old = { b: p._ballotFor_0, r: p._voteRandomness_0, l: p._lockProof_0, m: p._ecMulGenerator_0, v: p._provenVote_0 };
  const clock = Date.now(); vi.setSystemTime(NOW * 1000); sim.state = base;
  try { for (const [i, e] of list.entries()) { let n = 9; p._ballotFor_0 = () => e.mark; p._voteRandomness_0 = () => { n = 0; return [1n, 2n, 3n]; }; p._lockProof_0 = () => e.proof; p._ecMulGenerator_0 = function (x: any) { return n < 3 ? e.locks[n++] : old.m.call(this, x); }; if (noCheck) p._provenVote_0 = () => true;
    sim.privateState = w.g.people[0]; await sim.call("cast", PIZZA, false, BigInt(i % 16)); } return sim.state; }
  finally { Object.assign(p, { _ballotFor_0: old.b, _voteRandomness_0: old.r, _lockProof_0: old.l, _ecMulGenerator_0: old.m, _provenVote_0: old.v }); sim.state = keep; vi.setSystemTime(clock); }
}
/** One person's browser with the real page code. `serve` is the server: it answers each look at the chain with what it likes. */
function browser(w: W, state: any) {
  const box = { saved: state as any, looks: 0, serve: (_look: number) => w.real as any };
  const answer = async () => wrap(box.serve(++box.looks));
  const providers = { midnightProvider: { submitTx: async (tx: unknown) => { net.sent.push({ circuitId: "paid", tx }); return "id"; } }, config: { networkId: "undeployed", ttlSeconds: 1800 }, zkConfigProvider: zk, privateStateProvider: { forContract: () => ({ get: async () => box.saved, set: async (_: string, s: unknown) => { box.saved = s; } }) },
    publicDataProvider: { queryBlock: async () => ({ hash: "00".repeat(32) }), queryContractState: answer, queryZSwapAndContractState: answer }, walletProvider: { getCoinPublicKey: () => "01".repeat(32), getEncryptionPublicKey: () => "02".repeat(32) } } as never;
  return Object.assign(box, { providers: providers as any, open: (link = "") => openPass(providers, w.address, readLink(link.slice(link.indexOf("#")))) });
}
const read = (s: any) => ledger(s);
beforeEach(() => { net.sent = []; net.fail = undefined; net.lost = false; net.watch = undefined; vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW * 1000); vi.stubGlobal("fetch", async () => ({ headers: new Headers({ date: new Date().toUTCString() }), json: async () => ({ data: { block: { timestamp: Date.now() } } }) })); vi.stubGlobal("navigator", { locks: { request: (_: string, work: () => Promise<unknown>) => work() } }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const why = async (work: Promise<unknown>) => everything(await work.then(() => "it went out", (e: unknown) => e)).map((e) => e.message).join();
const calls = () => net.sent.map((c) => c.circuitId);

it("an honest count goes through, or the rest here proves nothing", async () => {
  const w = await world([true, false, true]); vi.setSystemTime((NOW + 700) * 1000);
  const b = browser(w, { ...w.g.bosses[0] }), pass = await b.open(w.link); expect(await pass.helpCount(PIZZA, 0, toCompare(PIZZA, w.address, read(w.real))!)).toBe(false);
  (w.g.sim as any).state = w.real; await w.g.help(PIZZA, 0); const half = (w.g.sim as any).state, second = browser(w, { ...w.g.bosses[1] }), p2 = await second.open(w.link); second.serve = () => half;
  expect(await p2.helpCount(PIZZA, 1, toCompare(PIZZA, w.address, read(half))!)).toBe(true); expect(calls()).toEqual(["helpCount", "helpCount"]);
});
it("no order of true, old and weighed records gets a part out of an organiser", async () => {
  const answers = [true, false, true, true, false], w = await world(answers); vi.setSystemTime((NOW + 700) * 1000);
  const weigh = (p: JubjubPoint, i: number) => ecMul(p, 2n ** BigInt(i)), heavy = await forge(w, w.seen.map((e, i) => ({ ...e, locks: e.locks.map((l) => weigh(l, i)) })), { noCheck: true });
  const good = toCompare(PIZZA, w.address, read(w.real))!, faces = [w.real, w.before, w.empty, heavy]; expect(toCompare(PIZZA, w.address, read(heavy))).toBeUndefined();
  for (let order = 0; order < 4 ** 3; order++) { // three looks for one press, the call is made from the last one
    const b = browser(w, { ...w.g.bosses[0] }), pass = await b.open(w.link), pick = [order % 4, (order >> 2) % 4, order >> 4]; if (pick[2] === 0) continue; // on the true record a part is fine
    net.sent = []; b.looks = 0; b.serve = (n) => faces[pick[Math.min(n, 3) - 1]!]; await why(pass.helpCount(PIZZA, 0, good)); expect(calls(), pick.join()).toEqual([]);
  }
}, 60_000);
it("a real lock next to two of the server's own is no vote", async () => {
  const w = await world([true, false, true, true]), [a, b, c, x] = w.seen as [any, any, any, any]; vi.setSystemTime((NOW + 700) * 1000);
  for (const keep of [0, 1, 2]) {
    const mine = [own(), own(), own()], locks = [0, 1, 2].map((p) => (p === keep ? x.locks[p] : mine[p]!.lock)), all = pureCircuits.voteMark(w.home, PIZZA, x.mark, locks);
    // Everything the server has: the voter's old proof, and one made without the lock it doesn't know.
    let lie: any; for (const proof of [x.proof, proveLocks(all, mine.map((m, p) => (p === keep ? 0n : m.r))), proveLocks(all, mine.map((m) => m.r))]) { lie = await forge(w, [a, b, c, { mark: x.mark, locks, proof }], { noCheck: true }); expect(votesReal(read(lie), w.home, PIZZA)).toBe(false); }
    const o = browser(w, { ...w.g.bosses[0] }), pass = await o.open(w.link); o.serve = () => lie; expect(await why(pass.helpCount(PIZZA, 0, toCompare(PIZZA, w.address, read(w.real))!))).toContain("These sealed votes are not the ones people made");
  }
  // All three their own is a vote like any other, so the check isn't just saying no to everything.
  const mine = [own(), own(), own()], locks = mine.map((m) => m.lock); expect(votesReal(read(await forge(w, [a, b, c, { mark: x.mark, locks, proof: proveLocks(pureCircuits.voteMark(w.home, PIZZA, x.mark, locks), mine.map((m) => m.r)) }])), w.home, PIZZA)).toBe(true);
  expect(calls()).toEqual([]);
}, 60_000);
it("no lock of the server's own cancels a real one out of the proof", async () => {
  // One proof stands for three locks. Whoever knew the weights first would pick the third lock so that the real one drops out. But the weights come out of all three.
  const w = await world([true, false, true]), x = w.seen[0]!, a = own(), b = own(), minus = (p: JubjubPoint) => ecMul(p, CURVE_ORDER - 1n), inverse = (n: bigint) => { let [r, s, base, e] = [1n, 0n, n % CURVE_ORDER, CURVE_ORDER - 2n]; for (; e > 0n; e >>= 1n, base = (base * base) % CURVE_ORDER) if (e & 1n) r = (r * base) % CURVE_ORDER; return r + s; };
  let locks = [a.lock, x.locks[1]!, b.lock], all = pureCircuits.voteMark(w.home, PIZZA, x.mark, locks);
  const w1 = pureCircuits.lockWeight(all, 1n), w2 = pureCircuits.lockWeight(all, 2n), third = ecAdd(b.lock, ecMul(minus(x.locks[1]!), (w1 * inverse(w2)) % CURVE_ORDER));
  const known = (a.r + w2 * b.r) % CURVE_ORDER, sum = (l: JubjubPoint[], one: bigint, two: bigint) => ecAdd(l[0]!, ecAdd(ecMul(l[1]!, one), ecMul(l[2]!, two))), same = (p: JubjubPoint, q: JubjubPoint) => p.x === q.x && p.y === q.y;
  locks = [a.lock, x.locks[1]!, third]; expect(same(sum(locks, w1, w2), G(known))).toBe(true); // with the old weights it would work
  all = pureCircuits.voteMark(w.home, PIZZA, x.mark, locks); expect(same(sum(locks, pureCircuits.lockWeight(all, 1n), pureCircuits.lockWeight(all, 2n)), G(known))).toBe(false);
  expect(pureCircuits.provenVote(w.home, PIZZA, x.mark, locks, proveLocks(all, [known, 0n, 0n]))).toBe(false);
});
it("an earlier end than the one in the link gets nothing counted", async () => {
  const w = await world([true, false, true, true]); (w.g.sim as any).state = w.before; await w.g.openVote(PIZZA, BigInt(NOW + 10)); const early = await forge(w, w.seen.slice(0, 3), { base: (w.g.sim as any).state }); vi.setSystemTime((NOW + 100) * 1000);
  const b = browser(w, { ...w.g.bosses[0] }), pass = await b.open(w.link); b.serve = () => early; expect(await why(pass.helpCount(PIZZA, 0, toCompare(PIZZA, w.address, read(early))!))).toContain("The counting keys or the end of this vote changed");
  b.looks = 0; b.serve = (n) => (n < 3 ? w.real : early); expect(await why(pass.helpCount(PIZZA, 0, toCompare(PIZZA, w.address, read(w.real))!))).toContain("The last votes can still come in"); expect([calls(), b.saved.sealed]).toEqual([[], undefined]);
});
/** The true boxes changed to `heavy` in the first one, nothing in the others, and a 17th with what is missing to the true sum. */
function putBoxes(w: W, heavy: JubjubPoint[], rest: JubjubPoint[]) {
  const st = w.real; // walk the state tree, find the boxes map of this question, set box 0..15 and 16
  let done = 0;
  const zero = G(0n);
  const walk = (v: any): any => {
    const d = v.type();
    if (d === "array") { let out = StateValue.newArray(); for (const x of v.asArray()) out = out.arrayPush(walk(x)); return out; }
    if (d === "map") { let m = v.asMap(), out = new StateMap(); const keys = m.keys();
      const inner = keys.length === 16 && m.get(keys[0]).type() === "cell";
      if (inner && !done) { done++; const u8 = new CompactTypeUnsignedInteger(255n, 1), al = m.get(keys[0]).asCell().alignment;
        const conv = (locks: JubjubPoint[], src: any) => { const val = src.asCell().value.slice(); const enc = locks.flatMap((q) => [CompactTypeField.toValue(q.x), CompactTypeField.toValue(q.y)]).flat(); enc.forEach((e, i) => { val[i] = e; }); return StateValue.newCell({ value: val, alignment: al }); };
        for (let i = 0; i < 17; i++) { const key = { value: u8.toValue(BigInt(i)), alignment: u8.alignment() }; const src = m.get({ value: u8.toValue(BigInt(i % 16)), alignment: u8.alignment() }); out = out.insert(key, conv(i === 0 ? heavy : i === 16 ? rest : [zero, zero, zero], src)); }
        return StateValue.newMap(out); }
      for (const k of keys) out = out.insert(k, walk(m.get(k))); return StateValue.newMap(out); }
    return v;
  };
  const isCharged = typeof (st as any).state !== "undefined" ? (st as any).state : st;
  const made = walk(isCharged); expect(done).toBe(1);
  return isCharged === st ? made : new ((st as any).constructor)(made);
}
it("a 17th box can't make up for what's wrong in the first 16", async () => {
  // The page added up every box, the contract only 16. With this every answer was out, while everybody compared the true number.
  const w = await world([true, false, true, true, false]); vi.setSystemTime((NOW + 700) * 1000);
  const sum = (ps: JubjubPoint[]) => ps.reduce((a, b) => ecAdd(a, b)), minus = (p: JubjubPoint) => ecMul(p, CURVE_ORDER - 1n);
  const total = [0, 1, 2].map((k) => sum(w.seen.map((v) => v.locks[k]!))), heavy = [0, 1, 2].map((k) => sum(w.seen.map((v, i) => ecMul(v.locks[k]!, 2n ** BigInt(i)))));
  const lie = putBoxes(w, heavy, total.map((t, k) => ecAdd(t, minus(heavy[k]!)))), l = read(lie), good = toCompare(PIZZA, w.address, read(w.real))!;
  const inAll = sum([...l.boxes.lookup(PIZZA)].map(([, b]) => b.locks[0]!)); expect([l.boxes.lookup(PIZZA).size(), inAll.x === total[0]!.x]).toEqual([17n, true]); // it really is that record
  expect(votesReal(l, w.home, PIZZA)).toBe(false); expect(votesReal(read(putBoxes(w, total, [G(0n), G(0n), G(0n)])), w.home, PIZZA)).toBe(false); // an empty 17th one too, there are 16
  const b = browser(w, { ...w.g.bosses[0] }), pass = await b.open(w.link); b.serve = () => lie; expect(await why(pass.helpCount(PIZZA, 0, good))).toContain("These sealed votes are not the ones people made"); expect(calls()).toEqual([]);
});
afterEach(cleanup);
const show = (pass: any, w: W, state: any) => createElement(Actions, { pass, record: read(state), address: w.address, lookNow: async () => {} });
const said = async (page: ReturnType<typeof render>) => { const text = () => page.container.querySelector(".message p")!.textContent!; await waitFor(() => expect(text()).not.toMatch(/half a minute/), { timeout: 20_000 }); return text(); };
const list = () => screen.getByRole("list", { name: "Waiting for a second organiser" });
it("a record that changes after people compared gets no part", async () => {
  const w = await world([true, false, true]); vi.setSystemTime((NOW + 700) * 1000);
  const fresh = (): Entry => { const m = [own(), own(), own()], mark = w.home.map((_, i) => (i === 31 ? 0 : Math.floor(Math.random() * 256))), locks = m.map((x) => x.lock); return { mark, locks, proof: proveLocks(pureCircuits.voteMark(w.home, PIZZA, mark, locks), m.map((x) => x.r)) }; };
  const lie = await forge(w, [w.seen[0]!, fresh(), fresh()]); expect(votesReal(read(lie), w.home, PIZZA)).toBe(true); // one real vote and two of the server's own
  const good = toCompare(PIZZA, w.address, read(w.real))!, b = browser(w, { ...w.g.bosses[0] }), pass = await b.open(w.link), page = render(show(pass, w, w.real)), button = () => screen.getByRole("button", { name: /Help count/ }) as HTMLButtonElement;
  expect(button().disabled).toBe(true); fireEvent.change(screen.getByLabelText(/Number another organiser sent you/), { target: { value: good } }); expect(button().disabled).toBe(false);
  b.serve = () => lie; page.rerender(show(pass, w, lie)); fireEvent.click(button()); expect(await said(page)).toContain("That's not the number of the votes on your page"); expect(calls()).toEqual([]);
  b.serve = () => w.real; page.rerender(show(pass, w, w.real)); fireEvent.click(button()); expect(await said(page)).toContain("Your part is in"); expect(calls()).toEqual(["helpCount"]);
}, 60_000);
it("agreeing to a request nobody made is not a request of my own", async () => {
  const w = await world([]), g = w.g, [, B, C] = g.bosses, hash = pureCircuits.inviteHash(new Uint8Array(32).fill(5)), sim = g.sim as any, clean = sim.state, until = BigInt(NOW + 500_000);
  await g.by(C, "invite", hash, until); const lie = sim.state; sim.state = clean;
  for (const [atPress, words, sent] of [[clean, "There is no such request any more, or there never was one", []], [lie, "The invite works now", ["invite"]]] as const) {
    net.sent = []; cleanup(); const b = browser(w, { ...B }); b.serve = () => atPress; const pass = await b.open(""), page = render(show(pass, w, lie)); fireEvent.click(within(list()).getByRole("button", { name: /Agree/ }));
    const text = await said(page); if (atPress === clean) expect(text).toContain(words); expect(calls()).toEqual(sent);
  }
  // And the chain itself says no to that second one: nothing waits there.
  await expect(g.by(B, "invite", hash, 0n)).rejects.toThrow("That request is already over"); expect(g.read().removals.member(hash)).toBe(false);
}, 60_000);
it("one pasted code is for one request, and mine to lose is written in capitals", async () => {
  const w = await world([]), g = w.g, [A, B] = g.bosses, [, kb, kc] = g.KEYS as any, coming = pureCircuits.organiserKey(new Uint8Array(32).fill(7)), until = BigInt(NOW + 500_000);
  await g.by(A, "swapOrganiser", kc, coming, until); await g.by(A, "swapOrganiser", kb, coming, until); const st = (g.sim as any).state, b = browser(w, { ...B }); b.serve = () => st;
  render(show(await b.open(""), w, st)); const items = within(list()).getAllByRole("listitem"), mine = items.find((i) => i.textContent!.includes("Replace YOU"))!, other = items.find((i) => i !== mine)!;
  expect(other.textContent).toContain(`Replace organiser ${shortKey(kc)}`); fireEvent.change(within(other).getByRole("textbox"), { target: { value: Buffer.from(coming).toString("hex") } });
  expect([other, mine].map((i) => (within(i).getByRole("button") as HTMLButtonElement).disabled)).toEqual([false, true]);
});
it("a new request goes to the end of the list", async () => {
  const w = await world([]), g = w.g, [A, B] = g.bosses, until = BigInt(NOW + 500_000), sim = g.sim as any, clean = sim.state; let jumped = false;
  for (let n = 1; n < 40 && !jumped; n += 2) {
    sim.state = clean; const [x, y] = [n, n + 1].map((i) => pureCircuits.inviteHash(new Uint8Array(32).fill(i))); await g.by(A, "invite", x, until); const one = sim.state; await g.by(A, "invite", y, until); const two = sim.state;
    if (Buffer.compare(Buffer.from((requests(read(two), NOW * 1000)[0] as any).invite), Buffer.from(y!)) !== 0) continue;
    jumped = true; const b = browser(w, { ...B }), page = render(show(await b.open(""), w, one)); page.rerender(show(await b.open(""), w, two)); expect(within(list()).getAllByRole("button").map((x) => x.textContent)).toEqual([x, y].map((h) => `Agree to: New invite ${shortKey(h!)}`));
  }
  expect(jumped).toBe(true);
});
it("a false record can't make the page throw an organiser secret away", async () => {
  const w = await world([]), g = w.g, b = browser(w, { ...g.bosses[1] }), sim = g.sim as any, pass = await b.open(""), next = await pass.organiserCode(read(w.real));
  sim.state = w.real; for (const who of [g.bosses[0], g.bosses[2]]) await g.by(who, "swapOrganiser", g.KEYS[1]!, next, BigInt(NOW + 500_000)); const lie = sim.state; // the server made that one up
  await pass.organiserCode(read(lie)); await pass.organiserCode(read(lie)); expect(activeOrganiserSecret(b.saved, read(w.real))).toEqual(g.bosses[1]!.organiserSecret); expect(activeOrganiserSecret(b.saved, read(lie))).toBeDefined();
});
it("a made up first part tells the server nothing about one person", async () => {
  // The server writes the part that waits. Whatever it puts there, the second organiser's page looks only for a total of the whole set it agreed to.
  const answers = [true, false, true, true, false], w = await world(answers), sim = w.g.sim as any; vi.setSystemTime((NOW + 700) * 1000); const good = toCompare(PIZZA, w.address, read(w.real))!;
  sim.state = w.real; await w.g.help(PIZZA, 0); const half = sim.state, part = read(half).parts.lookup(PIZZA), P = (Contract as any).prototype, old = P._partOf_0;
  const forged = async (shares: JubjubPoint[], seat = 0) => { sim.state = w.real; let n = 0; P._partOf_0 = () => shares[n++ % 2]; try { sim.privateState = w.g.agreed(w.g.bosses[seat]!, "helpCount", PIZZA); await sim.call("helpCount", PIZZA, BigInt(seat), 0n); return sim.state; } finally { P._partOf_0 = old; } };
  const same = await forged([...part.shares]); expect(read(same).parts.lookup(PIZZA).shares).toEqual(part.shares); // the tool works
  const minus = (p: JubjubPoint) => ecMul(p, CURVE_ORDER - 1n), said: string[] = [];
  const tries: [string, any][] = [["one person's locked answer added", await forged(part.shares.map((s) => ecAdd(s, w.seen[0]!.without[2]!)))], ["one person's lock taken off", await forged(part.shares.map((s) => ecAdd(s, minus(w.seen[0]!.locks[2]!))))], ["nothing", await forged([G(0n), G(0n)])], ["one more yes", await forged(part.shares.map((s) => ecAdd(s, G(1n))))]];
  for (const [what, state] of tries) { net.sent = []; const b = browser(w, { ...w.g.bosses[1] }), pass = await b.open(w.link); b.serve = () => state; said.push(`${what}: ${await why(pass.helpCount(PIZZA, 1, good))} | ${calls()}`); }
  expect(said.slice(0, 3)).toEqual(tries.slice(0, 3).map(([what]) => `${what}: ${NO_TOTAL} | `)); // nothing leaves
  expect(said[3]).toBe("one more yes: it went out | helpCount"); // a wrong total for the whole set, and the chain says no to it
}, 60_000);
it("counting without my own vote takes a clear yes, and never a second set", async () => {
  const w = await world([true, false, true, true]); vi.setSystemTime((NOW + 700) * 1000);
  const hexed = Buffer.from(PIZZA).toString("hex");
  const b = browser(w, { ...w.g.bosses[0], cast: { [hexed]: { locks: ["gone"] } } }), pass = await b.open(w.link), page = render(show(pass, w, w.real));
  expect(screen.queryByRole("button", { name: /Help count/ })).toBeNull(); const good = toCompare(PIZZA, w.address, read(w.real))!; expect(await why(pass.helpCount(PIZZA, 0, good))).toContain("Your own vote is not among the sealed ones"); expect(calls()).toEqual([]);
  fireEvent.change(screen.getByLabelText(/Number another organiser sent you/), { target: { value: good } }); fireEvent.click(screen.getByRole("button", { name: /Count without my vote/ })); expect(await said(page)).toContain("Your part is in"); expect(calls()).toEqual(["helpCount"]);
}, 60_000);
it("the name on a request is the one on the record the call is made from", async () => {
  // Somebody with A's stolen link asked. The server says it was C, so that B calls C about it.
  const w = await world([]), g = w.g, [A, B, C] = g.bosses, sim = g.sim as any, clean = sim.state, until = BigInt(NOW + 500_000), coming = pureCircuits.organiserKey(new Uint8Array(32).fill(7)), hash = pureCircuits.inviteHash(new Uint8Array(32).fill(5));
  for (const [circuit, args] of [["invite", [hash]], ["swapOrganiser", [g.KEYS[0]!, coming]]] as const) {
    sim.state = clean; await g.by(C, circuit, ...args, until); const lie = sim.state; sim.state = clean; await g.by(A, circuit, ...args, until); const truth = sim.state; net.sent = []; cleanup();
    const b = browser(w, { ...B }); b.serve = () => truth; const pass = await b.open(""), page = render(show(pass, w, lie)); expect(list().textContent).toContain(`Asked by ${shortKey(g.KEYS[2]!)}`);
    if (circuit === "swapOrganiser") fireEvent.change(within(list()).getByRole("textbox"), { target: { value: Buffer.from(coming).toString("hex") } });
    fireEvent.click(within(list()).getByRole("button", { name: /Agree/ })); expect(await said(page)).toContain("There is no such request any more"); expect(calls()).toEqual([]);
    page.rerender(show(pass, w, truth)); fireEvent.click(within(list()).getByRole("button", { name: /Agree/ })); await said(page); expect(calls()).toEqual([circuit]); // with the true name it goes out
  }
}, 60_000);
it("whatever the server says about a failed vote, its organiser gives out no link with another end", async () => {
  const w = await world([]), sim = w.g.sim as any; sim.state = w.before; await w.g.openVote(PIZZA, ENDS + 86_400n); const other = sim.state, b = browser(w, { ...w.g.bosses[0] }); b.serve = () => w.before; let pass = await b.open("");
  net.fail = () => { throw new Error("Too many tries, please wait an hour"); }; await why(pass.openVote(PIZZA, ENDS, read(w.before))); net.fail = undefined;
  b.serve = () => other; expect(await why(pass.standBehind(PIZZA, read(other)))).toContain("The counting keys or the end of this vote changed");
  // A second try with another end: nobody knows which one lands, so both are mine.
  b.serve = () => w.before; await pass.openVote(PIZZA, ENDS + 86_400n, read(w.before)); pass = await b.open("");
  const kept = b.saved; for (const mine of [w.empty, other]) { b.saved = kept; pass = await b.open(""); expect(await why(pass.standBehind(PIZZA, read(mine)))).toBe("it went out"); }
}, 60_000);
it("a replaced secret is no counting key of mine, only in the votes from back then", async () => {
  // Whoever set the group up knows the first three secrets. Together with the server they showed a vote on those, after everybody had moved to new ones.
  const w = await world([true, false, true]), g = w.g, sim = g.sim as any, until = BigInt(NOW + 500_000), pages = g.bosses.slice(0, 3).map((boss) => browser(w, { ...boss })), codes: Uint8Array[] = [];
  pages[0]!.serve = () => w.real; expect((await pages[0]!.open(w.link)).voteNews).toBe("fits"); // the first one has the link of a true vote from before
  for (const b of pages) { b.serve = () => w.before; codes.push(await (await b.open("")).organiserCode(read(w.before))); }
  sim.state = w.real; const now: any[] = []; for (const [i, code] of codes.entries()) { const [x, y] = i === 0 ? [1, 2] : [0, i === 1 ? 2 : 1]; const by = (n: number) => (n < i ? { ...g.bosses[n]!, organiserSecret: pages[n]!.saved.nextOrganiserSecret } : g.bosses[n]!); for (const n of [x!, y!]) await g.by(by(n), "swapOrganiser", g.KEYS[i]!, code, until); now.push(sim.state); }
  for (const b of pages) { b.serve = () => sim.state; const pass = await b.open(""); 
    const LIE = name("Lie?"), moved = sim.state; sim.state = w.real; await g.openVote(LIE, ENDS); const lie = sim.state; sim.state = moved; b.serve = () => lie; const link = voteLink("https://x.test", LIE, read(lie));
    expect(await why(pass.standBehind(LIE, read(lie)))).toContain("Your counting key is not in this vote"); expect((await b.open(link)).state.voteSecrets?.[Buffer.from(LIE).toString("hex")]).toBeUndefined();
    render(show(pass, w, lie)); const lied = document.body.textContent!.split("Lie?")[1]!.split("Pizza?")[0]; expect(lied).toContain("Your counting key is not in this vote"); expect(lied).not.toContain("Your counting key is in this vote"); cleanup(); }
  vi.setSystemTime((NOW + 700) * 1000); pages[0]!.serve = () => w.real; expect(await (await pages[0]!.open("")).helpCount(PIZZA, 0, toCompare(PIZZA, w.address, read(w.real))!)).toBe(false); // the true one still counts
  expect(await why((await pages[1]!.open(w.link)).helpCount(PIZZA, 1, toCompare(PIZZA, w.address, read(w.real))!))).toContain("Only an organiser from when this vote was opened"); // never had the link before moving
}, 100_000);
it("a server that never shows the move gets no old key past anybody", async () => {
  const w = await world([true]), b = browser(w, { ...w.g.bosses[0] }); b.serve = () => w.before; await (await b.open("")).organiserCode(read(w.before)); // whether the others put it in, only the server says
  b.serve = () => w.empty; const pass = await b.open(w.link); expect(await why(pass.standBehind(PIZZA, read(w.empty)))).toContain("Your counting key is not in this vote"); render(show(pass, w, w.empty));
  expect(document.body.textContent).toContain("If you made a new organiser code"); expect(document.body.textContent).not.toContain("Your counting key is in this vote");
}, 60_000);
it("paid and then no answer means nobody knows, not that it failed", async () => {
  const w = await world([]), b = browser(w, { ...w.g.bosses[0] }), pass = await b.open(""), page = render(show(pass, w, w.real)); net.lost = true;
  fireEvent.click(screen.getByRole("button", { name: "Make an invite" })); expect(await said(page)).toContain("It may still have worked"); expect(calls()).toEqual(["paid"]); // and never a second time by itself
  expect((page.container.querySelector("input[readonly]") as HTMLInputElement | null)?.value).toContain("#invite="); // it may be live, so the link has to be there
}, 60_000);
it("an invite the server says no to still shows its link", async () => {
  const w = await world([]), b = browser(w, { ...w.g.bosses[0] }), pass = await b.open(""), page = render(show(pass, w, w.real)); net.fail = () => { throw new Error("Too many tries, please wait an hour"); };
  fireEvent.click(screen.getByRole("button", { name: "Make an invite" })); expect(await said(page)).toContain("Too many tries"); expect((page.container.querySelector("input[readonly]") as HTMLInputElement | null)?.value).toContain("#invite=");
}, 60_000);
it("an earlier try that lands late is told apart, never lost and never a false alarm", async () => {
  const w = await world([]), sim = w.g.sim as any, h = Buffer.from(PIZZA).toString("hex"); sim.state = w.empty; const person = await w.g.newMember(), st = sim.state, b = browser(w, { ...person }); b.serve = () => st;
  const cast = () => b.saved.cast[h], no = () => { throw new Error("Too many tries, please wait an hour"); }; let pass = await b.open(w.link);
  net.fail = no; await why(pass.cast(PIZZA, true)); const [yes] = cast().locks; await why(pass.cast(PIZZA, false)); const [nope] = cast().locks; expect(nope).not.toBe(yes); expect(cast().older).toEqual([yes]);
  await why(pass.cast(PIZZA, true)); expect(cast().locks).toHaveLength(2); expect(cast().locks[0]).toBe(yes); expect(cast().older).toEqual([nope]); // back to yes, so the first yes is mine again
  net.fail = undefined; pass = await b.open(""); const before = JSON.stringify(cast()); b.serve = () => { throw new Error("no connection"); }; await why(pass.cast(PIZZA, true)); expect(JSON.stringify(cast())).toBe(before); // nothing left, nothing forgotten
  b.serve = () => st; await pass.cast(PIZZA, false); expect(cast().locks).toHaveLength(1); expect(cast().older).toHaveLength(3); expect(cast().landed).toBe(cast().locks[0]);
}, 60_000);
it("the page says which of my votes is in there", async () => {
  const w = await world([true, false, true]), [me] = w.g.people, h = Buffer.from(PIZZA).toString("hex"), l = read(w.real), mark = pureCircuits.ballotFor(me!.secret, PIZZA, Uint8Array.from(Buffer.from(w.address, "hex"))), lock = locksMark(PIZZA, l.voted.lookup(PIZZA).lookup(mark).locks); vi.setSystemTime((NOW + 700) * 1000);
  const text = async (cast: object) => { const b = browser(w, { ...me!, voteKeys: { [h]: w.link.split(".").at(-1) }, cast: { [h]: cast } } as never), page = render(show(await b.open(""), w, w.real)), said = page.container.textContent!; cleanup(); return said; };
  expect(await text({ locks: [lock] })).toContain("Your vote is in there"); expect(await text({ locks: ["x"], older: [lock] })).toContain("from an earlier try"); expect(await text({ locks: ["x"], older: ["y"] })).toContain("Your own vote is not among");
}, 60_000);
it("counting without my own vote is only there when nobody told me that it landed", async () => {
  const w = await world([true, false, true]), h = Buffer.from(PIZZA).toString("hex"); vi.setSystemTime((NOW + 700) * 1000);
  for (const landed of [undefined, true]) { const b = browser(w, { ...w.g.bosses[0], cast: { [h]: { locks: ["x"], landed } } }); render(show(await b.open(w.link), w, w.real)); expect(document.body.textContent).toContain("Your own vote is not among"); expect(screen.queryAllByRole("button", { name: /Count without my vote/ })).toHaveLength(landed ? 0 : 1); cleanup(); }
}, 60_000);
it("an old tab knows what the new one did", async () => {
  const w = await world([true, false, true]), b = browser(w, { ...w.g.bosses[0] }), old = await b.open(""), tab = await b.open(w.link), good = toCompare(PIZZA, w.address, read(w.real))!; vi.setSystemTime((NOW + 700) * 1000);
  await old.helpCount(PIZZA, 0, good); expect(calls()).toEqual(["helpCount"]); void tab; // the link was opened in the other one
  const c = browser(w, { ...w.g.bosses[1] }), before = await c.open(""); await (await c.open("")).organiserCode(read(w.real)); expect(await why(before.standBehind(PIZZA, read(w.real)))).toContain("Your counting key is not in this vote");
}, 60_000);
it("two tabs give an organiser's part for one set of votes only", async () => {
  const w = await world([true, false, true]), b = browser(w, { ...w.g.bosses[0] }); vi.setSystemTime((NOW + 700) * 1000); const h = Buffer.from(PIZZA).toString("hex"), good = toCompare(PIZZA, w.address, read(w.real))!, one = await b.open(w.link), two = await b.open("");
  await one.helpCount(PIZZA, 0, good); const gave = b.saved.sealed[h]; expect(typeof gave).toBe("string");
  const P = (Contract as any).prototype, old = P._partOf_0; P._partOf_0 = () => { throw new Error("broke before it left"); }; try { await why(two.helpCount(PIZZA, 0, good)); } finally { P._partOf_0 = old; } expect(b.saved.sealed[h]).toBe(gave);
  b.saved = { ...b.saved, sealed: { [h]: "another set" } }; expect(await why(two.helpCount(PIZZA, 0, good))).toContain("The sealed votes are not the ones you"); expect(calls()).toEqual(["helpCount"]);
}, 60_000);
it("a look that fails after the call landed never says that it didn't", async () => {
  const w = await world([]), b = browser(w, { ...w.g.bosses[0] }), pass = await b.open(""), hash = pureCircuits.inviteHash(new Uint8Array(32).fill(6)); let after = false;
  b.serve = () => { if (after) throw new Error("user denied"); return w.real; }; net.fail = () => { after = true; }; const e = await pass.invite(hash).catch((x: unknown) => x); expect(calls()).toEqual(["invite"]); expect(plainReason(e)).toContain("It may still have worked");
}, 60_000);
it("a paid call that never shows up stops waiting", async () => {
  const { roomyCall, LONGEST_WAIT_MS } = await import("../../../contract/roomy.js"), w = await world([]), asked: unknown[] = [], b = browser(w, { ...w.g.bosses[0] }); void b; net.watch = (p: any) => p.publicDataProvider.watchForTxData("id");
  const pass = await b.open(""); b.providers.publicDataProvider.watchForTxData = async (_: unknown, o: unknown) => { asked.push(o); throw new Error("timed out"); }; const e = await pass.closeEvent(name("x")).catch((x: unknown) => x); void e; await pass.getReady().catch(() => 0);
  net.watch = undefined; expect(asked.at(-1)).toEqual({ maxWaitMs: LONGEST_WAIT_MS }); void roomyCall;
}, 60_000);
it("pressing open event twice makes one event, unless the first can't turn up any more", async () => {
  const w = await world([]), b = browser(w, { ...w.g.bosses[0] }); let pass = await b.open(""); const ids = () => Object.values(b.saved.events as Record<string, { id: string }>).map((e) => e.id); net.fail = () => { throw new Error("Too many tries, please wait an hour"); };
  await why(pass.openEvent("March meetup", read(w.real))); const [first] = ids(); pass = await b.open(""); await why(pass.openEvent(" March  meetup", read(w.real))); expect(ids()).toEqual([first]);
  vi.setSystemTime((NOW + 2_500) * 1000); await why(pass.openEvent("March meetup", read(w.real))); expect(ids()).toHaveLength(1); expect(ids()[0]).not.toBe(first); expect(calls()).toEqual(["setEvent", "setEvent", "setEvent"]);
}, 60_000);
it("a landed vote that the record hides is an alarm at every stage", async () => {
  const w = await world([true, false, true]), h = Buffer.from(PIZZA).toString("hex"), sim = w.g.sim as any; sim.state = w.empty; const me = await w.g.newMember(), none = sim.state, b = browser(w, { ...me }); b.serve = () => none; const pass = await b.open(w.link); await pass.cast(PIZZA, true); expect(b.saved.cast[h].landed).toBe(b.saved.cast[h].locks.at(-1));
  render(show(pass, w, none)); expect(document.body.textContent).toContain("Your vote went out. It can take a minute"); expect(document.body.textContent).not.toContain("told that your vote landed"); expect(screen.queryByRole("button", { name: /^Yes/ })).toBeNull(); cleanup();
  // Hiding more than the vote doesn't help: not the member with it, and not the whole question.
  for (const at of [NOW + 100, NOW + 610, NOW + 700]) for (const l of [w.empty, w.before]) { vi.setSystemTime(at * 1000); render(show(pass, w, l)); expect(document.body.textContent).toMatch(/told that your vote landed|told you it went out/); expect(document.querySelector('[role="alert"]')).not.toBeNull(); cleanup(); }
  for (const at of [NOW + 100, NOW + 610, NOW + 700]) { vi.setSystemTime(at * 1000); render(show(pass, w, none)); expect(document.body.textContent).toContain("told that your vote landed, but this record doesn't have it"); cleanup(); }
}, 60_000);
it("another vote of mine than the one that landed is no earlier try, it's a lie", async () => {
  const w = await world([true, false, true]), [me] = w.g.people, h = Buffer.from(PIZZA).toString("hex"), l = read(w.real), home = Uint8Array.from(Buffer.from(w.address, "hex")), lock = locksMark(PIZZA, l.voted.lookup(PIZZA).lookup(pureCircuits.ballotFor(me!.secret, PIZZA, home)).locks);
  const say = (cast: object) => myVote({ ...me!, cast: { [h]: cast } } as never, PIZZA, w.address, l); expect([say({ locks: ["x"], older: [lock] }), say({ locks: ["x"], older: [lock], landed: "x" }), say({ locks: [lock], landed: lock })]).toEqual(["earlier", "missing", "in"]);
}, 60_000);
it("an organiser who worked out the total notices another one on the record", async () => {
  const w = await world([true, true, true]), g = w.g, sim = g.sim as any, h = Buffer.from(PIZZA).toString("hex"), good = toCompare(PIZZA, w.address, read(w.real))!; vi.setSystemTime((NOW + 700) * 1000); sim.state = w.real;
  const b = browser(w, { ...g.bosses[1] }); await g.help(PIZZA, 0); const half = sim.state;
  b.serve = () => half; const pass = await b.open(w.link); await pass.helpCount(PIZZA, 1, good); expect(b.saved.totals[h]).toBe("3"); await g.help(PIZZA, 1); const done = sim.state; expect(read(done).results.lookup(PIZZA)).toBe(3n);
  render(show(pass, w, done)); expect(document.body.textContent).toContain("Yes 3, no 0"); expect(document.body.textContent).not.toContain("false record"); cleanup();
  b.saved = { ...b.saved, totals: { [h]: "2" } }; render(show(await b.open(""), w, done)); expect(document.body.textContent).toContain("This isn't the total that came out when you counted");
}, 60_000);
it("a bent part between two tries stops the count once, and a lie at the start doesn't block it for good", async () => {
  const w = await world([true, true, false, false, false]), sim = w.g.sim as any, good = toCompare(PIZZA, w.address, read(w.real))!; vi.setSystemTime((NOW + 700) * 1000); sim.state = w.real; await w.g.help(PIZZA, 0); const half = sim.state;
  const h = Buffer.from(PIZZA).toString("hex"), b = browser(w, { ...w.g.bosses[1], totals: { [h]: "1" } }); b.serve = () => half; const pass = await b.open(w.link);
  expect(plainReason(await pass.helpCount(PIZZA, 1, good).catch((e: unknown) => e))).toContain("another total than before"); expect(net.sent).toHaveLength(0);
  expect(await pass.helpCount(PIZZA, 1, good)).toBe(true); expect([net.sent.length, b.saved.totals[h]]).toEqual([1, "2"]);
}, 60_000);
it("a member who was removed after voting can still compare the number", async () => {
  const w = await world([true, true, false]), sim = w.g.sim as any, me = w.g.people[0]!; sim.state = w.real; for (const x of [w.g.bosses[0], w.g.bosses[1]]) await w.g.ask(x, "remove", pureCircuits.inviteHash(me.inviteCode!)); const st = sim.state;
  const lock = locksMark(PIZZA, read(st).voted.lookup(PIZZA).lookup(pureCircuits.ballotFor(me.secret, PIZZA, w.home)).locks), b = browser(w, { ...me, cast: { [Buffer.from(PIZZA).toString("hex")]: { locks: [lock], landed: lock } } }); vi.setSystemTime((NOW + 700) * 1000); b.serve = () => st;
  render(show(await b.open(""), w, st)); expect(document.body.textContent).toContain("Your vote is in there. 3 sealed votes, and this is their number"); 
}, 60_000);
it("an event can have any name", async () => {
  const w = await world([]), b = browser(w, { ...w.g.bosses[0] }), pass = await b.open(""); for (const n of ["constructor", "__proto__", "toString"]) await pass.openEvent(n, read(w.real)); expect(net.sent).toHaveLength(3); expect(Object.keys(b.saved.events).every((k) => k.startsWith("name "))).toBe(true);
}, 60_000);
it("an invite link survives a reload while its call is on the way", async () => {
  const w = await world([]), b = browser(w, { ...w.g.bosses[0] }), page = render(show(await b.open(""), w, w.real)); let there = false; net.fail = () => { there = b.saved.madeInvites?.length === 1; }; fireEvent.click(screen.getByRole("button", { name: "Make an invite" })); await said(page); expect(there).toBe(true); cleanup();
  const code = b.saved.madeInvites[0] as Uint8Array, sim = w.g.sim as any, field = () => (document.querySelector('input[value*="#invite="]') as HTMLInputElement | null)?.value; render(show(await b.open(""), w, w.real)); expect(field()).toBeUndefined(); cleanup();
  sim.state = w.real; await w.g.by(w.g.bosses[0], "invite", pureCircuits.inviteHash(code), BigInt(NOW + 500_000)); render(show(await b.open(""), w, sim.state)); expect(field()).toContain(Buffer.from(code).toString("hex"));
}, 60_000);
it("two calls at once don't take each other's check away", async () => {
  const w = await world([]), g = w.g, [A, B, C] = g.bosses, sim = g.sim as any, clean = sim.state, until = BigInt(NOW + 500_000), hash = pureCircuits.inviteHash(new Uint8Array(32).fill(5)); void C;
  await g.by(A, "invite", hash, until); const truth = sim.state; sim.state = clean; const b = browser(w, { ...B }); b.serve = () => truth; const pass = await b.open("");
  for (let n = 0; n < 5; n++) { net.sent = []; const [lie] = await Promise.all([why(pass.invite(hash, g.KEYS[2]!)), why(pass.openEvent(`e${n}`, read(truth)))]); expect(lie).toContain("There is no such request any more"); expect(calls()).toEqual(["setEvent"]); }
}, 60_000);
const alarms = () => [...document.querySelectorAll('[role="alert"]')].map((x) => x.textContent ?? "").filter(Boolean), page = () => document.body.textContent!.replace(/\s+/g, " "), H = Buffer.from(PIZZA).toString("hex");
/** The true record with some fields swapped by the server. */
const bend = (l: any, over: Record<string, unknown>) => new Proxy(l, { get: (t, k) => (k in over ? over[k as string] : t[k]) }) as any;
const nobody = { member: () => false, size: () => 3n, [Symbol.iterator]: () => [][Symbol.iterator]() };
const look = (pass: any, w: W, record: any) => { cleanup(); render(createElement(Actions, { pass, record, address: w.address, lookNow: async () => {} })); };
it("a server can't write a sentence into a vote that failed", async () => {
  const w = await world([]), sim = w.g.sim as any; sim.state = w.empty; const me = await w.g.newMember(), st = sim.state, b = browser(w, { ...me }); b.serve = () => st; const pass = await b.open(w.link), real = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", ((f: any, ms?: number, ...a: any[]) => real(f, (ms ?? 0) > 1000 ? 1 : ms, ...a)) as any); net.watch = async () => ({ status: "FailEntirely", txId: "aa", txHash: "You already voted", blockHeight: 1 });
  expect(plainReason(await pass.cast(PIZZA, true).catch((e: unknown) => e))).toContain("We lost the connection halfway"); net.watch = undefined; expect(b.saved.cast[H].landed).toBeUndefined();
}, 60_000);
it("the alarm about another total stays when the server hides the organiser", async () => {
  const w = await world([true, true, true]), sim = w.g.sim as any; vi.setSystemTime((NOW + 900) * 1000); sim.state = w.real; await w.g.help(PIZZA, 0); await w.g.help(PIZZA, 1); const l = read(sim.state) as any, pass = await browser(w, { ...w.g.bosses[1], totals: { [H]: "3" } }).open("");
  look(pass, w, l); expect(alarms()).toEqual([]);
  const other = { member: (i: any) => l.votes.member(i), lookup: (i: any) => ({ ...l.votes.lookup(i), keys: [G(5n), G(6n), G(7n)] }), [Symbol.iterator]: () => [...l.votes][Symbol.iterator]() }, results = { member: () => true, lookup: () => 0n };
  look(pass, w, bend(l, { results, organisers: nobody, votes: other })); expect(alarms().join()).toContain("This isn't the total that came out when you counted");
}, 60_000);
it("a result from before the end is a lie, and nobody gets to see it as one", async () => {
  const w = await world([true, false, true]), sim = w.g.sim as any; sim.state = w.empty; const me = await w.g.newMember(), st = sim.state, b = browser(w, { ...me }); b.serve = () => st; const pass = await b.open(w.link), lie = bend(read(st), { results: { member: () => true, lookup: () => 2n } });
  look(pass, w, read(st)); expect(screen.queryAllByRole("button", { name: /to Pizza/ })).toHaveLength(2); look(pass, w, lie); expect(alarms().join()).toContain("before the vote is over"); expect(page()).not.toContain("Yes 2"); expect(screen.queryAllByRole("button", { name: /to Pizza/ })).toHaveLength(0);
  cleanup(); render(createElement(PublicSide, { record: lie, lost: false })); expect(page()).toContain("before the vote is over"); expect(page()).not.toContain("Yes 2"); cleanup();
  await pass.cast(PIZZA, true); vi.setSystemTime((NOW + 200) * 1000); look(pass, w, lie); expect(alarms().join()).toContain("this record doesn't have it");
  vi.setSystemTime(Number(ENDS) * 1000 - 200_000); look(pass, w, lie); expect(page()).toContain("Yes 2"); // a clock that runs three minutes slow is no lie
}, 60_000);
it("other counting keys are an alarm at every stage", async () => {
  const w = await world([true, false, true]), l = read(w.real), pass = await browser(w, { ...w.g.people[0], voteKeys: { [H]: "00".repeat(32) } }).open("");
  for (const [at, over] of [[NOW, {}], [Number(ENDS) + 10, {}], [Number(ENDS) + 100, {}], [Number(ENDS) + 100, { results: { member: () => true, lookup: () => 2n } }]] as const) { vi.setSystemTime(at * 1000); look(pass, w, bend(l, over)); expect(alarms().join()).toContain("The counting keys or the end of this vote changed"); }
}, 60_000);
it("an organiser the record suddenly doesn't know gets told", async () => {
  const w = await world([]), l = read(w.empty), pass = await browser(w, { ...w.g.bosses[2] }).open(""), says = () => alarms().join().includes("doesn't know it any more");
  look(pass, w, l); expect(says()).toBe(false); await waitFor(() => expect(pass.state.wasOrganiser).toBe(true)); look(pass, w, bend(l, { organisers: nobody })); expect(says()).toBe(true);
  // The same for one who made the secret here. And a junk link from a stranger is no alarm, or anybody could make people tell their group to stop.
  const made = await browser(w, { ...w.g.people[0], secret: new Uint8Array(32).fill(4), randomness: new Uint8Array(32).fill(5), nextOrganiserSecret: w.g.bosses[2]!.organiserSecret }).open(""); look(made, w, l); await waitFor(() => expect(made.state.wasOrganiser).toBe(true)); look(made, w, bend(l, { organisers: nobody })); expect(says()).toBe(true);
  const junk = await browser(w, null).open(`#organiser=${"ab".repeat(32)}`); look(junk, w, l); expect(alarms()).toEqual([]); expect(page()).toContain("an organiser secret that this group doesn't know");
  look(await browser(w, { ...w.g.people[0], secret: new Uint8Array(32).fill(4), randomness: new Uint8Array(32).fill(5) }).open(""), w, l); expect(says()).toBe(false);
}, 60_000);
it("a first part that fits nothing isn't called a bad connection", async () => {
  const w = await world([true, false, true]), sim = w.g.sim as any, P = (Contract as any).prototype, old = P._partOf_0; vi.setSystemTime((NOW + 700) * 1000); sim.state = w.real; P._partOf_0 = () => G(0n); let lie: any;
  try { sim.privateState = w.g.agreed(w.g.bosses[0]!, "helpCount", PIZZA); await sim.call("helpCount", PIZZA, 0n, 0n); lie = sim.state; } finally { P._partOf_0 = old; }
  const b = browser(w, { ...w.g.bosses[1] }), pass = await b.open(w.link); b.serve = () => lie; expect(plainReason(await pass.helpCount(PIZZA, 1, toCompare(PIZZA, w.address, read(w.real))!).catch((e: unknown) => e))).toContain("No total fits these votes. Don't count");
}, 60_000);
it("a slow record right after a vote is no alarm, also after a reload and at the end", async () => {
  const w = await world([true, false, true]), sim = w.g.sim as any; sim.state = w.real; const me = await w.g.newMember(), st = sim.state, b = browser(w, { ...me }); b.serve = () => st; vi.setSystemTime((NOW + 590) * 1000); const pass = await b.open(w.link); await pass.cast(PIZZA, true);
  for (const [after, p] of [[3, await b.open("")], [56, pass], [56, await b.open("")]] as const) { vi.setSystemTime((NOW + 590 + after) * 1000); look(p, w, read(st)); expect(alarms()).toEqual([]); expect(page()).toContain("It can take a minute to show up here"); }
  vi.setSystemTime((NOW + 590 + 95) * 1000); look(await b.open(""), w, read(st)); expect(alarms().join()).toContain("Your own vote is not among the sealed ones");
}, 60_000);
it("every invite made here survives a reload, not only the last one", async () => {
  const w = await world([]), sim = w.g.sim as any, b = browser(w, { ...w.g.bosses[0] }), pass = await b.open(""), codes = [21, 22].map((n) => new Uint8Array(32).fill(n)); sim.state = w.real;
  for (const c of codes) { await pass.keepInvite(c); await w.g.by(w.g.bosses[0]!, "invite", pureCircuits.inviteHash(c), BigInt(NOW + 500_000)); }
  look(await b.open(""), w, read(sim.state)); const links = [...document.querySelectorAll("input")].map((i) => i.value).join(" "); for (const c of codes) expect(links).toContain(Buffer.from(c).toString("hex")); expect(screen.queryAllByLabelText(/Send this to one person/)).toHaveLength(0); // that box is only for the one just made, or Bob gets the link of Ann
}, 60_000);
it("a junk invite link doesn't push a good one out", async () => {
  const w = await world([]), sim = w.g.sim as any, good = new Uint8Array(32).fill(31), hash = pureCircuits.inviteHash(good), until = BigInt(NOW + 500_000); sim.state = w.real; await w.g.by(w.g.bosses[0]!, "invite", hash, until); const half = sim.state; await w.g.by(w.g.bosses[1]!, "invite", hash, until); const st = sim.state;
  const b = browser(w, null); b.serve = () => st; await b.open(`#invite=${Buffer.from(good).toString("hex")}`); const pass = await b.open(`#invite=${"ab".repeat(32)}`); look(pass, w, read(half)); expect(page()).toContain("waiting for a second organiser"); look(pass, w, read(st)); expect(page()).toContain("You have been invited");
  await pass.join(); expect(calls()).toEqual(["join"]);
}, 60_000);
it("an earlier invite is only used when the newest one is worth nothing, and the page says so", async () => {
  const w = await world([]), sim = w.g.sim as any, [friend, mine] = [41, 42].map((n) => new Uint8Array(32).fill(n)) as [Uint8Array, Uint8Array], until = BigInt(NOW + 500_000), ask = (n: number, c: Uint8Array) => w.g.by(w.g.bosses[n]!, "invite", pureCircuits.inviteHash(c), until), to = (c: Uint8Array) => `#invite=${Buffer.from(c).toString("hex")}`;
  sim.state = w.real; await ask(0, friend); await ask(1, friend); await ask(0, mine); const waits = sim.state; await ask(1, mine); const both = sim.state;
  const b = browser(w, null); b.serve = () => waits; await b.open(to(friend)); const pass = await b.open(to(mine));
  look(pass, w, read(waits)); expect(page()).toContain("waiting for a second organiser"); expect(page()).not.toContain("You have been invited"); expect([await why(pass.join()), calls()]).toEqual([expect.stringContaining("This invite is not valid"), []]);
  look(pass, w, read(both)); expect(page()).toContain("You have been invited"); expect(page()).not.toContain("not from the last link");
  const c = browser(w, null); c.serve = () => both; await c.open(to(friend)); look(await c.open(to(new Uint8Array(32).fill(43))), w, read(both)); expect(page()).toContain("not from the last link");
}, 60_000);
it("while a new invite is made, nobody sees an old link in its place", async () => {
  const w = await world([]), sim = w.g.sim as any, b = browser(w, { ...w.g.bosses[0] }), pass = await b.open(""), ann = new Uint8Array(32).fill(51); sim.state = w.real; await pass.keepInvite(ann); await w.g.by(w.g.bosses[0]!, "invite", pureCircuits.inviteHash(ann), BigInt(NOW + 500_000)); const st = sim.state; b.serve = () => st;
  let during = -1; look(pass, w, read(st)); net.fail = () => { during = screen.queryAllByLabelText(/Send this to one person/).length; }; fireEvent.click(screen.getByRole("button", { name: "Make an invite" })); await waitFor(() => expect(screen.queryAllByLabelText(/Send this to one person/)).toHaveLength(1), { timeout: 20_000 });
  expect(during).toBe(0); expect((screen.getByLabelText(/Send this to one person/) as HTMLInputElement).value).not.toContain(Buffer.from(ann).toString("hex"));
}, 60_000);
