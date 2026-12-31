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

/** The very boxes the contract adds up, and a no when there are more. A server put a 17th next to them: the sum here looked right, and the contract opened something else. */
function boxesOf(l: Pick<Ledger, 'boxes'>, id: Uint8Array) {
  const all = l.boxes.lookup(id);
  if (all.size() !== BigInt(BOXES)) throw new Error('There are 16 boxes');
  return Array.from({ length: BOXES }, (_, i) => all.lookup(BigInt(i)));
}

/** The sealed votes were checked before this, so then it's the first organiser's part that's false, or the record of it. */
export const NO_TOTAL = "No total fits these votes. Don't count, and tell the other organisers";

/** What the second organiser has to say: the number of yes votes. Undefined while nobody has gone first. */
export function findTotal(l: Ledger, id: Uint8Array, seat: number, secret: Uint8Array): bigint | undefined {
  if (!l.parts.member(id)) return undefined;
  const first = l.parts.lookup(id), boxes = boxesOf(l, id);
  const absent = 3 - Number(first.seat) - seat;
  const mine = pureCircuits.partOf(secret, boxes.map((b) => b.locks[absent]!).reduce((a, b) => ecAdd(a, b)));
  const theirs = first.shares[(absent - Number(first.seat) + 3) % 3 - 1]!; // for the next seat after theirs, or the one after that
  const sealed = boxes.map((b) => b.without[absent]!).reduce((a, b) => ecAdd(a, b));
  const one = ecMulGenerator(1n);
  let guess = ecAdd(theirs, mine);
  for (let yes = 0n; yes <= l.sealedVotes.lookup(id).read(); yes++, guess = ecAdd(guess, one)) {
    if (guess.x === sealed.x && guess.y === sealed.y) return yes;
  }
  throw new Error(NO_TOTAL);
}

/**
 * A fingerprint of the three counting keys a vote is locked with, and of its end. It travels in the vote link, from an organiser to the group,
 * because the keys themselves reach the page through our server, and a crooked one could show keys of its own and read the vote.
 * With an earlier end it could have the votes so far counted while people still vote.
 */
export const keysMark = (id: Uint8Array, { keys, ends }: { readonly keys: readonly JubjubPoint[]; readonly ends: bigint }): string => hashOf('group-pass:vote-keys[v2]', id, [numberBytes(ends), ...bytesOf(keys)]);

const right = new Set<string>(); // a proof that was right stays right, and the page looks every few seconds
/**
 * Did somebody prove all three keys, and are they three different ones? The fingerprint only says that everybody got the same keys.
 * A server could still have put a made up one between two real ones, and with the right made up key it reads every vote alone.
 */
export function keysReal(l: Pick<Ledger, 'votes' | 'proofs'>, home: Uint8Array, id: Uint8Array): boolean {
  try { return allKeysReal(l, home, id); } catch { return false; } // a point that isn't on the curve throws
}
function allKeysReal(l: Pick<Ledger, 'votes' | 'proofs'>, home: Uint8Array, id: Uint8Array): boolean {
  if (!l.votes.member(id) || !l.proofs.member(id)) return false;
  const { keys } = l.votes.lookup(id), proofs = l.proofs.lookup(id);
  return new Set(keys.map((k) => `${k.x},${k.y}`)).size === 3 && keys.every((key, i) => {
    const proof = proofs[i]!, all = [home.join(), key.x, key.y, proof.announcement.x, proof.announcement.y, proof.response].join();
    return right.has(all) || (pureCircuits.provenKey(home, key, proof) && !!right.add(all));
  });
}

type Votes = Pick<Ledger, 'voted' | 'boxes' | 'sealedVotes'>;
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
/** The sealed votes one by one, always in the same order. */
const ballots = (l: Pick<Ledger, 'voted'>, id: Uint8Array) => [...l.voted.lookup(id)].map(([mark, vote]) => ({ mark, vote, name: toHex(mark) })).sort((a, b) => (a.name < b.name ? -1 : 1));

/** A fingerprint of all the sealed votes together. An organiser's part opens whatever is in there, so a browser gives it for one set only. */
export const votesMark = (l: Pick<Ledger, 'voted'>, id: Uint8Array): string => hashOf('group-pass:sealed-votes[v2]', id, ballots(l, id).flatMap(({ mark, vote }) => [mark, ...bytesOf(vote.locks)]));
/** The locks of one vote as text. They are public, so a voter's own page can keep them and look for them later. */
export const locksMark = (id: Uint8Array, locks: readonly JubjubPoint[]): string => markOf('group-pass:my-locks[v1]', id, locks);

/**
 * Is every sealed vote in there one that a voter made for this very question, once, and is there nothing else in the boxes?
 * A server that shows a false record can still leave votes out or put its own in, that's what the number below is for. It can't weigh them any more:
 * with 1, 2, 4 and 8 of them in the boxes, one total gave everybody's answer away.
 */
export function votesReal(l: Votes, home: Uint8Array, id: Uint8Array): boolean {
  try { return allReal(l, home, id); } catch { return false; } // a point that isn't on the curve throws. That's no vote either
}
function allReal(l: Votes, home: Uint8Array, id: Uint8Array): boolean {
  if (!l.voted.member(id) || !l.boxes.member(id)) return false;
  const all = ballots(l, id), boxes = boxesOf(l, id), sum = (points: JubjubPoint[]) => points.reduce((a, b) => ecAdd(a, b), ecMulGenerator(0n));
  if (BigInt(all.length) !== l.sealedVotes.lookup(id).read() || new Set(all.map((b) => b.name)).size !== all.length) return false;
  return [0, 1, 2].every((pair) => {
    const a = sum(boxes.map((b) => b.locks[pair]!)), b = sum(all.map(({ vote }) => vote.locks[pair]!));
    return a.x === b.x && a.y === b.y;
  }) && all.every(({ mark, name, vote }) => {
    const known = [home.join(), id.join(), name, ...[...vote.locks, vote.proof.announcement].flatMap((p) => [p.x, p.y]), vote.proof.response].join();
    return right.has(known) || (pureCircuits.provenVote(home, id, mark, vote.locks, vote.proof) && !!right.add(known));
  });
}

/**
 * How often the number is mixed again, and how long it is. A server that shows the organisers other votes than the voters needs two sets with the same number.
 * That takes about 10^16 tries of 100,000 hashes each. Special hardware does them faster than a phone, that's why it's this long.
 */
const STRETCH = 100_000, DIGITS = 32;
const numbers = new Map<string, string>();
/** What people read out to each other before anybody counts. The same for everybody who was shown the same sealed votes. */
export function countNumber(mark: string): string {
  let number = numbers.get(mark);
  if (number === undefined) {
    let h = hashOf('group-pass:count-number[v1]', fromHex(mark), [], (x) => x), type = new CompactTypeBytes(32);
    for (let i = 0; i < STRETCH; i++) h = persistentHash(type, h) as Uint8Array<ArrayBuffer>;
    const v = new DataView(h.buffer, h.byteOffset);
    number = (((v.getBigUint64(0) << 128n) | (v.getBigUint64(8) << 64n) | v.getBigUint64(16)) % 10n ** BigInt(DIGITS)).toString().padStart(DIGITS, '0').replace(/(....)(?=.)/g, '$1 ');
    numbers.set(mark, number);
  }
  return number;
}

const numberBytes = (n: bigint) => Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(8 * i)) & 255n));
const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
const bytesOf = (points: readonly JubjubPoint[]) => points.flatMap((k) => [k.x, k.y]).map(numberBytes);
const markOf = (what: string, id: Uint8Array, points: readonly JubjubPoint[]): string => hashOf(what, id, bytesOf(points));
function hashOf(what: string, id: Uint8Array, rest: readonly Uint8Array[]): string;
function hashOf<T>(what: string, id: Uint8Array, rest: readonly Uint8Array[], as: (h: Uint8Array) => T): T;
function hashOf(what: string, id: Uint8Array, rest: readonly Uint8Array[], as: (h: Uint8Array) => unknown = toHex): unknown {
  const label = new Uint8Array(32); label.set(new TextEncoder().encode(what));
  const all = [label, id, ...rest];
  return as(persistentHash(new CompactTypeVector(all.length, new CompactTypeBytes(32)), all));
}
