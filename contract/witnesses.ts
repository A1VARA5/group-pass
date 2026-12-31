// What each person keeps on their own computer, and how the contract asks for it.
// Nothing here is trusted: a cheater can replace this whole file.
import { boxesMark, keysMark } from './count.js';
import { pureCircuits, type Ledger, type Witnesses } from './managed/member-pass/contract/index.js';
import { type JubjubPoint, type WitnessContext } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';

export type MemberPassPrivateState = {
  /** Your membership. Lose it and the membership is gone. */
  readonly secret: Uint8Array;
  readonly randomness: Uint8Array;
  /** Only people who are still joining have this. */
  readonly inviteCode?: Uint8Array;
  /** Only organisers have this. */
  readonly organiserSecret?: Uint8Array;
  /** Made here, and used once two organisers have let it in. */
  readonly nextOrganiserSecret?: Uint8Array;
  /** From the vote links this person opened: which counting keys belong to which vote. */
  readonly voteKeys?: Readonly<Record<string, string>>;
  /** Only organisers have this. The sealed votes this browser gave its part for, one set for every vote. */
  readonly sealed?: Readonly<Record<string, string>>;
};

/** The page was shown other counting keys than the ones in the vote link. */
export const CHANGED = "The counting keys of this vote changed. Don't vote, and tell your organisers";

/** An organiser gave their part, and now the record shows other sealed votes than back then. */
export const SWAPPED = "The sealed votes are not the ones you helped with before. Don't count, and tell the other organisers";

export const randomSecret = (): Uint8Array => crypto.getRandomValues(new Uint8Array(32));

// The number of points on the curve. 64 random bytes, so cutting them down to size leaves no pattern.
export const CURVE_ORDER = 6554484396890773809930967563523245729705921265872317281365359162392183254199n;
export const randomScalar = (): bigint =>
  crypto.getRandomValues(new Uint8Array(64)).reduce((n, byte) => n * 256n + BigInt(byte), 0n) % (CURVE_ORDER - 1n) + 1n;

export const createMemberPassPrivateState = (
  extra: Pick<MemberPassPrivateState, 'inviteCode' | 'organiserSecret' | 'nextOrganiserSecret' | 'voteKeys'> = {},
): MemberPassPrivateState => ({ secret: randomSecret(), randomness: randomSecret(), ...extra });

const need = (value: Uint8Array | undefined, message: string): Uint8Array => {
  if (value === undefined) throw new Error(message);
  return value;
};

/** The secret that makes this person an organiser right now, if they are one. */
export const activeOrganiserSecret = (p: MemberPassPrivateState, l: Pick<Ledger, 'organisers'>): Uint8Array | undefined =>
  [p.nextOrganiserSecret, p.organiserSecret].find((s) => s !== undefined && l.organisers.member(pureCircuits.organiserKey(s)));

/** Does the vote on this record have the keys from its link? */
export const keysFit = (l: Pick<Ledger, 'votes'>, id: Uint8Array, mark: string): boolean => l.votes.member(id) && keysMark(id, l.votes.lookup(id).keys) === mark;
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));

const samePoint = (a: JubjubPoint, b: JubjubPoint) => a.x === b.x && a.y === b.y;

/** The secret behind a counting key. An organiser who moved to a new secret can still count votes from before that. */
export const secretBehind = (p: MemberPassPrivateState, key: JubjubPoint): Uint8Array | undefined =>
  [p.nextOrganiserSecret, p.organiserSecret].find((s) => s !== undefined && samePoint(pureCircuits.countingKey(s), key));

export const witnesses: Witnesses<MemberPassPrivateState> = {
  organiserSecret: ({ ledger, privateState }) => [privateState, need(activeOrganiserSecret(privateState, ledger) ?? privateState.organiserSecret, 'You are not an organiser')],
  // My part opens whatever is in the boxes, and boxes with one vote in them give away that vote. So never a part for a second set.
  countingSecret: ({ ledger, privateState }, key) => {
    for (const [id, mark] of Object.entries(privateState.sealed ?? {})) if (ledger.boxes.member(unhex(id)) && boxesMark(ledger, unhex(id)) !== mark) throw new Error(SWAPPED);
    return [privateState, need(secretBehind(privateState, key), 'Only an organiser from when this vote was opened can do this')];
  },
  // Never stored. Used twice, or known to anyone, it would open the vote. That goes for the three among themselves too.
  // The keys are checked here, on the very record this vote is made from. Looked up a moment earlier, a server could show the real ones first.
  voteRandomness: ({ ledger, privateState }) => {
    for (const [id, mark] of Object.entries(privateState.voteKeys ?? {})) if (ledger.votes.member(unhex(id)) && !keysFit(ledger, unhex(id), mark)) throw new Error(CHANGED);
    return [privateState, [randomScalar(), randomScalar(), randomScalar()]];
  },
  inviteCode: ({ privateState }) => [privateState, need(privateState.inviteCode, 'You need an invite')],
  memberSecret: ({ privateState }) => [privateState, privateState.secret],
  memberRandomness: ({ privateState }) => [privateState, privateState.randomness],
  memberPath: ({ ledger, privateState }, envelope) => [
    privateState,
    need(ledger.members.findPathForLeaf(envelope) as never, 'You are not a member yet') as never,
  ],
};

export type { Ledger, Witnesses, WitnessContext };
