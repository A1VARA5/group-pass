// Someone who cheats edits their own app first. So here every check in the app is taken out,
// and the compiled circuit has to be the one that says no. Idea learned from sealed-count-proof by Beo Halfhand.
import { readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pureCircuits, type Contract } from '../../contract/managed/member-pass/contract/index.js';
import { createMemberPassPrivateState, witnesses } from '../../contract/witnesses.js';
import { boss, group, inviteOf, keyOf, name } from './group.js';

const PIZZA = name('Pizza?'), MEETUP = name('Meetup');
const NOW = 1_800_000_000, CLOSES = BigInt(NOW + 3600);
const clock = (seconds: number | bigint) => vi.setSystemTime(Number(seconds) * 1000);
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); clock(NOW); });
afterEach(() => { vi.useRealTimers(); });

const folder = new URL('../../contract/managed/member-pass/contract/', import.meta.url);
const honest = readFileSync(new URL('index.js', folder), 'utf8');
const without = honest.replaceAll('__compactRuntime.assert(', 'noCheck(');
if (without === honest) throw new Error('No checks found to take out, the compiler writes them differently now');
writeFileSync(new URL('cheat.js', folder), `const noCheck = () => {};\n${without}`);
const { Contract: Rules } = (await import(new URL('cheat.js', folder).href)) as { Contract: typeof Contract };

/** Their own path has to look right to their own app, or the cheat never gets as far as the circuit. */
let borrowed: Uint8Array | undefined, stolen: Uint8Array | undefined;
beforeEach(() => { borrowed = stolen = undefined; });
const start = async (members = 1) => {
  const g = await group(members, { Rules, lies: {
    memberPath: (ctx, envelope) => witnesses.memberPath(ctx, borrowed ?? envelope),
    countingSecret: (ctx, id, key) => (stolen ? [ctx.privateState, stolen] : witnesses.countingSecret(ctx, id, key)),
  } });
  await g.allReady();
  await g.openVote(PIZZA, CLOSES);
  await g.by(g.bosses[0], 'setEvent', MEETUP, true);
  return g;
};
const no = async (job: Promise<unknown>) => { await expect(job).rejects.toThrow('The circuit says no'); };

describe('an app with every check taken out', () => {
  it('still works for honest people, or the rest here would prove nothing', async () => {
    const g = await start(3);
    for (const p of g.people) { await g.by(p, 'checkIn', MEETUP); await g.by(p, 'cast', PIZZA, true, 0n); }
    clock(CLOSES);
    await g.countVote(PIZZA);
    expect(g.read().results.lookup(PIZZA)).toBe(3n);
  });
  it('can not vote or check in twice', async () => {
    const g = await start();
    const [p] = g.people;
    await g.by(p!, 'cast', PIZZA, true, 0n);
    await g.by(p!, 'checkIn', MEETUP);
    await no(g.by(p!, 'cast', PIZZA, true, 1n));
    await no(g.by(p!, 'checkIn', MEETUP));
  });
  it('can not get in with somebody else\'s path', async () => {
    const g = await start();
    const [p] = g.people, stranger = createMemberPassPrivateState();
    borrowed = pureCircuits.envelopeFor(p!.secret, p!.randomness);
    await no(g.by(stranger, 'cast', PIZZA, true, 0n));
    await no(g.by(stranger, 'checkIn', MEETUP));
  });
  it('can not vote late or count early', async () => {
    const g = await start();
    await no(g.by(g.bosses[0], 'helpCount', PIZZA, 0n, 0n));
    clock(CLOSES);
    await no(g.by(g.people[0]!, 'cast', PIZZA, true, 0n));
  });
  it('can not give a made up part or a made up total', async () => {
    const g = await start(3);
    for (const [i, p] of g.people.entries()) await g.by(p, 'cast', PIZZA, i === 0, 0n);
    clock(CLOSES);
    stolen = g.bosses[0].organiserSecret;
    await no(g.by(g.bosses[0], 'helpCount', PIZZA, 1n, 0n)); // my part in somebody else's name
    stolen = undefined;
    await g.help(PIZZA, 0);
    await no(g.by(g.bosses[0], 'helpCount', PIZZA, 0n, 1n)); // both parts from one organiser
    for (const wrong of [0n, 2n]) await no(g.by(g.bosses[1], 'helpCount', PIZZA, 1n, wrong));
    await g.help(PIZZA, 1);
  });
  it('can not count two people, that would show what they said', async () => {
    const g = await start(2);
    for (const p of g.people) await g.by(p, 'cast', PIZZA, true, 0n);
    clock(CLOSES);
    await no(g.by(g.bosses[0], 'helpCount', PIZZA, 0n, 0n));
  });
  it('can not act as an organiser, or be two of them', async () => {
    const g = await start();
    const [a, b, c] = g.bosses, friend = boss();
    for (const [circuit, ...args] of [['invite', name('x'), CLOSES], ['setEvent', name('x'), true], ['setEvent', MEETUP, false], ['getReady'], ['openVote', name('x'), CLOSES, g.KEYS]] as [string, ...unknown[]][]) await no(g.by(friend, circuit, ...args));
    await no(g.ask(friend, 'remove', inviteOf(g.people[0]!)));
    await no(g.by(a, 'openVote', name('x'), CLOSES, [keyOf(a), keyOf(a), keyOf(b)]));
    await g.ask(a, 'swapOrganiser', keyOf(c), keyOf(friend));
    await no(g.ask(a, 'swapOrganiser', keyOf(c), keyOf(friend)));
    await g.ask(a, 'remove', inviteOf(g.people[0]!));
    await no(g.ask(a, 'remove', inviteOf(g.people[0]!)));
    await g.ask(a, 'invite', name('x'));
    await no(g.ask(a, 'invite', name('x')));
  });
  it('can not join with a made up invite', async () => {
    const g = await start();
    await no(g.by(createMemberPassPrivateState({ inviteCode: name('guess') }), 'join'));
  });
});
