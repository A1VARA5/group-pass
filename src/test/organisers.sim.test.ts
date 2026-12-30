// Three organisers, and two of them have to agree on anything big. What can one stolen link still do?
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sim, expectRejects } from '@midnightntwrk/mnkit-sim';
import { Contract, ledger, pureCircuits } from '../../contract/managed/member-pass/contract/index.js';
import { askUntil } from '../../contract/count.js';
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
    for (const b of [bosses[0], bosses[1]]) await as(b).call('invite', inviteOf(person), askUntil());
    await as(person).call('join');
    return person;
  };
  return { sim, as, bosses, addMember };
}

describe('two of three', () => {
  it('any organiser can do the small things alone', async () => {
    const { sim, as, bosses } = await start();
    for (const b of bosses) await as(b).call('setEvent', randomSecret(), true);
    expect([sim.ledger().events.size(), sim.ledger().organisers.size()]).toEqual([3n, 3n]);
  });

  for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
    it(`organisers ${a} and ${b} can remove a member together`, async () => {
      const { sim, as, bosses, addMember } = await start();
      const person = await addMember();
      await as(bosses[a]).call('remove', inviteOf(person), askUntil());
      expect(sim.ledger().seats.size()).toBe(1n); // asking does nothing yet
      expect(sim.ledger().removals.lookup(inviteOf(person)).by).toEqual(key(bosses[a]));
      await as(bosses[b]).call('remove', inviteOf(person), askUntil());
      expect([sim.ledger().seats.size(), sim.ledger().removals.size()]).toEqual([0n, 0n]);
    });
  }

  it('two organisers replace the third, who is out at once', async () => {
    const { sim, as, bosses: [a, b, thief] } = await start();
    const fresh = boss();
    await as(a).call('swapOrganiser', key(thief), key(fresh), askUntil());
    await expectRejects(() => as(fresh).call('invite', randomSecret(), askUntil()), 'Only an organiser can do this');
    await as(b).call('swapOrganiser', key(thief), key(fresh), askUntil());
    await expectRejects(() => as(thief).call('invite', randomSecret(), askUntil()), 'Only an organiser can do this');
    await as(fresh).call('invite', randomSecret(), askUntil());
    const l = sim.ledger();
    expect([l.organisers.size(), l.swaps.size(), l.organisers.member(key(thief)), l.organisers.member(key(fresh))]).toEqual([3n, 0n, false, true]);
  });

  it('an organiser can move to a new secret, and the app picks the one that works', async () => {
    const { as, bosses: [a, b] } = await start();
    const next = randomSecret(), moving: Person = { ...a, nextOrganiserSecret: next };
    await as(moving).call('swapOrganiser', key(a), pureCircuits.organiserKey(next), askUntil()); // still acts with the old one
    await as(b).call('swapOrganiser', key(a), pureCircuits.organiserKey(next), askUntil());
    await as(moving).call('invite', randomSecret(), askUntil());
    await expectRejects(() => as(a).call('invite', randomSecret(), askUntil()), 'Only an organiser can do this');
  });
});

describe('nobody makes a member alone', () => {
  const guest = () => createMemberPassPrivateState({ inviteCode: randomSecret() });

  for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
    it(`organiser ${a} asks for an invite, and it only works once organiser ${b} agrees`, async () => {
      const { sim, as, bosses } = await start(), friend = guest();
      await as(bosses[a]).call('invite', inviteOf(friend), askUntil());
      await expectRejects(() => as(friend).call('join'), 'This invite is not valid or was already used');
      await expectRejects(() => as(bosses[a]).call('invite', inviteOf(friend), askUntil()), 'You already asked. Another organiser has to agree');
      expect([sim.ledger().invites.size(), sim.ledger().removals.lookup(inviteOf(friend)).by]).toEqual([0n, key(bosses[a])]);
      await as(bosses[b]).call('invite', inviteOf(friend), askUntil());
      await as(friend).call('join');
      expect([sim.ledger().seats.size(), sim.ledger().removals.size()]).toEqual([1n, 0n]);
    });
  }

  it('a yes to one invite is not a yes to another', async () => {
    const { as, bosses: [a, , thief] } = await start(), friend = guest(), fake = guest();
    await as(a).call('invite', inviteOf(friend), askUntil());
    await as(thief).call('invite', inviteOf(fake), askUntil());
    await expectRejects(() => as(fake).call('join'), 'This invite is not valid or was already used');
  });

  // Both kinds of request wait in one list, so one must never pass for the other.
  it('asking for an invite is not asking for a removal, and the other way round', async () => {
    const { sim, as, bosses: [a, b] } = await start(), friend = guest(), hash = inviteOf(friend);
    await expectRejects(() => as(a).call('remove', hash, askUntil()), 'Nobody joined with this invite');
    await as(a).call('invite', hash, askUntil());
    await expectRejects(() => as(b).call('remove', hash, askUntil()), 'Nobody joined with this invite');
    await as(b).call('invite', hash, askUntil());
    await expectRejects(() => as(b).call('remove', hash, askUntil()), 'Nobody joined with this invite');
    await as(friend).call('join');
    await as(b).call('remove', hash, askUntil());
    await expectRejects(() => as(a).call('invite', hash, askUntil()), 'Someone already joined with this invite');
    expect([sim.ledger().seats.size(), sim.ledger().invites.size()]).toEqual([1n, 0n]);
  });
});

describe('one stolen organiser link', () => {
  it('can not agree with itself', async () => {
    const { sim, as, bosses: [, , thief], addMember } = await start();
    const person = await addMember(), friend = boss();
    await as(thief).call('remove', inviteOf(person), askUntil());
    await expectRejects(() => sim.call('remove', inviteOf(person), askUntil()), 'You already asked. Another organiser has to agree');
    await sim.call('swapOrganiser', key(thief), key(friend), askUntil());
    await expectRejects(() => sim.call('swapOrganiser', key(thief), key(friend), askUntil()), 'You already asked. Another organiser has to agree');
    expect([sim.ledger().seats.size(), sim.ledger().organisers.member(key(friend))]).toEqual([1n, false]);
  });

  it('leaves nothing behind: what the thief asked for stops counting once they are out', async () => {
    const { sim, as, bosses: [a, b, thief], addMember } = await start();
    const person = await addMember(), friend = boss(), fresh = boss(), fake = createMemberPassPrivateState({ inviteCode: randomSecret() });
    await as(thief).call('invite', inviteOf(fake), askUntil());
    await as(thief).call('remove', inviteOf(person), askUntil());
    await sim.call('swapOrganiser', key(a), key(friend), askUntil());
    for (const who of [a, b]) await as(who).call('swapOrganiser', key(thief), key(fresh), askUntil());
    // One real organiser asks for the same things. That is one voice, not two.
    await as(b).call('invite', inviteOf(fake), askUntil());
    await sim.call('remove', inviteOf(person), askUntil());
    await sim.call('swapOrganiser', key(a), key(friend), askUntil());
    expect(sim.ledger().invites.size()).toBe(0n);
    expect([sim.ledger().seats.size(), sim.ledger().organisers.member(key(a))]).toEqual([1n, true]);
    expect(sim.ledger().removals.lookup(inviteOf(person)).by).toEqual(key(b));
  });

  it('can not turn a yes to one new organiser into a yes to another', async () => {
    const { sim, as, bosses: [a, b, thief] } = await start();
    const chosen = boss(), friend = boss();
    await as(a).call('swapOrganiser', key(thief), key(chosen), askUntil());
    await as(thief).call('swapOrganiser', key(thief), key(friend), askUntil());
    await as(thief).call('swapOrganiser', key(a), key(chosen), askUntil());
    expect(sim.ledger().organisers.size()).toBe(3n);
    for (const p of [a, b, thief]) expect(sim.ledger().organisers.member(key(p))).toBe(true);
    await as(b).call('swapOrganiser', key(thief), key(chosen), askUntil()); // and it can't get in the way
    expect(sim.ledger().organisers.member(key(thief))).toBe(false);
  });

  it('an old yes does not remove a member a second time', async () => {
    const { sim, as, bosses: [a, b], addMember } = await start();
    const person = await addMember();
    for (const who of [a, b]) await as(who).call('remove', inviteOf(person), askUntil());
    for (const who of [a, b]) await as(who).call('invite', inviteOf(person), askUntil());
    await as(person).call('join');
    await as(b).call('remove', inviteOf(person), askUntil());
    expect(sim.ledger().seats.size()).toBe(1n);
  });
});

describe('rules for organisers', () => {
  it('strangers can not ask or agree', async () => {
    const { as, bosses: [a, , c], addMember } = await start();
    const person = await addMember(), stranger = boss();
    await expectRejects(() => as(stranger).call('swapOrganiser', key(c), key(stranger), askUntil()), 'Only an organiser can do this');
    await expectRejects(() => sim2(), 'Only an organiser can do this');
    async function sim2() { await as(a).call('remove', inviteOf(person), askUntil()); await as(stranger).call('remove', inviteOf(person), askUntil()); }
  });
  it('the one who leaves has to be in, the one who comes has to be new', async () => {
    const { as, bosses: [a, b, c] } = await start();
    await expectRejects(() => as(a).call('swapOrganiser', key(boss()), key(boss()), askUntil()), 'That is not an organiser');
    await expectRejects(() => as(a).call('swapOrganiser', key(b), key(c), askUntil()), 'They are already an organiser');
  });
  it('it takes three different organisers to start', async () => {
    const a = key(boss()), b = key(boss());
    await expectRejects(() => Sim.deploy({ contract: new Contract(witnesses), ledger, privateState: boss(), args: [[a, b, a]] }), 'It takes three different organisers');
  });
});

describe('requests run out', () => {
  const NOW = 1_800_000_000, WEEK = 604_800;
  const clock = (seconds: number) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(seconds * 1000); };
  afterEach(() => { vi.useRealTimers(); });

  it('a yes that comes in the last second counts, one second later it is a new question', async () => {
    for (const [late, done] of [[-1, true], [0, false]] as const) {
      clock(NOW);
      const { sim, as, bosses: [a, b, c], addMember } = await start();
      const person = await addMember(), fresh = boss(), until = BigInt(NOW + 100), code = randomSecret();
      await as(a).call('remove', inviteOf(person), until);
      await as(a).call('swapOrganiser', key(c), key(fresh), until);
      await as(a).call('invite', code, until);
      clock(NOW + 100 + late);
      await as(b).call('remove', inviteOf(person), until + 100n);
      await as(b).call('swapOrganiser', key(c), key(fresh), until + 100n);
      await as(b).call('invite', code, until + 100n);
      expect([sim.ledger().seats.size() === 0n, sim.ledger().organisers.member(key(fresh)), sim.ledger().invites.member(code)]).toEqual([done, done, done]);
      if (!done) expect(sim.ledger().removals.lookup(inviteOf(person))).toEqual({ by: key(b), until: until + 100n });
    }
  });
  it('whoever asked can ask again after that', async () => {
    clock(NOW);
    const { sim, as, bosses: [a], addMember } = await start();
    const person = await addMember();
    await as(a).call('remove', inviteOf(person), BigInt(NOW + 100));
    clock(NOW + 100);
    await as(a).call('remove', inviteOf(person), BigInt(NOW + 200));
    expect([sim.ledger().seats.size(), sim.ledger().removals.lookup(inviteOf(person)).until]).toEqual([1n, BigInt(NOW + 200)]);
  });
  it('a week at most, and not already over', async () => {
    clock(NOW);
    const { as, bosses: [a], addMember } = await start();
    const person = await addMember();
    await expectRejects(() => as(a).call('remove', inviteOf(person), BigInt(NOW)), 'That request is already over');
    await expectRejects(() => as(a).call('remove', inviteOf(person), BigInt(NOW + WEEK + 1)), 'A request can wait for a week at most');
    await as(a).call('remove', inviteOf(person), BigInt(NOW + WEEK));
    await expectRejects(() => as(a).call('invite', randomSecret(), BigInt(NOW + WEEK + 1)), 'A request can wait for a week at most');
  });
});
