import { expect, it } from "vitest";
import { inviteLink, inviteNews, keyFrom, requests, sameCode, shortKey, whoAmI } from "./pass";
import { createInitialPrivateState, pureCircuits, type Ledger } from "../midnight/contract";

const b = (n: number) => new Uint8Array(32).fill(n);
const secrets = [b(1), b(2), b(3)], keys = secrets.map((s) => pureCircuits.organiserKey(s));
const same = (x: Uint8Array) => (y: Uint8Array) => x.join() === y.join();
const LATER = 4_000_000_000n;
const waits = <T,>([what, by]: [T, Uint8Array], until = LATER) => [what, { by, until }] as const;
const record = (removals: [Uint8Array, Uint8Array][] = [], swaps: [{ leaving: Uint8Array; coming: Uint8Array }, Uint8Array][] = [], until = LATER) => ({
  organisers: Object.assign([...keys], { member: (k: Uint8Array) => keys.some(same(k)) }),
  removals: Object.assign(removals.map((r) => waits(r, until)), { member: (h: Uint8Array) => removals.some(([x]) => same(x)(h)), lookup: (h: Uint8Array) => waits(removals.find(([x]) => same(x)(h))!, until)[1] }), swaps: swaps.map((r) => waits(r, until)), seats: { member: (h: Uint8Array) => h[0] === 9 },
  members: { findPathForLeaf: () => undefined }, invites: { member: (h: Uint8Array) => h[0] === 5 },
}) as unknown as Ledger;

it("knows which organiser I am, also after moving to a new secret", () => {
  const me = (state: object) => whoAmI(createInitialPrivateState(state), record()).organiser;
  expect(me({ organiserSecret: secrets[1] })).toEqual(keys[1]);
  expect(me({ organiserSecret: b(8), nextOrganiserSecret: secrets[2] })).toEqual(keys[2]);
  expect(me({ organiserSecret: secrets[0], nextOrganiserSecret: b(8) })).toEqual(keys[0]);
  expect(me({ organiserSecret: b(8) })).toBeUndefined();
});
it("shows what waits for a second yes, and hides what can't happen any more", () => {
  const gone = pureCircuits.organiserKey(b(7)), coming = pureCircuits.organiserKey(b(6));
  const l = record([[b(9), keys[0]!], [b(9), gone], [b(4), keys[0]!], [b(4), gone], [b(5), keys[0]!]], [[{ leaving: keys[2]!, coming }, keys[1]!], [{ leaving: gone, coming }, keys[1]!], [{ leaving: keys[0]!, coming: keys[1]! }, keys[2]!]]);
  expect(requests(l)).toEqual([{ kind: "remove", invite: b(9), by: keys[0] }, { kind: "invite", invite: b(4), by: keys[0] }, { kind: "swap", leaving: keys[2], coming, by: keys[1] }]);
});
it("tells a guest that their invite still waits for a second organiser", () => {
  const code = b(3), hash = pureCircuits.inviteHash(code), me = (l: Ledger) => whoAmI(createInitialPrivateState({ inviteCode: code }), l).inviteWaits;
  expect([me(record([[hash, keys[0]!]])), me(record()), me(record([[hash, keys[0]!]], [], 1000n))]).toEqual([true, false, false]);
});
it("says if the new invite waits, works or was used", () => {
  const link = inviteLink("https://x.test", b(3)), hash = pureCircuits.inviteHash(b(3)), yes = { member: same(hash) }, no = { member: () => false };
  const news = (invites: object, seats: object) => inviteNews(link, { invites, seats } as unknown as Ledger);
  expect(news(no, no)).toContain(`agrees to invite ${shortKey(hash)}`);
  expect([news(yes, no), news(no, yes)]).toEqual(["This invite works now.", "Somebody joined with this invite."]);
});
it("hides a request that ran out", () => {
  const l = record([[b(9), keys[0]!]], [[{ leaving: keys[2]!, coming: pureCircuits.organiserKey(b(6)) }, keys[1]!]], 1000n);
  expect([requests(l, 999_999).length, requests(l, 1_000_000).length]).toEqual([2, 0]);
});
it("takes an organiser code and nothing else, above all not a secret link", () => {
  const code = Array.from(keys[0]!, (x) => x.toString(16).padStart(2, "0")).join("");
  expect(keyFrom(` ${code}\n`)).toEqual(keys[0]);
  for (const bad of ["", "Anna", code.slice(1), `https://x.test/#organiser=${code}`]) expect(() => keyFrom(bad)).toThrow("Paste the whole organiser code");
  expect(shortKey(keys[0]!)).toBe(code.slice(0, 24).match(/.{4}/g)!.join(" "));
});
it("a code that only starts like the right one is not the right one", () => {
  // Before 31 December 2026 the page showed 8 letters. A crooked organiser makes codes until one starts the same, and the second one agrees to it.
  const code = (from: Uint8Array) => Array.from(from, (x) => x.toString(16).padStart(2, "0")).join(""), right = keys[0]!, lookalike = right.map((x, i) => (i < 31 ? x : x ^ 1));
  expect(() => sameCode(code(right), right)).not.toThrow();
  expect(() => sameCode(code(right), lookalike)).toThrow("That's not the code in this request");
  expect(shortKey(right.map((x, i) => (i < 11 ? x : x ^ 1)))).not.toBe(shortKey(right));
});
