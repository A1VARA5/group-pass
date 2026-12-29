import { expect, it } from "vitest";
import { COUNTING_SECONDS, myVote, votes } from "./pass";
import { pureCircuits, type Ledger } from "../midnight/contract";

const id = new Uint8Array(32).fill(7), secret = new Uint8Array(32).fill(1), other = new Uint8Array(32).fill(2);
const address = "ab".repeat(32), group = new Uint8Array(32).fill(0xab);
const box = (n: bigint) => ({ lookup: () => ({ read: () => n }) });
const record = (answer?: boolean) => {
  const hex = (u: Uint8Array) => u.join();
  const all = new Map(answer === undefined ? [] : [[hex(pureCircuits.ballotFor(secret, id, group)), pureCircuits.sealFor(answer, pureCircuits.saltFor(secret, id, group))]]);
  return { votes: [[id, 1000n]], sealedVotes: box(3n), yes: box(1n), no: box(1n), ballots: { member: (k: Uint8Array) => all.has(hex(k)), lookup: (k: Uint8Array) => all.get(hex(k)) } } as unknown as Ledger;
};

it("finds my own answer with my secret alone, and nobody else's", () => {
  for (const answer of [true, false]) {
    expect(myVote({ secret, randomness: other }, id, address, record(answer))).toBe(answer);
    expect(myVote({ secret: other, randomness: other }, id, address, record(answer))).toBeUndefined();
  }
  expect(myVote({ secret, randomness: other }, id, address, record())).toBeUndefined();
});
it("switches phase at the same second as the contract", () => {
  const at = (s: bigint) => votes(record(), Number(s) * 1000)[0]!.phase;
  expect([at(999n), at(1000n), at(999n + COUNTING_SECONDS), at(1000n + COUNTING_SECONDS)]).toEqual(["open", "counting", "counting", "done"]);
});
