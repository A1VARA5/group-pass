// What each person keeps on their own computer, and how the contract asks for it.
// Nothing here is trusted: a cheater can replace this whole file.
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
};

export const randomSecret = (): Uint8Array => crypto.getRandomValues(new Uint8Array(32));

// The number of points on the curve. 64 random bytes, so cutting them down to size leaves no pattern.
export const CURVE_ORDER = 6554484396890773809930967563523245729705921265872317281365359162392183254199n;
export const randomScalar = (): bigint =>
  crypto.getRandomValues(new Uint8Array(64)).reduce((n, byte) => n * 256n + BigInt(byte), 0n) % (CURVE_ORDER - 1n) + 1n;

export const createMemberPassPrivateState = (
  extra: Pick<MemberPassPrivateState, 'inviteCode' | 'organiserSecret' | 'nextOrganiserSecret'> = {},
): MemberPassPrivateState => ({ secret: randomSecret(), randomness: randomSecret(), ...extra });

const need = (value: Uint8Array | undefined, message: string): Uint8Array => {
  if (value === undefined) throw new Error(message);
  return value;
};

/** The secret that makes this person an organiser right now, if they are one. */
export const activeOrganiserSecret = (p: MemberPassPrivateState, l: Pick<Ledger, 'organisers'>): Uint8Array | undefined =>
  [p.nextOrganiserSecret, p.organiserSecret].find((s) => s !== undefined && l.organisers.member(pureCircuits.organiserKey(s)));

const samePoint = (a: JubjubPoint, b: JubjubPoint) => a.x === b.x && a.y === b.y;

/** The secret behind a counting key. An organiser who moved to a new secret can still count votes from before that. */
export const secretBehind = (p: MemberPassPrivateState, key: JubjubPoint): Uint8Array | undefined =>
  [p.nextOrganiserSecret, p.organiserSecret].find((s) => s !== undefined && samePoint(pureCircuits.countingKey(s), key));

export const witnesses: Witnesses<MemberPassPrivateState> = {
  organiserSecret: ({ ledger, privateState }) => [privateState, need(activeOrganiserSecret(privateState, ledger) ?? privateState.organiserSecret, 'You are not an organiser')],
  countingSecret: ({ privateState }, key) => [privateState, need(secretBehind(privateState, key), 'Only an organiser from when this vote was opened can do this')],
  // Never stored. Used twice, or known to anyone, it would open the vote. That goes for the three among themselves too.
  voteRandomness: ({ privateState }) => [privateState, [randomScalar(), randomScalar(), randomScalar()]],
  inviteCode: ({ privateState }) => [privateState, need(privateState.inviteCode, 'You need an invite')],
  memberSecret: ({ privateState }) => [privateState, privateState.secret],
  memberRandomness: ({ privateState }) => [privateState, privateState.randomness],
  memberPath: ({ ledger, privateState }, envelope) => [
    privateState,
    need(ledger.members.findPathForLeaf(envelope) as never, 'You are not a member yet') as never,
  ],
};

export type { Ledger, Witnesses, WitnessContext };
