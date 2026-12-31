// A whole group in the quick simulator. Every call that works is also checked against the compiled circuit.
import { Sim } from '@midnightntwrk/mnkit-sim';
import { askUntil, findTotal, keysMark, votesMark } from '../../contract/count.js';
import { Contract, ledger, pureCircuits } from '../../contract/managed/member-pass/contract/index.js';
import { createMemberPassPrivateState, randomSecret, witnesses, type MemberPassPrivateState } from '../../contract/witnesses.js';
import { circuitAgrees } from './circuit.js';

export type Person = MemberPassPrivateState;
export type Lies = Partial<typeof witnesses>;
export const name = (s: string) => new TextEncoder().encode(s.padEnd(32, '\0'));
export const boss = (): Person => createMemberPassPrivateState({ organiserSecret: randomSecret() });
export const keyOf = (p: Person) => pureCircuits.organiserKey(p.organiserSecret!);
export const inviteOf = (p: Person) => pureCircuits.inviteHash(p.inviteCode!);

export async function group(members = 0, { lies = {}, Rules = Contract }: { lies?: Lies; Rules?: typeof Contract } = {}) {
  const bosses = [boss(), boss(), boss()] as [Person, Person, Person];
  const KEYS = bosses.map(keyOf);
  const sim = await Sim.deploy({ contract: new Rules({ ...witnesses, ...lies }), ledger, coinPublicKey: '01'.repeat(32), privateState: bosses[0], args: [KEYS] });
  /** Like somebody who opened the vote link and compared the number. What they already keep stays. */
  const agreed = (who: Person, circuit: string, id: unknown): Person => {
    const l = sim.ledger(), h = id instanceof Uint8Array ? Buffer.from(id).toString('hex') : '';
    if (!['cast', 'helpCount'].includes(circuit) || !l.votes.member(id as Uint8Array)) return who;
    const linked = { ...who, voteKeys: { [h]: keysMark(id as Uint8Array, l.votes.lookup(id as Uint8Array)), ...who.voteKeys } };
    return circuit === 'cast' || !l.voted.member(id as Uint8Array) ? linked : { ...linked, sealed: { [h]: votesMark(l, id as Uint8Array), ...who.sealed } };
  };
  /** One call by one person. Throws if the contract or the circuit says no. */
  const by = async (who: Person, circuit: string, ...args: unknown[]): Promise<void> => {
    const before = (sim as any).state;
    sim.privateState = agreed(who, circuit, args[0]);
    await (sim as any).call(circuit, ...args);
    try { await circuitAgrees(sim, circuit); } catch (cause) { (sim as any).state = before; throw new Error('The circuit says no', { cause }); }
  };
  const newMember = async (): Promise<Person> => {
    const person = createMemberPassPrivateState({ inviteCode: randomSecret() });
    for (const b of [bosses[0], bosses[1]]) await by(b, 'invite', inviteOf(person), askUntil());
    await by(person, 'join');
    return person;
  };
  const people: Person[] = [];
  for (let i = 0; i < members; i++) people.push(await newMember());
  const read = () => sim.ledger();
  return {
    sim, by, agreed, read, bosses, people, newMember, KEYS,
    ask: (who: Person, circuit: 'invite' | 'remove' | 'swapOrganiser', ...args: unknown[]) => by(who, circuit, ...args, askUntil()),
    allReady: async () => { for (const b of bosses) await by(b, 'getReady'); },
    openVote: (id: Uint8Array, ends: bigint) => by(bosses[0], 'openVote', id, ends, KEYS),
    help: async (id: Uint8Array, seat: number) =>
      by(bosses[seat]!, 'helpCount', id, BigInt(seat), findTotal(read(), id, seat, bosses[seat]!.organiserSecret!) ?? 0n),
    /** One organiser after the other gives their part, like the page does. */
    async countVote(id: Uint8Array, seats = [0, 1]) { for (const seat of seats) await this.help(id, seat); },
  };
}
