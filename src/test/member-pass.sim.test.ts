// The whole contract in memory: every rule, and every way we could think of to cheat.
import { describe, expect, it } from 'vitest';
import { Sim, assertNotInPublicState, expectRejects } from '@midnightntwrk/mnkit-sim';
import { Contract, ledger, pureCircuits } from '../../contract/managed/member-pass/contract/index.js';
import { createMemberPassPrivateState, randomSecret, witnesses, type MemberPassPrivateState } from '../../contract/witnesses.js';

const MEETUP = new TextEncoder().encode('meetup'.padEnd(32, '\0'));
const PARTY = new TextEncoder().encode('party'.padEnd(32, '\0'));
const organiserSecret = randomSecret();
const ORGANISER = createMemberPassPrivateState({ organiserSecret }), SECOND = createMemberPassPrivateState({ organiserSecret: randomSecret() });
const KEYS = [organiserSecret, SECOND.organiserSecret!, randomSecret()].map((s) => pureCircuits.organiserKey(s));

const deploy = (changed: Partial<typeof witnesses> = {}) =>
  Sim.deploy({
    contract: new Contract({ ...witnesses, ...changed }),
    ledger,
    coinPublicKey: '01'.repeat(32),
    privateState: ORGANISER as MemberPassPrivateState,
    args: [KEYS],
  });
type World = Awaited<ReturnType<typeof deploy>>;

async function addMember(sim: World): Promise<MemberPassPrivateState> {
  const inviteCode = randomSecret();
  sim.privateState = ORGANISER;
  await sim.call('invite', pureCircuits.inviteHash(inviteCode));
  const person = createMemberPassPrivateState({ inviteCode });
  sim.privateState = person;
  await sim.call('join');
  return person;
}

/** Two organisers, because one alone only asks. */
async function remove(sim: World, invite: Uint8Array) {
  for (const who of [ORGANISER, SECOND]) { sim.privateState = who; await sim.call('remove', invite); }
}

async function open(sim: World, event = MEETUP) {
  sim.privateState = ORGANISER;
  await sim.call('openEvent', event);
}

describe('normal use', () => {
  it('invite, join, check in', async () => {
    const sim = await deploy();
    await open(sim);
    sim.privateState = await addMember(sim);
    const { ledger: l } = await sim.call('checkIn', MEETUP);
    expect(l.checkIns.lookup(MEETUP).read()).toBe(1n);
    expect(l.invites.size()).toBe(0n);
  });

  it('still works after more people join, and at a second event', async () => {
    const sim = await deploy();
    await open(sim);
    await open(sim, PARTY);
    const first = await addMember(sim);
    await addMember(sim);
    sim.privateState = first;
    await sim.call('checkIn', MEETUP);
    const { ledger: l } = await sim.call('checkIn', PARTY);
    expect([l.checkIns.lookup(MEETUP).read(), l.checkIns.lookup(PARTY).read()]).toEqual([1n, 1n]);
  });
});

describe('cheating', () => {
  it('nobody else can invite or open events, even with their own organiser secret', async () => {
    const sim = await deploy();
    sim.privateState = createMemberPassPrivateState({ organiserSecret: randomSecret() });
    await expectRejects(() => sim.call('invite', randomSecret()), 'Only an organiser can do this');
    await expectRejects(() => sim.call('openEvent', MEETUP), 'Only an organiser can do this');
    expect(sim.ledger().invites.size()).toBe(0n);
  });

  it('a made up invite does not work', async () => {
    const sim = await deploy();
    sim.privateState = createMemberPassPrivateState({ inviteCode: randomSecret() });
    await expectRejects(() => sim.call('join'), 'This invite is not valid or was already used');
  });

  it('the public invite hash is not an invite', async () => {
    const sim = await deploy();
    const hash = pureCircuits.inviteHash(randomSecret());
    await sim.call('invite', hash);
    sim.privateState = createMemberPassPrivateState({ inviteCode: hash });
    await expectRejects(() => sim.call('join'), 'This invite is not valid or was already used');
  });

  it('one invite, one membership', async () => {
    const sim = await deploy();
    const person = await addMember(sim);
    sim.privateState = createMemberPassPrivateState({ inviteCode: person.inviteCode });
    await expectRejects(() => sim.call('join'), 'This invite is not valid or was already used');
  });

  it('one check in per event', async () => {
    const sim = await deploy();
    await open(sim);
    sim.privateState = await addMember(sim);
    await sim.call('checkIn', MEETUP);
    await expectRejects(() => sim.call('checkIn', MEETUP), 'You already checked in to this event');
    expect(sim.ledger().checkIns.lookup(MEETUP).read()).toBe(1n);
  });

  it('an event nobody opened, or opened twice', async () => {
    const sim = await deploy();
    await open(sim);
    await expectRejects(() => sim.call('openEvent', MEETUP), 'This event already exists');
    sim.privateState = await addMember(sim);
    await expectRejects(() => sim.call('checkIn', PARTY), 'There is no such event');
  });

  it('the same invite can not be added twice', async () => {
    const sim = await deploy();
    const hash = pureCircuits.inviteHash(randomSecret());
    await sim.call('invite', hash);
    await expectRejects(() => sim.call('invite', hash), 'This invite already exists');
  });

  // These two rewrite the cheater's own code, so only the contract can stop them.
  for (const [name, keepLeaf, reason] of [
    ["a stranger borrows a member's path", true, 'This path belongs to someone else'],
    ['a stranger forges a path with their own leaf', false, 'You are not a member'],
  ] as const) {
    it(name, async () => {
      let real: Uint8Array | undefined;
      const sim = await deploy({
        memberPath: (ctx, envelope) => {
          real ??= envelope;
          const [state, path] = witnesses.memberPath(ctx, real);
          return [state, keepLeaf ? path : { ...path, leaf: envelope }];
        },
      });
      await open(sim);
      sim.privateState = await addMember(sim);
      await sim.call('checkIn', MEETUP);
      sim.privateState = createMemberPassPrivateState();
      await expectRejects(() => sim.call('checkIn', MEETUP), reason);
      expect(sim.ledger().checkIns.lookup(MEETUP).read()).toBe(1n);
    });
  }
});

describe('removing a member', () => {
  const inviteOf = (p: MemberPassPrivateState) => pureCircuits.inviteHash(p.inviteCode!);
  const envelopeOf = (p: MemberPassPrivateState) => pureCircuits.envelopeFor(p.secret, p.randomness);

  for (const seat of [0, 1, 4]) {
    it(`takes out the person in seat ${seat} and nobody else`, async () => {
      const sim = await deploy();
      await open(sim);
      const people = [];
      for (let i = 0; i < 5; i++) people.push(await addMember(sim));
      await remove(sim, inviteOf(people[seat]!));
      people.push(await addMember(sim)); // someone new never gets the old seat's pass
      for (const [i, person] of people.entries()) {
        const stillIn = sim.ledger().members.findPathForLeaf(envelopeOf(person)) !== undefined;
        expect(stillIn, `person ${i}`).toBe(i !== seat);
        sim.privateState = person;
        if (i === seat) await expectRejects(() => sim.call('checkIn', MEETUP), 'You are not a member');
        else await sim.call('checkIn', MEETUP);
      }
      expect(sim.ledger().checkIns.lookup(MEETUP).read()).toBe(5n);
      expect(sim.ledger().seats.size()).toBe(5n);
    });
  }

  it('a proof path saved from before does not work any more', async () => {
    let saved: ReturnType<typeof witnesses.memberPath>[1] | undefined;
    const sim = await deploy({ memberPath: (ctx, envelope) => (saved ? [ctx.privateState, saved] : witnesses.memberPath(ctx, envelope)) });
    await open(sim);
    const person = await addMember(sim);
    await addMember(sim);
    const old = sim.ledger().members.findPathForLeaf(envelopeOf(person))!;
    await remove(sim, inviteOf(person));
    saved = old;
    sim.privateState = person;
    await expectRejects(() => sim.call('checkIn', MEETUP), 'You are not a member');
  });

  it('only the organiser can, and only someone who is in', async () => {
    const sim = await deploy();
    const person = await addMember(sim);
    sim.privateState = createMemberPassPrivateState({ organiserSecret: randomSecret() });
    await expectRejects(() => sim.call('remove', inviteOf(person)), 'Only an organiser can do this');
    sim.privateState = ORGANISER;
    await expectRejects(() => sim.call('remove', pureCircuits.inviteHash(randomSecret())), 'Nobody joined with this invite');
    await remove(sim, inviteOf(person));
    await expectRejects(() => sim.call('remove', inviteOf(person)), 'Nobody joined with this invite');
  });

  it("the organiser's own page can't take out the wrong person", async () => {
    let wrong: Uint8Array | undefined;
    const sim = await deploy({ memberPath: (ctx, envelope) => witnesses.memberPath(ctx, wrong ?? envelope) });
    const person = await addMember(sim);
    const other = await addMember(sim);
    wrong = envelopeOf(other);
    sim.privateState = ORGANISER;
    await sim.call('remove', inviteOf(person));
    sim.privateState = SECOND;
    await expectRejects(() => sim.call('remove', inviteOf(person)), 'This path belongs to someone else');
    expect(sim.ledger().seats.size()).toBe(2n);
  });

  it('a used invite can not be made again, or the first person could never be removed', async () => {
    const sim = await deploy();
    const person = await addMember(sim);
    sim.privateState = ORGANISER;
    await expectRejects(() => sim.call('invite', inviteOf(person)), 'Someone already joined with this invite');
  });
});

describe('privacy', () => {
  it('no secret ends up in public state', async () => {
    const sim = await deploy();
    await open(sim);
    const person = await addMember(sim);
    sim.privateState = person;
    const { ledger: l } = await sim.call('checkIn', MEETUP);
    expect(Object.keys(l).sort()).toEqual(['ballots', 'checkIns', 'events', 'invites', 'members', 'no', 'organisers', 'removals', 'sealedVotes', 'seats', 'swaps', 'usedPasses', 'votes', 'yes']);
    assertNotInPublicState(l, {
      secret: person.secret,
      randomness: person.randomness,
      inviteCode: person.inviteCode!,
      organiserSecret,
    });
  });

  it('one member leaves a different stamp at each event', async () => {
    const sim = await deploy();
    await open(sim);
    await open(sim, PARTY);
    sim.privateState = await addMember(sim);
    await sim.call('checkIn', MEETUP);
    const { ledger: l } = await sim.call('checkIn', PARTY);
    expect(new Set([...l.usedPasses].map((s) => Buffer.from(s).toString('hex'))).size).toBe(2);
  });
});
