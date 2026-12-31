import { expect, it } from "vitest";
import { iVoted, mySeat, votes } from "./pass";
import { createInitialPrivateState, pureCircuits, type Ledger } from "../midnight/contract";

const b = (n: number) => new Uint8Array(32).fill(n), text = (x: Uint8Array) => x.join();
const me = createInitialPrivateState(), group = "ab".repeat(32), id = b(1);
const mark = pureCircuits.ballotFor(me.secret, id, Uint8Array.from({ length: 32 }, () => 0xab));
const map = <V,>(list: [Uint8Array | bigint, V][]) => {
  const at = (k: Uint8Array | bigint) => list.find(([x]) => String(x) === String(k))?.[1];
  return Object.assign([...list], { member: (k: Uint8Array | bigint) => at(k) !== undefined, lookup: (k: Uint8Array | bigint) => at(k)! });
};
const secrets = [b(5), b(6), b(7)];
const record = ({ helped = undefined as bigint | undefined, sealed = 3n, yes = undefined as bigint | undefined } = {}) => ({
  votes: map([[id, { ends: 1000n, keys: secrets.map((s) => pureCircuits.countingKey(s)) }]]),
  results: map(yes === undefined ? [] : [[id, yes]]),
  sealedVotes: map([[id, { read: () => sealed }]]),
  parts: map(helped === undefined ? [] : [[id, { seat: helped }]]),
  voted: map(yes === undefined ? [[id, { member: (m: Uint8Array) => text(m) === text(mark) }]] : []),
}) as unknown as Ledger;

it("knows that I voted, and nobody else's page does", () => {
  expect(iVoted(me, id, group, record())).toBe(true);
  expect(iVoted(createInitialPrivateState(), id, group, record())).toBe(false);
  expect(iVoted(me, id, group, record({ yes: 1n }))).toBe(false); // the marks are gone after counting
});
it("switches phase at the same second as the contract, and is done only when counted", () => {
  const phase = (ms: number, r = record()) => votes(r, ms)[0]!.phase;
  expect([phase(999_999), phase(1_000_000), phase(1_044_999), phase(1_045_000), phase(999_999_999), phase(1_000_000, record({ yes: 2n }))]).toEqual(["open", "settling", "settling", "counting", "counting", "done"]);
});
it("shows who helped, and no numbers before the total is there", () => {
  expect(votes(record({ helped: 0n }), 2_000_000)[0]).toMatchObject({ helped: 0, yes: undefined, sealed: 3n });
  expect(votes(record(), 2_000_000)[0]!.helped).toBeUndefined();
  expect(votes(record({ yes: 0n }), 2_000_000)[0]!.yes).toBe(0n);
});
it("finds my seat, also after I moved to a new organiser secret", () => {
  const seat = (state: object) => mySeat(createInitialPrivateState(state), id, record());
  expect([seat({ organiserSecret: secrets[2] }), seat({ organiserSecret: secrets[0], nextOrganiserSecret: b(9) }), seat({ organiserSecret: b(9) }), seat({})]).toEqual([2, undefined, undefined, undefined]);
  // One that kept this vote's link before moving can still count it, and no other vote.
  const h = Buffer.from(id).toString("hex"); expect([h, "00".repeat(32)].map((of) => seat({ organiserSecret: b(8), nextOrganiserSecret: b(9), voteSecrets: { [of]: secrets[0]! } }))).toEqual([0, undefined]);
});
it("says so when too few people voted, and offers no counting", () => {
  expect([2n, 3n].map((sealed) => votes(record({ sealed }), 2_000_000)[0]!.phase)).toEqual(["few", "counting"]);
  expect(votes(record({ sealed: 0n }), 999_999)[0]!.phase).toBe("open");
});
