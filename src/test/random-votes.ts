// Random play with votes, counting, organiser swaps, removals and time, against a simple model of the rules.
// Every call that goes through is also checked against the compiled circuit.
// The games are split over two files, random-votes-1 and -2, so they run at the same time.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { findTotal } from '../../contract/count.js';
import { createMemberPassPrivateState, randomSecret } from '../../contract/witnesses.js';
import { boss, group, inviteOf, keyOf, name, type Person } from './group.js';

const QUESTIONS = ['Pizza?', 'Park?', 'Quiz?', 'Beach?'].map(name);
const NOW = 1_800_000_000, WAIT = 400;
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW * 1000); });
afterEach(() => { vi.useRealTimers(); });

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

type Vote = { end: number; seats: number[]; ballots: Map<number, boolean>; helped?: number; yes?: number };
type Move = [name: string, who: Person, args: unknown[], no: string, then: () => void];

/** Plays one game per seed, then checks that between them every kind of move both worked and was refused. */
export function play(seeds: number[]): void {
  const worked = new Set<string>(), refused = new Set<string>();
  it.each(seeds)('game %i', async (seed) => {
    let now = NOW;
    const roll = random(seed), below = (n: number) => Math.floor(roll() * n);
    const g = await group(4);
    const bosses = [...g.bosses, boss(), boss()], crowd = [...g.people, createMemberPassPrivateState({ inviteCode: randomSecret() })]; // the last of each starts outside
    const inCharge = new Set([0, 1, 2]), ready = new Set<number>(), members = new Set([0, 1, 2, 3]);
    const swaps = new Map<string, [number, number]>(), asked = new Map<number, [number, number]>(), votes = new Map<number, Vote>();
    const waiting = (r?: [number, number]) => r !== undefined && inCharge.has(r[0]) && now < r[1]; // replaced since, or too late, doesn't count
    for (let move = 0; move < 110; move++) {
      if (roll() < 0.3) { now += 10 + below(40); vi.setSystemTime(now * 1000); }
      // getting ready comes up often at first, or nothing would ever be voted on
      const often = move < 12 ? ['getReady'] : ['getReady', 'getReady', 'openVote', 'openVote', 'cast', 'cast', 'cast', 'cast', 'cast', 'cast', 'cast', 'helpCount', 'helpCount', 'helpCount', 'helpCount', 'swapOrganiser', 'swapOrganiser', 'remove'];
      const what = often[below(often.length)]!;
      // mostly aim at a vote where the move could work, or hardly any vote would get its three people
      const fits = [...votes].filter(([, x]) => (what === 'cast' ? now < x.end : what === 'helpCount' && now >= x.end && x.yes === undefined && x.ballots.size >= 3)).map(([i]) => i);
      const w = below(5), p = below(5), q = fits.length && roll() < 0.8 ? fits[below(fits.length)]! : below(4), l = below(5), c = below(5), seat = below(3), answer = roll() < 0.5;
      const id = QUESTIONS[q]!, v = votes.get(q), swap = `${l}>${c}`, close = now + 100 + below(100), until = now + WAIT;
      const notBoss = inCharge.has(w) ? '' : 'Only an organiser', three = [...inCharge], total = v ? [...v.ballots.values()].filter(Boolean).length : 0;
      const said = roll() < 0.8 ? total : total + 1;
      const helper = v && roll() < 0.8 ? v.seats[seat]! : w;
      // why it is refused: '' means it works, '?' means their own app may stop it first
      const make: Record<string, () => Move> = {
        getReady: () => ['getReady', bosses[w]!, [], notBoss, () => ready.add(w)],
        openVote: () => ['openVote', bosses[w]!, [id, BigInt(close), three.map((i) => keyOf(bosses[i]!))], notBoss || (v ? 'already exists' : three.some((i) => !ready.has(i)) ? 'get ready' : ''),
          () => votes.set(q, { end: close, seats: three, ballots: new Map() })],
        cast: () => ['cast', crowd[p]!, [id, answer, BigInt(below(16))], !v ? 'no such vote' : now >= v.end ? 'Voting is over' : !members.has(p) ? '?' : v.ballots.has(p) ? 'already voted' : '', () => v!.ballots.set(p, answer)],
        helpCount: () => ['helpCount', bosses[helper]!, [id, BigInt(seat), BigInt(said)], !v ? 'no such vote' : now < v.end ? 'still open' : v.yes !== undefined ? 'already counted' : v.ballots.size < 3 ? 'Too few' : v.seats[seat] !== helper ? 'from when this vote was opened' : v.helped === seat ? 'You already helped' : v.helped !== undefined && said !== total ? 'not the total' : '',
          () => { if (v!.helped === undefined) v!.helped = seat; else v!.yes = total; }],
        swapOrganiser: () => ['swapOrganiser', bosses[w]!, [keyOf(bosses[l]!), keyOf(bosses[c]!), BigInt(until)], notBoss || (!inCharge.has(l) ? 'not an organiser' : inCharge.has(c) ? 'already an organiser' : waiting(swaps.get(swap)) && swaps.get(swap)![0] === w ? 'already asked' : ''),
          () => { if (waiting(swaps.get(swap))) { swaps.delete(swap); inCharge.delete(l); ready.delete(l); inCharge.add(c); } else swaps.set(swap, [w, until]); }],
        remove: () => ['remove', bosses[w]!, [inviteOf(crowd[p]!), BigInt(until)], notBoss || (!members.has(p) ? 'Nobody joined' : waiting(asked.get(p)) && asked.get(p)![0] === w ? 'already asked' : ''),
          () => { if (waiting(asked.get(p))) { asked.delete(p); members.delete(p); } else asked.set(p, [w, until]); }],
      };
      const [, who, args, no, then] = make[what]!();
      const before = String((g.sim as any).state);
      if (what === 'helpCount' && no === '') expect(findTotal(g.read(), id, seat, bosses[helper]!.organiserSecret!)).toBe(v!.helped === undefined ? undefined : BigInt(total)); // the page finds the same number
      const heard: string = await g.by(who, what, ...args).then(() => '', (e: Error) => e.message || 'refused');
      if (no) {
        expect(heard, `move ${move} ${what}`).not.toBe('');
        if (no !== '?') expect(heard, `move ${move} ${what}`).toContain(no);
        expect(String((g.sim as any).state)).toBe(before);
        refused.add(what);
      } else {
        expect(heard, `move ${move} ${what}`).toBe('');
        then();
        worked.add(what);
      }
      const s = g.read(), counted = [...votes.values()].filter((x) => x.yes !== undefined).length, halfway = [...votes.values()].filter((x) => x.yes === undefined && x.helped !== undefined).length;
      expect([s.organisers.size(), s.ready.size(), s.swaps.size(), s.removals.size(), s.seats.size(), s.votes.size(), s.results.size(), s.boxes.size(), s.voted.size(), s.parts.size()])
        .toEqual([3, ready.size, swaps.size, asked.size, members.size, votes.size, counted, votes.size - counted, votes.size - counted, halfway].map(BigInt));
      for (const [i, b] of bosses.entries()) expect([s.organisers.member(keyOf(b)), s.ready.member(keyOf(b))], `organiser ${i}`).toEqual([inCharge.has(i), ready.has(i)]);
      for (const [i, x] of votes) expect([s.sealedVotes.lookup(QUESTIONS[i]!).read(), s.results.member(QUESTIONS[i]!) ? s.results.lookup(QUESTIONS[i]!) : undefined]).toEqual([BigInt(x.ballots.size), x.yes === undefined ? undefined : BigInt(x.yes)]);
    }
  });

  it('in those games every kind of move both worked and was refused', () => {
    expect([[...worked].sort(), [...refused].sort()]).toEqual(Array(2).fill(['cast', 'getReady', 'helpCount', 'openVote', 'remove', 'swapOrganiser']));
  });
}
