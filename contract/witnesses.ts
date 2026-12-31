// What each person keeps on their own computer, and how the contract asks for it.
// Nothing here is trusted: a cheater can replace this whole file.
import { keysMark, keysReal, locksMark, votesMark, votesReal } from './count.js';
import { pureCircuits, type Ledger, type Witnesses } from './managed/member-pass/contract/index.js';
import { CompactTypeField, CompactTypeVector, ecMulGenerator, jubjubSchnorrSign, type JubjubPoint, type WitnessContext } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';

export type MemberPassPrivateState = {
  /** Your membership. Lose it and the membership is gone. */
  readonly secret: Uint8Array;
  readonly randomness: Uint8Array;
  /** Only people who are still joining have this. */
  readonly inviteCode?: Uint8Array;
  /** Codes from invite links opened before that one. A junk link must not push out a good one. */
  readonly olderInviteCodes?: readonly Uint8Array[];
  /** Only organisers have this. */
  readonly organiserSecret?: Uint8Array;
  /** This browser once saw its own organiser secret on the record. So when a record doesn't have it, something changed. */
  readonly wasOrganiser?: boolean;
  /** Made here, and used once two organisers have let it in. */
  readonly nextOrganiserSecret?: Uint8Array;
  /** Which secret was mine in a vote when I kept its link. An organiser who moves on can still count that vote, and only that one. */
  readonly voteSecrets?: Readonly<Record<string, Uint8Array>>;
  /** The ones from before those two. Never thrown away: a server that lies about who is an organiser got a page to drop the only good one. */
  readonly olderOrganiserSecrets?: readonly Uint8Array[];
  /** From the vote links this person opened: which counting keys belong to which vote. */
  readonly voteKeys?: Readonly<Record<string, string>>;
  /** Only for votes this browser opened itself: when they end. More than one if a try got lost halfway, because any of them can be the one that landed. */
  readonly opened?: Readonly<Record<string, readonly string[]>>;
  /** The locks of my own sealed votes, not what I said. Written down before a vote leaves, so I can look for it before anybody counts. Every try has its own. `landed` are the ones our server said are in, `at` is when it said so. */
  readonly cast?: Readonly<Record<string, { readonly locks: readonly string[]; readonly landed?: string; readonly at?: number; readonly older?: readonly string[] }>>;
  /** Events this browser asked to open, by name. A second press sends the same one, or there would be two when the first turns up after all. */
  readonly events?: Readonly<Record<string, { readonly id: string; readonly at: number }>>;
  /** Only organisers have this. Every invite made here. The links have to survive a reload, or an invite is live that nobody can use or take back.
   * Never cleaned up by what the record says: a server could say that one is used. */
  readonly madeInvites?: readonly Uint8Array[];
  /** Only organisers have this. A total this browser worked out itself, to see if the record says the same. */
  readonly totals?: Readonly<Record<string, string>>;
  /** Only organisers have this. The sealed votes this browser gave its part for, one set for every vote. */
  readonly sealed?: Readonly<Record<string, string>>;
};

/** The page was shown other counting keys, or another end, than the ones in the vote link. */
export const CHANGED = "The counting keys or the end of this vote changed. Don't vote, and tell your organisers";

/** The keys fit the link, but one of them has no secret behind it. Then the link itself is part of the lie. */
export const MADE_UP = "One of the counting keys in this vote is made up. Don't vote, and tell your organisers";

/** Without the link this browser can't tell whose keys it's looking at. */
export const NEEDS_LINK = 'Open the vote link from your group first';
/** The part opens whatever is in the boxes, so it's only for a set of votes this browser agreed to. */
export const NOT_COMPARED = 'Compare the number of the sealed votes before you count';

/** An organiser gave their part, and now the record shows other sealed votes than back then. */
export const SWAPPED = "The sealed votes are not the ones you helped with before. Don't count, and tell the other organisers";

/** Somebody's vote is in there twice, or bent, or taken from another question. */
export const BENT = "These sealed votes are not the ones people made. Don't count, and tell the other organisers";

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

/** Every invite code this browser got, the newest first. */
export const inviteCodes = (p: MemberPassPrivateState): Uint8Array[] => [p.inviteCode, ...(p.olderInviteCodes ?? [])].filter((c) => c !== undefined);
/** The one that works right now, if there is one. Not an older one while the newest still waits for its second yes: that could be a friend's. */
export function activeInvite(p: MemberPassPrivateState, l: Pick<Ledger, 'invites' | 'organisers' | 'removals' | 'seats'>, now = Date.now()): Uint8Array | undefined {
  const works = (c: Uint8Array) => l.invites.member(pureCircuits.inviteHash(c)), newest = p.inviteCode && pureCircuits.inviteHash(p.inviteCode);
  if (newest && !l.invites.member(newest) && !l.seats.member(newest) && l.removals.member(newest)) { const { by, until } = l.removals.lookup(newest); if (l.organisers.member(by) && now / 1000 < until) return undefined; }
  return inviteCodes(p).find(works);
}

/** Every organiser secret this browser ever had. */
export const organiserSecrets = (p: MemberPassPrivateState): Uint8Array[] => [p.nextOrganiserSecret, p.organiserSecret, ...(p.olderOrganiserSecrets ?? [])].filter((s) => s !== undefined);
/** Puts these two in front, and keeps the rest. */
export function withSecrets(p: MemberPassPrivateState, organiserSecret: Uint8Array | undefined, nextOrganiserSecret: Uint8Array | undefined): MemberPassPrivateState {
  const front = [organiserSecret, nextOrganiserSecret].map(String), olderOrganiserSecrets = organiserSecrets(p).filter((s) => !front.includes(String(s)));
  return { ...p, ...(organiserSecret && { organiserSecret }), ...(nextOrganiserSecret && { nextOrganiserSecret }), olderOrganiserSecrets };
}

/** The secret that makes this person an organiser right now, if they are one. */
export const activeOrganiserSecret = (p: MemberPassPrivateState, l: Pick<Ledger, 'organisers'>): Uint8Array | undefined =>
  organiserSecrets(p).find((s) => l.organisers.member(pureCircuits.organiserKey(s)));

/** Does the vote on this record have the keys from its link? */
export const keysFit = (l: Pick<Ledger, 'votes'>, id: Uint8Array, mark: string): boolean => l.votes.member(id) && keysMark(id, l.votes.lookup(id)) === mark;
const hexOf = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));

/** Runs on the very record a call is made from. Looked up a moment earlier, a server could show the real keys first. */
const checkKeys = ({ ledger, privateState, contractAddress }: WitnessContext<Ledger, MemberPassPrivateState>, id: Uint8Array): void => {
  const link = privateState.voteKeys?.[hexOf(id)];
  if (link === undefined) throw new Error(NEEDS_LINK);
  if (!keysFit(ledger, id, link)) throw new Error(CHANGED);
  if (!keysReal(ledger, unhex(contractAddress), id)) throw new Error(MADE_UP);
};
const prove = (x: bigint, mark: bigint) => jubjubSchnorrSign(new CompactTypeVector(1, CompactTypeField), [mark], x);
/** One proof for all three locks. `all` is the vote's mark, with the locks in it. */
export const proveLocks = (all: bigint, r: readonly bigint[]) => prove((r[0]! + pureCircuits.lockWeight(all, 1n) * r[1]! + pureCircuits.lockWeight(all, 2n) * r[2]!) % CURVE_ORDER, all);

let made: JubjubPoint[] | undefined;
/** The locks of the vote that was made last, once. The page writes them down before it sends the vote. */
export const takeLocks = (id: Uint8Array): string | undefined => { const locks = made; made = undefined; return locks && locksMark(id, locks); };

const samePoint = (a: JubjubPoint, b: JubjubPoint) => a.x === b.x && a.y === b.y;

/** The secret behind a counting key. Never just any old one: a server with two replaced secrets could open a vote on them, and my page would say that it's my key.
 * So making a new code is enough to stop trusting the one before it. Waiting until the new one is on the record doesn't work: the server decides what that shows. */
export const secretBehind = (p: MemberPassPrivateState, key: JubjubPoint, id?: Uint8Array): Uint8Array | undefined =>
  [p.nextOrganiserSecret, p.nextOrganiserSecret ? undefined : p.organiserSecret, id && p.voteSecrets?.[hexOf(id)]].find((s) => s !== undefined && samePoint(pureCircuits.countingKey(s), key));

let look: ((l: Ledger) => void) | undefined;
/** One more look at the very record an organiser's call is made from. It throws to stop the call. */
export const lookFirst = (check: typeof look): void => { look = check; };

export const witnesses: Witnesses<MemberPassPrivateState> = {
  organiserSecret: ({ ledger, privateState }) => {
    look?.(ledger);
    return [privateState, need(activeOrganiserSecret(privateState, ledger) ?? privateState.organiserSecret, 'You are not an organiser')];
  },
  // My part opens whatever is in the boxes, and boxes with one vote in them give away that vote. So only for the set this browser agreed to, and never for a second one.
  // No link, no agreed set, no votes on the record: every gap is a no. A check that skips what isn't there can be skipped by a server.
  countingSecret: (context, id, key) => {
    const { ledger, privateState } = context, agreed = privateState.sealed?.[hexOf(id)]; checkKeys(context, id);
    if (agreed === undefined) throw new Error(NOT_COMPARED);
    if (!votesReal(ledger, unhex(context.contractAddress), id)) throw new Error(BENT);
    if (votesMark(ledger, id) !== agreed) throw new Error(SWAPPED);
    return [privateState, need(secretBehind(privateState, key, id), 'Only an organiser from when this vote was opened can do this')];
  },
  // Never stored. Used twice, or known to anyone, it would open the vote. That goes for the three among themselves too.
  voteRandomness: (context, id) => {
    const { privateState } = context; checkKeys(context, id);
    return [privateState, [randomScalar(), randomScalar(), randomScalar()]];
  },
  keyProof: ({ privateState }, mark, x) => [privateState, prove(x, mark)],
  lockProof: ({ privateState }, mark, r) => {
    made = r.map((one) => ecMulGenerator(one));
    return [privateState, proveLocks(mark, r)];
  },
  inviteCode: ({ ledger, privateState }) => [privateState, need(activeInvite(privateState, ledger) ?? privateState.inviteCode, 'You need an invite')],
  memberSecret: ({ privateState }) => [privateState, privateState.secret],
  memberRandomness: ({ privateState }) => [privateState, privateState.randomness],
  memberPath: ({ ledger, privateState }, envelope) => [
    privateState,
    need(ledger.members.findPathForLeaf(envelope) as never, 'You are not a member yet') as never,
  ],
};

export type { Ledger, Witnesses, WitnessContext };
