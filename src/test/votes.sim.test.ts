// Secret votes: every rule, every way we could think of to cheat, and what the public can see.
import { ecAdd, ecMul, ecMulGenerator, type JubjubPoint } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { expectRejects } from '@midnightntwrk/mnkit-sim';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anyBox, BOXES, findTotal } from '../../contract/count.js';
import { pureCircuits } from '../../contract/managed/member-pass/contract/index.js';
import { createMemberPassPrivateState, CURVE_ORDER, randomScalar, randomSecret, witnesses } from '../../contract/witnesses.js';
import { boss, group, inviteOf, keyOf, name, type Lies } from './group.js';

const PIZZA = name('Pizza?'), PARK = name('Move to the park?');
const NOW = 1_800_000_000, CLOSES = BigInt(NOW + 3600);
const clock = (seconds: number | bigint) => vi.setSystemTime(Number(seconds) * 1000);
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); clock(NOW); });
afterEach(() => { vi.useRealTimers(); });

type World = Awaited<ReturnType<typeof group>>;
async function start(members = 3, lies: Lies = {}) {
  const g = await group(members, { lies });
  await g.allReady();
  await g.openVote(PIZZA, CLOSES);
  return g;
}
/** A vote needs three people before anybody can count it. */
const others = async (g: World, id = PIZZA, from = 1) => { for (const p of g.people.slice(from)) await g.by(p, 'cast', id, false, anyBox()); };
const sealed = (g: World, id = PIZZA) => g.read().sealedVotes.lookup(id).read();
const result = (g: World, id = PIZZA) => (g.read().results.member(id) ? g.read().results.lookup(id) : undefined);

describe('a vote', () => {
  for (const seats of [[0, 1], [1, 2], [2, 0], [1, 0], [2, 1], [0, 2]]) {
    it(`organisers ${seats} open the total together, whichever box people used`, async () => {
      const g = await start(5);
      const answers = [true, false, true, true, false], used = [0n, 15n, 7n, 7n, 0n];
      for (const [i, p] of g.people.entries()) await g.by(p, 'cast', PIZZA, answers[i], used[i]);
      expect([sealed(g), result(g)]).toEqual([5n, undefined]);
      clock(CLOSES);
      await g.countVote(PIZZA, seats);
      expect([sealed(g), result(g)]).toEqual([5n, 3n]);
      const l = g.read(); // the sealed votes are gone, the question and the numbers stay
      expect([l.boxes.size(), l.voted.size(), l.parts.size(), l.votes.size()]).toEqual([0n, 0n, 0n, 1n]);
    });
  }

  it.each([[3, 3], [3, 0], [4, 1]])('works with %i votes and %i yes', async (all, yes) => {
    const g = await start(all);
    for (const [i, p] of g.people.entries()) await g.by(p, 'cast', PIZZA, i < yes, anyBox());
    clock(CLOSES);
    await g.countVote(PIZZA);
    expect(result(g)).toBe(BigInt(yes));
  });

  it('adds up a bigger crowd, several in each box', async () => {
    const g = await start(24), says = (i: number) => i % 3 !== 0;
    for (const [i, p] of g.people.entries()) await g.by(p, 'cast', PIZZA, says(i), BigInt(i % 5));
    clock(CLOSES);
    await g.countVote(PIZZA, [2, 1]);
    expect([sealed(g), result(g)]).toEqual([24n, 16n]);
  });
  it.each([0, 1, 2])('with only %i votes it stays sealed, and no organiser can even give a part', async (n) => {
    const g = await start(2);
    for (const p of g.people.slice(0, n)) await g.by(p, 'cast', PIZZA, true, anyBox());
    clock(CLOSES + 999_999n);
    for (const seat of [0, 1, 2]) await expectRejects(() => g.by(g.bosses[seat]!, 'helpCount', PIZZA, BigInt(seat), BigInt(n)), 'Too few people voted');
    expect([g.read().parts.size(), result(g), sealed(g)]).toEqual([0n, undefined, BigInt(n)]);
  });

  it('two votes do not get in each other\'s way', async () => {
    const g = await start();
    await g.openVote(PARK, CLOSES);
    await g.by(g.people[0]!, 'cast', PIZZA, true, 3n);
    await g.by(g.people[0]!, 'cast', PARK, false, 3n);
    await others(g);
    await others(g, PARK);
    clock(CLOSES);
    await g.countVote(PARK);
    expect([result(g, PIZZA), result(g, PARK)]).toEqual([undefined, 0n]);
    await g.countVote(PIZZA, [1, 2]);
    expect([result(g, PIZZA), result(g, PARK)]).toEqual([1n, 0n]);
  });

  it('is open until the very last second, and can be counted from the next one on', async () => {
    const g = await start();
    await others(g);
    clock(CLOSES - 1n);
    await expectRejects(() => g.by(g.bosses[0], 'helpCount', PIZZA, 0n, 0n), 'Voting is still open');
    await g.by(g.people[0]!, 'cast', PIZZA, true, 0n);
    clock(CLOSES);
    await expectRejects(() => g.by(g.people[0]!, 'cast', PIZZA, true, 0n), 'Voting is over');
    await g.countVote(PIZZA);
    expect(result(g)).toBe(1n);
  });

  it('someone removed after voting still counts, and so do organisers replaced after it opened', async () => {
    const g = await start();
    await g.by(g.people[0]!, 'cast', PIZZA, true, 0n);
    await others(g);
    const [a, b, c] = g.bosses, fresh = boss();
    for (const o of [a, b]) await g.ask(o, 'remove', inviteOf(g.people[0]!));
    for (const o of [a, b]) await g.ask(o, 'swapOrganiser', keyOf(c), keyOf(fresh));
    clock(CLOSES);
    await expectRejects(() => g.by(fresh, 'helpCount', PIZZA, 2n, 0n), 'Only an organiser from when this vote was opened');
    await g.countVote(PIZZA, [0, 2]);
    expect(result(g)).toBe(1n);
  });

  it('an organiser who moved to a new secret can count votes from before', async () => {
    const g = await start();
    await others(g);
    const [a, b] = g.bosses, next = randomSecret(), moved = { ...a, nextOrganiserSecret: next };
    await g.by(g.people[0]!, 'cast', PIZZA, true, 0n);
    for (const o of [a, b]) await g.ask(o, 'swapOrganiser', keyOf(a), pureCircuits.organiserKey(next));
    clock(CLOSES);
    // Only with the vote's link from back then. An old secret can be the stolen one, so by itself it counts nothing.
    await expectRejects(() => g.by(moved, 'helpCount', PIZZA, 0n, 0n), 'Only an organiser from when this vote was opened can do this');
    await g.by({ ...moved, voteSecrets: { [Buffer.from(PIZZA).toString('hex')]: a.organiserSecret! } }, 'helpCount', PIZZA, 0n, 0n);
    await g.help(PIZZA, 1);
    expect(result(g)).toBe(1n);
  });
});

describe('cheating in a vote', () => {
  it('nobody votes twice, not with the other answer and not in another box', async () => {
    const g = await start();
    await g.by(g.people[0]!, 'cast', PIZZA, true, 0n);
    for (const answer of [true, false]) for (const box of [0n, 1n]) await expectRejects(() => g.by(g.people[0]!, 'cast', PIZZA, answer, box), 'You already voted');
    expect(sealed(g)).toBe(1n);
  });
  it('strangers and removed members can not vote, not with somebody else\'s path either', async () => {
    let borrowed: Uint8Array | undefined;
    const g = await start(2, { memberPath: (ctx, envelope) => witnesses.memberPath(ctx, borrowed ?? envelope) });
    const [a, b] = g.people, stranger = createMemberPassPrivateState();
    await expectRejects(() => g.by(stranger, 'cast', PIZZA, true, 0n), 'You are not a member');
    borrowed = pureCircuits.envelopeFor(a!.secret, a!.randomness);
    await expectRejects(() => g.by(stranger, 'cast', PIZZA, true, 0n), 'This path belongs to someone else');
    borrowed = undefined;
    for (const o of g.bosses.slice(0, 2)) await g.ask(o, 'remove', inviteOf(b!));
    await expectRejects(() => g.by(b!, 'cast', PIZZA, true, 0n), 'You are not a member');
    expect(sealed(g)).toBe(0n);
  });
  it('one organiser alone can not finish, and one part does not count for two', async () => {
    const g = await start();
    await g.by(g.people[0]!, 'cast', PIZZA, true, 0n);
    await others(g);
    clock(CLOSES);
    for (const seat of [1n, 2n]) await expectRejects(() => g.by(g.bosses[0], 'helpCount', PIZZA, seat, 1n), 'Only an organiser from when this vote was opened');
    await g.by(g.bosses[0], 'helpCount', PIZZA, 0n, 1n); // the first one's number is ignored, right or wrong
    expect(result(g)).toBeUndefined();
    for (const yes of [0n, 1n]) await expectRejects(() => g.by(g.bosses[0], 'helpCount', PIZZA, 0n, yes), 'You already helped. Another organiser has to do it too');
    for (const seat of [1n, 2n]) await expectRejects(() => g.by(g.bosses[0], 'helpCount', PIZZA, seat, 1n), 'Only an organiser from when this vote was opened');
    expect(result(g)).toBeUndefined();
  });
  it('a wrong total is refused, whichever two say it', async () => {
    for (const [one, two] of [[0, 1], [2, 0], [1, 2]] as const) {
      const g = await start(3);
      for (const [i, p] of g.people.entries()) await g.by(p, 'cast', PIZZA, i < 2, BigInt(i));
      clock(CLOSES);
      await g.help(PIZZA, one);
      for (const wrong of [0n, 1n, 3n, 2n ** 64n - 1n]) await expectRejects(() => g.by(g.bosses[two], 'helpCount', PIZZA, BigInt(two), wrong), 'That is not the total');
      await g.help(PIZZA, two);
      expect(result(g)).toBe(2n);
      clock(NOW);
    }
  });
  it('the page finds no total when the numbers were tampered with', async () => {
    const g = await start();
    await g.by(g.people[0]!, 'cast', PIZZA, true, 0n);
    await others(g);
    clock(CLOSES);
    await g.help(PIZZA, 0);
    expect(() => findTotal(g.read(), PIZZA, 1, randomSecret())).toThrow('No total fits these votes');
  });
  it('once counted it stays that way', async () => {
    const g = await start();
    await others(g, PIZZA, 0);
    clock(CLOSES);
    await g.countVote(PIZZA);
    for (const seat of [0, 2]) await expectRejects(() => g.by(g.bosses[seat]!, 'helpCount', PIZZA, BigInt(seat), 0n), 'This vote is already counted');
    await expectRejects(() => g.openVote(PIZZA, CLOSES + 99n), 'This vote already exists');
  });
  it('a vote that would not be sealed is refused', async () => {
    let r = [0n, 0n, 0n];
    const g = await start(1, { voteRandomness: ({ privateState }) => [privateState, r] });
    for (r of [[0n, 5n, 6n], [5n, 0n, 6n], [5n, 6n, 0n]]) await expectRejects(() => g.by(g.people[0]!, 'cast', PIZZA, true, 0n), 'This vote would not be sealed');
  });
  it('an organiser who shows one secret and counts with another gets the key of the first', async () => {
    let reads = 9;
    const g = await start(0, { organiserSecret: ({ privateState }) => [privateState, reads++ === 0 || reads > 9 ? privateState.organiserSecret! : new Uint8Array(32)] });
    reads = 0;
    await g.by(g.bosses[0]!, 'getReady');
    const keys = [...g.read().ready].map(([, one]) => one.key), same = (a: { x: bigint }, b: { x: bigint }) => a.x === b.x;
    expect(keys.some((k) => same(k, pureCircuits.countingKey(new Uint8Array(32)))), 'a key everybody knows').toBe(false);
    expect(keys.some((k) => same(k, pureCircuits.countingKey(g.bosses[0]!.organiserSecret!)))).toBe(true);
  });
  it('a vote that uses the same randomness for two pairs is refused, one organiser could open it', async () => {
    let r = [0n, 0n, 0n];
    const g = await start(1, { voteRandomness: ({ privateState }) => [privateState, r] });
    for (r of [[5n, 5n, 6n], [6n, 5n, 5n], [5n, 6n, 5n], [5n, 5n, 5n]]) await expectRejects(() => g.by(g.people[0]!, 'cast', PIZZA, true, 0n), 'Every pair needs its own randomness');
  });
  it('there are 16 boxes and three organisers, not more', async () => {
    const g = await start();
    await expectRejects(() => g.by(g.people[0]!, 'cast', PIZZA, true, 16n), 'There are 16 boxes');
    clock(CLOSES);
    await expectRejects(() => g.by(g.bosses[2], 'helpCount', PIZZA, 3n, 0n), 'There are three organisers');
  });
  it('only an organiser opens votes, once, with an end that makes sense', async () => {
    const g = await start();
    const open = (who: typeof g.people[0], id: Uint8Array, ends: bigint) => () => g.by(who!, 'openVote', id, ends, g.KEYS);
    await expectRejects(open(boss(), PARK, CLOSES), 'Only an organiser can do this');
    await expectRejects(open(g.bosses[0], PIZZA, CLOSES + 99n), 'This vote already exists');
    await expectRejects(open(g.bosses[0], PARK, BigInt(NOW)), 'That end is in the past');
    await expectRejects(open(g.bosses[0], PARK, 1_000_000_000_000n), 'That end is too far away');
    await open(g.bosses[0], PARK, 999_999_999_999n)();
    expect(g.read().votes.lookup(PIZZA).ends).toBe(CLOSES);
  });
  it('a vote needs three different organisers who are all ready to count', async () => {
    const g = await group();
    const [a, b, c] = g.KEYS as [Uint8Array, Uint8Array, Uint8Array], open = (who: Uint8Array[]) => () => g.by(g.bosses[0], 'openVote', PIZZA, CLOSES, who);
    for (const o of g.bosses.slice(0, 2)) await g.by(o, 'getReady');
    await expectRejects(open([a, b, c]), 'All three organisers have to get ready to count first');
    await g.by(g.bosses[2], 'getReady');
    // two seats for one person would let them open every vote alone
    for (const who of [[a, a, b], [a, b, b], [a, b, a]]) await expectRejects(open(who), 'It takes three different organisers');
    await expectRejects(() => g.by(boss(), 'getReady'), 'Only an organiser can do this');
    await open([c, a, b])();
  });
  it('a replaced organiser is not ready any more, and the new one has to get ready first', async () => {
    const g = await group();
    await g.allReady();
    const [a, b, c] = g.bosses, fresh = boss();
    for (const o of [a, b]) await g.ask(o, 'swapOrganiser', keyOf(c), keyOf(fresh));
    const open = (last: typeof c) => () => g.by(a, 'openVote', PIZZA, CLOSES, [a, b, last].map(keyOf));
    for (const last of [c, fresh]) await expectRejects(open(last), 'All three organisers have to get ready to count first');
    await g.by(fresh, 'getReady');
    await open(fresh)();
  });
  it('there has to be such a vote', async () => {
    const g = await start();
    await expectRejects(() => g.by(g.people[0]!, 'cast', PARK, true, 0n), 'There is no such vote');
    await expectRejects(() => g.by(g.bosses[0], 'helpCount', PARK, 0n, 0n), 'There is no such vote');
  });
});

describe('what a vote gives away', () => {
  const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');
  /** The public half of the last call: every value in it, and its shape. */
  const shown = (g: World) => {
    const list = (g.sim.lastContext as any).callProofDataTrace.at(-1).publicTranscript;
    const values: string[] = [];
    const shape = JSON.stringify(list, (_k, v) => (v instanceof Uint8Array ? (values.push(hex(v)), 'bytes') : typeof v === 'bigint' ? String(v) : v));
    return { values, shape };
  };
  const same = (a: JubjubPoint, b: JubjubPoint) => a.x === b.x && a.y === b.y;
  const boxOf = (g: World, at = 0n) => g.read().boxes.lookup(PIZZA).lookup(at);

  it('a sealed yes and a sealed no look the same, and use the same number of steps', async () => {
    const g = await start(2);
    const seen = [];
    for (const [i, p] of g.people.entries()) { await g.by(p, 'cast', PIZZA, i === 0, 4n); seen.push(shown(g)); }
    // Lengths can differ by a byte: the runtime cuts zeros off the end of a number.
    const [yes, no] = seen.map((s) => s.values.length);
    expect([yes, seen[0]!.shape]).toEqual([no, seen[1]!.shape]);
  });

  /** Every way to add and subtract these points, up to twice each. True if one of them is the answer. */
  const opens = (sealed: JubjubPoint[], known: JubjubPoint[]) => {
    const zero = ecMulGenerator(0n), minus = (a: JubjubPoint) => ecMul(a, CURVE_ORDER - 1n);
    const times = (a: JubjubPoint) => [zero, a, ecAdd(a, a), minus(a), minus(ecAdd(a, a))];
    const all = (points: JubjubPoint[]) => points.map(times).reduce((sums, five) => sums.flatMap(([sum, n]) => five.map((x, i) => [ecAdd(sum, x), n + [0, 1, 2, -1, -2][i]!] as [JubjubPoint, number])), [[zero, 0]] as [JubjubPoint, number][]);
    const at = (a: JubjubPoint) => `${a.x},${a.y}`;
    // What is left after taking the locks off has to be the answer, as many times as we added it: yes is one, no is nothing.
    const locks = new Set(all(known).map(([sum]) => at(sum)));
    return all(sealed).some(([sum, n]) => n !== 0 && locks.has(at(ecAdd(sum, ecMulGenerator((CURVE_ORDER - BigInt(n)) % CURVE_ORDER)))));
  };

  it('one organiser learns nothing from a single vote, however they add and subtract, two learn the answer but not the person', async () => {
    const g = await start(1);
    await g.by(g.people[0]!, 'cast', PIZZA, true, 0n);
    const box = boxOf(g), { locks } = box;
    const partsOf = (o: typeof g.bosses[0]) => locks.map((l) => pureCircuits.partOf(o.organiserSecret!, l));
    expect(opens(box.without, locks), 'everyone').toBe(false);
    for (const [seat, o] of g.bosses.entries()) expect(opens(box.without, partsOf(o)), `organiser ${seat} alone`).toBe(false);
    // Two together can, at any time. The spec says so. It also shows that this search finds things.
    expect(opens(box.without, [...partsOf(g.bosses[0]), ...partsOf(g.bosses[1])]), 'two together').toBe(true);
  });

  it('after the first organiser helped, nobody but another organiser can work out the total', async () => {
    for (const seat of [0, 1, 2]) {
      const g = await start(3);
      for (const [i, p] of g.people.entries()) await g.by(p, 'cast', PIZZA, i === 0, 0n);
      clock(CLOSES);
      await g.help(PIZZA, seat);
      const { shares } = g.read().parts.lookup(PIZZA), box = boxOf(g);
      expect(opens(box.without, shares), 'everyone').toBe(false);
      const next = g.bosses[(seat + 1) % 3]!;
      expect(opens(box.without, [...shares, ...box.locks.map((l) => pureCircuits.partOf(next.organiserSecret!, l))]), 'the next organiser').toBe(true);
      clock(NOW);
    }
  });

  it('the same vote sent twice is sealed anew, so comparing two tries tells nothing', async () => {
    const g = await start(1), locks = [];
    for (const answer of [true, false, true]) {
      const before = (g.sim as any).state;
      await g.by(g.people[0]!, 'cast', PIZZA, answer, 0n);
      locks.push(...boxOf(g).locks.map((l) => l.x));
      (g.sim as any).state = before; // the first try never landed
    }
    expect(new Set(locks).size).toBe(9);
  });

  it('nothing secret is shown, and no link to the member', async () => {
    let r: bigint[] = [];
    const g = await start(3, { voteRandomness: ({ privateState }) => [privateState, r = [randomScalar(), randomScalar(), randomScalar()]] });
    const bytes = (n: bigint) => Uint8Array.from(Buffer.from(n.toString(16).padStart(64, '0'), 'hex'));
    const has = (values: string[], v: Uint8Array) => [v, Uint8Array.from(v).reverse()].some((x) => [0, 8, 16].some((at) => values.some((s) => s.includes(hex(x.slice(at, at + 16))))));
    const here = Uint8Array.from(Buffer.from(g.sim.address, 'hex'));
    const nothingIn = (where: string) => {
      const { values } = shown(g);
      for (const q of g.people) for (const [what, v] of Object.entries({ secret: q.secret, randomness: q.randomness, envelope: pureCircuits.envelopeFor(q.secret, q.randomness), invite: inviteOf(q) })) expect(has(values, v), `${what} in ${where}`).toBe(false);
      for (const o of g.bosses) expect(has(values, o.organiserSecret!), `an organiser secret in ${where}`).toBe(false);
      for (const one of r) expect(has(values, bytes(one)), `the randomness in ${where}`).toBe(false);
      return values;
    };
    for (const p of g.people) {
      await g.by(p, 'cast', PIZZA, true, 1n);
      expect(has(nothingIn('cast'), pureCircuits.ballotFor(p.secret, PIZZA, here)), 'the search has to find something').toBe(true);
    }
    clock(CLOSES);
    for (const seat of [0, 1]) { await g.help(PIZZA, seat); nothingIn('helpCount'); }
    await g.by(g.bosses[0], 'getReady');
    nothingIn('getReady');
  });

  it('marks of one person can not be matched up between votes, groups or with check ins', () => {
    const secret = randomSecret(), [here, there] = [randomSecret(), randomSecret()];
    const marks = [
      pureCircuits.ballotFor(secret, PIZZA, here), pureCircuits.ballotFor(secret, PARK, here), pureCircuits.ballotFor(secret, PIZZA, there), pureCircuits.stampFor(secret, PIZZA, here), pureCircuits.stampFor(secret, PIZZA, there),
    ].map(hex);
    expect(new Set(marks).size).toBe(marks.length);
  });

  it('people spread over all the boxes', () => {
    const used = new Set(Array.from({ length: 2000 }, anyBox));
    expect([used.size, [...used].every((b) => b >= 0n && b < BigInt(BOXES))]).toEqual([BOXES, true]);
  });
});
