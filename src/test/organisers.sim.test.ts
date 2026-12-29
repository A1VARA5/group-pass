// Three organisers, and two of them have to agree on anything big. What can one stolen link still do?
import { describe, expect, it } from 'vitest';
import { Sim, expectRejects } from '@midnightntwrk/mnkit-sim';
import { Contract, ledger, pureCircuits } from '../../contract/managed/member-pass/contract/index.js';
import { createMemberPassPrivateState, randomSecret, witnesses, type MemberPassPrivateState } from '../../contract/witnesses.js';

type Person = MemberPassPrivateState;
const boss = (): Person => createMemberPassPrivateState({ organiserSecret: randomSecret() });
const key = (p: Person) => pureCircuits.organiserKey(p.organiserSecret!);
const inviteOf = (p: Person) => pureCircuits.inviteHash(p.inviteCode!);

async function start() {
  const bosses = [boss(), boss(), boss()] as [Person, Person, Person];
  const sim = await Sim.deploy({ contract: new Contract(witnesses), ledger, coinPublicKey: '01'.repeat(32), privateState: bosses[0], args: [bosses.map(key)] });
  const as = (who: Person) => { sim.privateState = who; return sim; };
  const addMember = async () => {
    const person = createMemberPassPrivateState({ inviteCode: randomSecret() });
    await as(bosses[0]).call('invite', inviteOf(person));
    await as(person).call('join');
    return person;
  };
  return { sim, as, bosses, addMember };
}

describe('two of three', () => {
  it('any organiser can do the small things alone', async () => {
    const { sim, as, bosses } = await start();
    for (const b of bosses) await as(b).call('invite', randomSecret());
    expect([sim.ledger().invites.size(), sim.ledger().organisers.size()]).toEqual([3n, 3n]);
  });

  for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
    it(`organisers ${a} and ${b} can remove a member together`, async () => {
      const { sim, as, bosses, addMember } = await start();
      const person = await addMember();
      await as(bosses[a]).call('remove', inviteOf(person));
      expect(sim.ledger().seats.size()).toBe(1n); // asking does nothing yet
      expect(sim.ledger().removals.lookup(inviteOf(person))).toEqual(key(bosses[a]));
      await as(bosses[b]).call('remove', inviteOf(person));
      expect([sim.ledger().seats.size(), sim.ledger().removals.size()]).toEqual([0n, 0n]);
    });
  }

  it('two organisers replace the third, who is out at once', async () => {
    const { sim, as, bosses: [a, b, thief] } = await start();
    const fresh = boss();
    await as(a).call('swapOrganiser', key(thief), key(fresh));
    await expectRejects(() => as(fresh).call('invite', randomSecret()), 'Only an organiser can do this');
    await as(b).call('swapOrganiser', key(thief), key(fresh));
    await expectRejects(() => as(thief).call('invite', randomSecret()), 'Only an organiser can do this');
    await as(fresh).call('invite', randomSecret());
    const l = sim.ledger();
    expect([l.organisers.size(), l.swaps.size(), l.organisers.member(key(thief)), l.organisers.member(key(fresh))]).toEqual([3n, 0n, false, true]);
  });

  it('an organiser can move to a new secret, and the app picks the one that works', async () => {
    const { as, bosses: [a, b] } = await start();
    const next = randomSecret(), moving: Person = { ...a, nextOrganiserSecret: next };
    await as(moving).call('swapOrganiser', key(a), pureCircuits.organiserKey(next)); // still acts with the old one
    await as(b).call('swapOrganiser', key(a), pureCircuits.organiserKey(next));
    await as(moving).call('invite', randomSecret());
    await expectRejects(() => as(a).call('invite', randomSecret()), 'Only an organiser can do this');
  });
});

describe('one stolen organiser link', () => {
  it('can not agree with itself', async () => {
    const { sim, as, bosses: [, , thief], addMember } = await start();
    const person = await addMember(), friend = boss();
    await as(thief).call('remove', inviteOf(person));
    await expectRejects(() => sim.call('remove', inviteOf(person)), 'You already asked. Another organiser has to agree');
    await sim.call('swapOrganiser', key(thief), key(friend));
    await expectRejects(() => sim.call('swapOrganiser', key(thief), key(friend)), 'You already asked. Another organiser has to agree');
    expect([sim.ledger().seats.size(), sim.ledger().organisers.member(key(friend))]).toEqual([1n, false]);
  });

  it('leaves nothing behind: what the thief asked for stops counting once they are out', async () => {
    const { sim, as, bosses: [a, b, thief], addMember } = await start();
    const person = await addMember(), friend = boss(), fresh = boss();
    await as(thief).call('remove', inviteOf(person));
    await sim.call('swapOrganiser', key(a), key(friend));
    for (const who of [a, b]) await as(who).call('swapOrganiser', key(thief), key(fresh));
    // One real organiser asks for the same things. That is one voice, not two.
    await as(b).call('remove', inviteOf(person));
    await sim.call('swapOrganiser', key(a), key(friend));
    expect([sim.ledger().seats.size(), sim.ledger().organisers.member(key(a))]).toEqual([1n, true]);
    expect(sim.ledger().removals.lookup(inviteOf(person))).toEqual(key(b));
  });

  it('can not turn a yes to one new organiser into a yes to another', async () => {
    const { sim, as, bosses: [a, b, thief] } = await start();
    const chosen = boss(), friend = boss();
    await as(a).call('swapOrganiser', key(thief), key(chosen));
    await as(thief).call('swapOrganiser', key(thief), key(friend));
    await as(thief).call('swapOrganiser', key(a), key(chosen));
    expect(sim.ledger().organisers.size()).toBe(3n);
    for (const p of [a, b, thief]) expect(sim.ledger().organisers.member(key(p))).toBe(true);
    await as(b).call('swapOrganiser', key(thief), key(chosen)); // and it can't get in the way
    expect(sim.ledger().organisers.member(key(thief))).toBe(false);
  });

  it('an old yes does not remove a member a second time', async () => {
    const { sim, as, bosses: [a, b], addMember } = await start();
    const person = await addMember();
    for (const who of [a, b]) await as(who).call('remove', inviteOf(person));
    await as(a).call('invite', inviteOf(person));
    await as(person).call('join');
    await as(b).call('remove', inviteOf(person));
    expect(sim.ledger().seats.size()).toBe(1n);
  });
});

describe('rules for organisers', () => {
  it('strangers can not ask or agree', async () => {
    const { as, bosses: [a, , c], addMember } = await start();
    const person = await addMember(), stranger = boss();
    await expectRejects(() => as(stranger).call('swapOrganiser', key(c), key(stranger)), 'Only an organiser can do this');
    await expectRejects(() => sim2(), 'Only an organiser can do this');
    async function sim2() { await as(a).call('remove', inviteOf(person)); await as(stranger).call('remove', inviteOf(person)); }
  });
  it('the one who leaves has to be in, the one who comes has to be new', async () => {
    const { as, bosses: [a, b, c] } = await start();
    await expectRejects(() => as(a).call('swapOrganiser', key(boss()), key(boss())), 'That is not an organiser');
    await expectRejects(() => as(a).call('swapOrganiser', key(b), key(c)), 'They are already an organiser');
  });
  it('it takes three different organisers to start', async () => {
    const a = key(boss()), b = key(boss());
    await expectRejects(() => Sim.deploy({ contract: new Contract(witnesses), ledger, privateState: boss(), args: [[a, b, a]] }), 'It takes three different organisers');
  });
});
