// What each person keeps on their own computer, and how the contract asks for it.
// Nothing here is trusted: a cheater can replace this whole file.
import { pureCircuits, type Ledger, type Witnesses } from './managed/member-pass/contract/index.js';
import { type WitnessContext } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';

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

export const witnesses: Witnesses<MemberPassPrivateState> = {
  organiserSecret: ({ ledger, privateState }) => [privateState, need(activeOrganiserSecret(privateState, ledger) ?? privateState.organiserSecret, 'You are not an organiser')],
  inviteCode: ({ privateState }) => [privateState, need(privateState.inviteCode, 'You need an invite')],
  memberSecret: ({ privateState }) => [privateState, privateState.secret],
  memberRandomness: ({ privateState }) => [privateState, privateState.randomness],
  memberPath: ({ ledger, privateState }, envelope) => [
    privateState,
    need(ledger.members.findPathForLeaf(envelope) as never, 'You are not a member yet') as never,
  ],
};

export type { Ledger, Witnesses, WitnessContext };
