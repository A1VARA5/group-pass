// Finds the total of a vote, from what is public and the second organiser's own secret.
// Nothing here is trusted: the contract refuses a number that doesn't fit.
import { CompactTypeBytes, CompactTypeVector, ecAdd, ecMulGenerator, persistentHash, type JubjubPoint } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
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

/**
 * A fingerprint of the three counting keys a vote is locked with. It travels in the vote link, from an organiser to the group,
 * because the keys themselves reach the page through our server, and a crooked one could show keys of its own and read the vote.
 */
export const keysMark = (id: Uint8Array, keys: readonly JubjubPoint[]): string => markOf('group-pass:vote-keys[v1]', id, keys);

/** The same for all the sealed votes together. An organiser's part opens whatever is in there, so a browser gives it for one set only. */
export const boxesMark = (l: Pick<Ledger, 'boxes'>, id: Uint8Array): string => markOf('group-pass:sealed-votes[v1]', id, [...l.boxes.lookup(id)].flatMap(([, b]) => [...b.locks, ...b.without]));

function markOf(what: string, id: Uint8Array, points: readonly JubjubPoint[]): string {
  const bytes = (n: bigint) => Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(8 * i)) & 255n));
  const label = new Uint8Array(32); label.set(new TextEncoder().encode(what));
  const all = [label, id, ...points.flatMap((k) => [bytes(k.x), bytes(k.y)])];
  return Array.from(persistentHash(new CompactTypeVector(all.length, new CompactTypeBytes(32)), all), (b) => b.toString(16).padStart(2, '0')).join('');
}
