// Finds the total of a vote, from what is public and the second organiser's own secret.
// Nothing here is trusted: the contract refuses a number that doesn't fit.
import { ecAdd, ecMulGenerator } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { pureCircuits, type Ledger } from './managed/member-pass/contract/index.js';

/** The contract counts nothing below this. */
export const FEWEST = 3n;
export const BOXES = 16;
/** Any box will do. Two people in the same box at the same moment means one of them has to try again. */
export const anyBox = (): bigint => BigInt(crypto.getRandomValues(new Uint8Array(1))[0]! % BOXES);

/** Six days. The contract allows seven, and clocks differ. */
export const askUntil = (now = Date.now()): bigint => BigInt(Math.floor(now / 1000)) + 518_400n;

/** What the second organiser has to say: the number of yes votes. Undefined while nobody has gone first. */
export function findTotal(l: Ledger, id: Uint8Array, seat: number, secret: Uint8Array): bigint | undefined {
  if (!l.parts.member(id)) return undefined;
  const first = l.parts.lookup(id), boxes = [...l.boxes.lookup(id)].map(([, box]) => box);
  const absent = 3 - Number(first.seat) - seat;
  const mine = pureCircuits.partOf(secret, boxes.map((b) => b.locks[absent]!).reduce((a, b) => ecAdd(a, b)));
  const theirs = first.shares[(absent - Number(first.seat) + 3) % 3 - 1]!; // for the next seat after theirs, or the one after that
  const sealed = boxes.map((b) => b.without[absent]!).reduce((a, b) => ecAdd(a, b));
  const one = ecMulGenerator(1n);
  let guess = ecAdd(theirs, mine);
  for (let yes = 0n; yes <= l.sealedVotes.lookup(id).read(); yes++, guess = ecAdd(guess, one)) {
    if (guess.x === sealed.x && guess.y === sealed.y) return yes;
  }
  throw new Error('No total fits this vote');
}
