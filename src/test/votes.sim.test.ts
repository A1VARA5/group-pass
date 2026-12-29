// Secret votes: every rule, every way we could think of to cheat, and what the public can see.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sim, expectRejects } from '@midnightntwrk/mnkit-sim';
import { Contract, ledger, pureCircuits } from '../../contract/managed/member-pass/contract/index.js';
import { createMemberPassPrivateState, randomSecret, witnesses, type MemberPassPrivateState } from '../../contract/witnesses.js';

const name = (s: string) => new TextEncoder().encode(s.padEnd(32, '\0'));
const PIZZA = name('Pizza?'), PARK = name('Move to the park?');
const NOW = 1_800_000_000, CLOSES = BigInt(NOW + 3600), COUNTED = CLOSES + 172_800n;
const organiserSecret = randomSecret();
const ORGANISER = createMemberPassPrivateState({ organiserSecret }), SECOND = createMemberPassPrivateState({ organiserSecret: randomSecret() });
const KEYS = [organiserSecret, SECOND.organiserSecret!, randomSecret()].map((s) => pureCircuits.organiserKey(s));
const clock = (seconds: number | bigint) => vi.setSystemTime(Number(seconds) * 1000);
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); clock(NOW); });
afterEach(() => { vi.useRealTimers(); });

const deploy = (changed: Partial<typeof witnesses> = {}) =>
  Sim.deploy({
    contract: new Contract({ ...witnesses, ...changed }), ledger, coinPublicKey: '01'.repeat(32),
    privateState: ORGANISER as MemberPassPrivateState, args: [KEYS],
  });
type World = Awaited<ReturnType<typeof deploy>>;
const instance = (sim: World) => Uint8Array.from(Buffer.from(sim.address, 'hex'));

async function addMember(sim: World): Promise<MemberPassPrivateState> {
  const person = createMemberPassPrivateState({ inviteCode: randomSecret() });
  sim.privateState = ORGANISER;
  await sim.call('invite', pureCircuits.inviteHash(person.inviteCode!));
  sim.privateState = person;
  await sim.call('join');
  return person;
}
async function start(changed: Partial<typeof witnesses> = {}, people = 1) {
  const sim = await deploy(changed);
  const members = [];
  for (let i = 0; i < people; i++) members.push(await addMember(sim));
  sim.privateState = ORGANISER;
  await sim.call('openVote', PIZZA, CLOSES);
  return { sim, members };
}
const by = (sim: World, who: MemberPassPrivateState) => { sim.privateState = who; return sim; };
const score = (sim: World, id = PIZZA) => {
  const l = sim.ledger();
  return { sealed: l.sealedVotes.lookup(id).read(), yes: l.yes.lookup(id).read(), no: l.no.lookup(id).read() };
};

describe('a vote', () => {
  it('stays sealed while it runs, then adds up', async () => {
    const { sim, members: [a, b, c] } = await start({}, 3);
    await by(sim, a!).call('cast', PIZZA, true);
    await by(sim, b!).call('cast', PIZZA, false);
    await by(sim, c!).call('cast', PIZZA, true);
    expect(score(sim)).toEqual({ sealed: 3n, yes: 0n, no: 0n });
    clock(CLOSES);
    await by(sim, a!).call('count', PIZZA, true);
    await by(sim, b!).call('count', PIZZA, false);
    expect(score(sim)).toEqual({ sealed: 3n, yes: 1n, no: 1n }); // one person has not come back yet, and that shows
    await by(sim, c!).call('count', PIZZA, true);
    expect(score(sim)).toEqual({ sealed: 3n, yes: 2n, no: 1n });
  });

  it('two votes do not get in each other\'s way', async () => {
    const { sim, members: [a] } = await start();
    await by(sim, ORGANISER).call('openVote', PARK, CLOSES);
    await by(sim, a!).call('cast', PIZZA, true);
    await by(sim, a!).call('cast', PARK, false);
    clock(CLOSES);
    await by(sim, a!).call('count', PARK, false);
    expect([score(sim, PIZZA), score(sim, PARK)]).toEqual([{ sealed: 1n, yes: 0n, no: 0n }, { sealed: 1n, yes: 0n, no: 1n }]);
  });

  it('is open until the very last second, and can be counted until the very last second', async () => {
    const { sim, members: [a] } = await start();
    clock(CLOSES - 1n);
    await by(sim, a!).call('cast', PIZZA, true);
    clock(COUNTED - 1n);
    await by(sim, a!).call('count', PIZZA, true);
    expect(score(sim).yes).toBe(1n);
  });

  it('someone removed after voting still has their vote counted', async () => {
    const { sim, members: [a] } = await start();
    await by(sim, a!).call('cast', PIZZA, true);
    for (const o of [ORGANISER, SECOND]) await by(sim, o).call('remove', pureCircuits.inviteHash(a!.inviteCode!));
    clock(CLOSES);
    await by(sim, a!).call('count', PIZZA, true);
    expect(score(sim).yes).toBe(1n);
  });
});

describe('cheating in a vote', () => {
  it('nobody votes twice, not even with the other answer', async () => {
    const { sim, members: [a] } = await start();
    await by(sim, a!).call('cast', PIZZA, true);
    for (const answer of [true, false]) await expectRejects(() => by(sim, a!).call('cast', PIZZA, answer), 'You already voted');
    expect(score(sim).sealed).toBe(1n);
  });
  it('nobody is counted twice', async () => {
    const { sim, members: [a] } = await start();
    await by(sim, a!).call('cast', PIZZA, true);
    clock(CLOSES);
    await by(sim, a!).call('count', PIZZA, true);
    await expectRejects(() => by(sim, a!).call('count', PIZZA, true), 'There is no vote of yours to count');
    expect(score(sim).yes).toBe(1n);
  });
  it('nobody changes their answer after the end', async () => {
    const { sim, members: [a, b] } = await start({}, 2);
    await by(sim, a!).call('cast', PIZZA, true);
    await by(sim, b!).call('cast', PIZZA, false);
    clock(CLOSES);
    await expectRejects(() => by(sim, a!).call('count', PIZZA, false), 'not what you voted');
    await expectRejects(() => by(sim, b!).call('count', PIZZA, true), 'not what you voted');
  });
  it('no late votes, and no early counting', async () => {
    const { sim, members: [a, b] } = await start({}, 2);
    await by(sim, a!).call('cast', PIZZA, true);
    clock(CLOSES - 1n);
    await expectRejects(() => by(sim, a!).call('count', PIZZA, true), 'Voting is still open');
    clock(CLOSES);
    await expectRejects(() => by(sim, b!).call('cast', PIZZA, true), 'Voting is over');
    clock(COUNTED);
    await expectRejects(() => by(sim, a!).call('count', PIZZA, true), 'Counting is over');
  });
  it('strangers and removed members can not vote, not with somebody else\'s path either', async () => {
    let borrowed: Uint8Array | undefined;
    const { sim, members: [a, b] } = await start({ memberPath: (ctx, envelope) => witnesses.memberPath(ctx, borrowed ?? envelope) }, 2);
    const stranger = createMemberPassPrivateState();
    await expectRejects(() => by(sim, stranger).call('cast', PIZZA, true), 'You are not a member');
    borrowed = pureCircuits.envelopeFor(a!.secret, a!.randomness);
    await expectRejects(() => by(sim, stranger).call('cast', PIZZA, true), 'This path belongs to someone else');
    borrowed = undefined;
    for (const o of [ORGANISER, SECOND]) await by(sim, o).call('remove', pureCircuits.inviteHash(b!.inviteCode!));
    await expectRejects(() => by(sim, b!).call('cast', PIZZA, true), 'You are not a member');
    clock(CLOSES);
    await expectRejects(() => by(sim, stranger).call('count', PIZZA, true), 'There is no vote of yours to count');
    expect(score(sim)).toEqual({ sealed: 0n, yes: 0n, no: 0n });
  });
  it('only the organiser opens votes, once, with an end that makes sense', async () => {
    const { sim, members: [a] } = await start();
    await expectRejects(() => by(sim, { ...a!, organiserSecret: randomSecret() }).call('openVote', PARK, CLOSES), 'Only an organiser can do this');
    by(sim, ORGANISER);
    await expectRejects(() => sim.call('openVote', PIZZA, CLOSES + 99n), 'This vote already exists');
    await expectRejects(() => sim.call('openVote', PARK, BigInt(NOW)), 'That end is in the past');
    await expectRejects(() => sim.call('openVote', PARK, 1_000_000_000_000n), 'That end is too far away');
    await sim.call('openVote', PARK, 999_999_999_999n);
    expect(sim.ledger().votes.lookup(PIZZA)).toBe(CLOSES);
  });
  it('there has to be such a vote', async () => {
    const { sim, members: [a] } = await start();
    await expectRejects(() => by(sim, a!).call('cast', PARK, true), 'There is no such vote');
    await expectRejects(() => by(sim, a!).call('count', PARK, true), 'There is no such vote');
  });
});

describe('what a vote gives away', () => {
  const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');
  /** The public half of the last call: every value in it, and its shape. */
  const shown = (sim: World) => {
    const list = (sim.lastContext as any).callProofDataTrace.at(-1).publicTranscript;
    const values: string[] = [];
    const shape = JSON.stringify(list, (_k, v) => (v instanceof Uint8Array ? (values.push(hex(v)), 'bytes') : typeof v === 'bigint' ? String(v) : v));
    return { values, shape };
  };

  it('a sealed yes and a sealed no differ in the seal and nothing else', async () => {
    const seen = [];
    const person = createMemberPassPrivateState({ inviteCode: randomSecret() });
    let address = '';
    for (const answer of [true, false]) {
      const sim = await deploy();
      if (address) (sim as any).address = address; else address = sim.address;
      await by(sim, ORGANISER).call('invite', pureCircuits.inviteHash(person.inviteCode!));
      await by(sim, person).call('join');
      await by(sim, ORGANISER).call('openVote', PIZZA, CLOSES);
      await by(sim, person).call('cast', PIZZA, answer);
      const salt = pureCircuits.saltFor(person.secret, PIZZA, instance(sim));
      seen.push({ ...shown(sim), seal: hex(pureCircuits.sealFor(answer, salt)) });
    }
    const [yes, no] = seen as [typeof seen[0], typeof seen[0]];
    expect(yes!.shape).toBe(no!.shape);
    const different = yes!.values.flatMap((v, i) => (v === no!.values[i] ? [] : [[v, no!.values[i]]]));
    expect(different).toEqual([[yes!.seal, no!.seal]]);
  });

  it('nothing secret, no link to the member, and no way to test a guess', async () => {
    const { sim, members } = await start({}, 2);
    const secrets = (p: MemberPassPrivateState) => ({
      secret: p.secret, randomness: p.randomness, salt: pureCircuits.saltFor(p.secret, PIZZA, instance(sim)),
      envelope: pureCircuits.envelopeFor(p.secret, p.randomness), invite: pureCircuits.inviteHash(p.inviteCode!),
    });
    const has = (values: string[], v: Uint8Array) => [v, Uint8Array.from(v).reverse()].some((x) => [0, 8, 16].some((at) => values.some((s) => s.includes(hex(x.slice(at, at + 16))))));
    for (const p of members) {
      await by(sim, p).call('cast', PIZZA, true);
      const { values } = shown(sim);
      expect(has(values, pureCircuits.ballotFor(p.secret, PIZZA, instance(sim))), 'the search has to find something').toBe(true);
      for (const q of members) for (const [what, v] of Object.entries(secrets(q))) expect(has(values, v), `${what} in cast`).toBe(false);
    }
    clock(CLOSES);
    for (const p of members) {
      await by(sim, p).call('count', PIZZA, true);
      for (const q of members) for (const [what, v] of Object.entries(secrets(q))) expect(has(shown(sim).values, v), `${what} in count`).toBe(false);
    }
  });

  it('ballots of one person can not be matched up between votes, groups or with check ins', () => {
    const secret = randomSecret(), [here, there] = [randomSecret(), randomSecret()];
    const marks = [
      pureCircuits.ballotFor(secret, PIZZA, here), pureCircuits.ballotFor(secret, PARK, here), pureCircuits.ballotFor(secret, PIZZA, there),
      pureCircuits.saltFor(secret, PIZZA, here), pureCircuits.saltFor(secret, PARK, here), pureCircuits.saltFor(secret, PIZZA, there), pureCircuits.stampFor(secret, PIZZA),
    ].map(hex);
    expect(new Set(marks).size).toBe(marks.length);
  });
});
