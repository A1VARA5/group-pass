// What a transaction shows, what a refusal leaves behind, and random play against a simple model of the rules.
// Ideas learned from understory, cleave, silent-alarm and stock-and-foil. The code is ours.
import { describe, expect, it } from 'vitest';
import { Sim } from '@midnightntwrk/mnkit-sim';
import { Contract, ledger, pureCircuits } from '../../contract/managed/member-pass/contract/index.js';
import { askUntil } from '../../contract/count.js';
import { createMemberPassPrivateState, randomSecret, witnesses, type MemberPassPrivateState } from '../../contract/witnesses.js';

const event = (name: string) => new TextEncoder().encode(name.padEnd(32, '\0'));
const EVENTS = [event('meetup'), event('party'), event('quiz')];
const organiserSecret = randomSecret();
const ORGANISER = createMemberPassPrivateState({ organiserSecret }), SECOND = createMemberPassPrivateState({ organiserSecret: randomSecret() });
const KEYS = [organiserSecret, SECOND.organiserSecret!, randomSecret()].map((s) => pureCircuits.organiserKey(s));
const deploy = () =>
  Sim.deploy({
    contract: new Contract(witnesses),
    ledger,
    coinPublicKey: '01'.repeat(32),
    privateState: ORGANISER as MemberPassPrivateState,
    args: [KEYS],
  });
type World = Awaited<ReturnType<typeof deploy>>;

const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');
const everything = (sim: World) => String((sim as any).state);

/** The public half of the last call, exactly what the transaction carries. */
function lastTransaction(sim: World) {
  const shown = (sim.lastContext as any)?.callProofDataTrace?.at(-1)?.publicTranscript;
  if (!shown?.length) throw new Error('the last call left no public transcript');
  const bytes: string[] = [];
  const walk = (v: unknown): void => {
    if (v instanceof Uint8Array) bytes.push(hex(v));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(shown);
  return {
    steps: shown.length as number,
    // both byte orders, in pieces, because values are cut short and packed together
    shows: (secret: Uint8Array) =>
      [secret, Uint8Array.from(secret).reverse()].some((s) => [0, 8, 16].some((at) => bytes.some((b) => b.includes(hex(s.slice(at, at + 16)))))),
  };
}

async function as(sim: World, who: MemberPassPrivateState, ...call: [string, ...unknown[]]) {
  sim.privateState = who;
  await (sim as any).call(...call);
  return lastTransaction(sim);
}

describe('what a transaction shows', () => {
  it('never a secret, and a check in never says which member it was', async () => {
    const sim = await deploy();
    const people = [];
    for (let i = 0; i < 3; i++) {
      const code = randomSecret();
      const person = createMemberPassPrivateState({ inviteCode: code });
      const envelope = pureCircuits.envelopeFor(person.secret, person.randomness);
      const all = { code, secret: person.secret, randomness: person.randomness, organiserSecret };
      const asking = await as(sim, ORGANISER, 'invite', pureCircuits.inviteHash(code), askUntil());
      const invite = await as(sim, SECOND, 'invite', pureCircuits.inviteHash(code), askUntil());
      const join = await as(sim, person, 'join');
      for (const [name, value] of Object.entries(all)) {
        expect(asking.shows(value) || invite.shows(value), `${name} in invite`).toBe(false);
        expect(join.shows(value), `${name} in join`).toBe(false);
      }
      // the search has to be able to find things, or the lines above prove nothing
      expect(invite.shows(pureCircuits.inviteHash(code))).toBe(true);
      expect(join.shows(pureCircuits.inviteHash(code))).toBe(true);
      people.push({ person, envelope, all });
    }
    await as(sim, ORGANISER, 'setEvent', EVENTS[0], true);
    const steps = new Set<number>();
    for (const { person, all } of people) {
      const tx = await as(sim, person, 'checkIn', EVENTS[0]);
      steps.add(tx.steps);
      expect(tx.shows(pureCircuits.stampFor(person.secret, EVENTS[0]!, Uint8Array.from(Buffer.from(sim.address, 'hex'))))).toBe(true);
      for (const [name, value] of Object.entries(all)) expect(tx.shows(value), `${name} in checkIn`).toBe(false);
      for (const p of people) {
        expect(tx.shows(p.envelope), 'a member envelope in checkIn').toBe(false);
        expect(tx.shows(pureCircuits.inviteHash(p.all.code)), 'an invite in checkIn').toBe(false);
      }
    }
    // the first, second and third member must look the same from outside
    expect(steps.size).toBe(1);
  });
});

describe('random play', () => {
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  it.each([1, 2, 3, 4, 5, 6])('game %i: the contract always agrees with the rules, and a refusal changes nothing', async (seed) => {
    const roll = random(seed);
    const pick = <T>(list: readonly T[]) => list[Math.floor(roll() * list.length)]!;
    const sim = await deploy();
    const codes = Array.from({ length: 5 }, randomSecret);
    // the last one wants to reuse someone's invite, and everyone has a made up organiser secret to try
    const crowd = [...codes, codes[0]!].map((inviteCode) => createMemberPassPrivateState({ inviteCode, organiserSecret: randomSecret() }));
    const open = new Set<number>(), closed = new Set<number>(), came = new Map<number, number>(), seats = new Map<string, number>(), stamps = new Set<string>(), invited = new Set<string>(), asked = new Map<string, MemberPassPrivateState>(), wanted = new Map<string, MemberPassPrivateState>();
    const seen = { yes: 0, no: 0 };

    for (let move = 0; move < 100; move++) {
      const who = Math.floor(roll() * crowd.length), e = Math.floor(roll() * EVENTS.length);
      const boss = roll() < 0.8, code = hex(crowd[who]!.inviteCode!), stamp = `${who}@${e}`, isMember = seats.get(code) === who;
      const by = boss ? pick([ORGANISER, SECOND]) : crowd[who]!;
      const [call, no, then] = pick([
        [['invite', pureCircuits.inviteHash(crowd[who]!.inviteCode!), askUntil()], !boss ? 'Only an organiser' : invited.has(code) ? 'already exists' : seats.has(code) ? 'already joined' : wanted.get(code) === by ? 'You already asked' : '', () => (wanted.has(code) ? (wanted.delete(code), invited.add(code)) : wanted.set(code, by))],
        [['setEvent', EVENTS[e], true], !boss ? 'Only an organiser' : open.has(e) ? 'already exists' : '', () => open.add(e)],
        [['setEvent', EVENTS[e], false], !boss ? 'Only an organiser' : !open.has(e) || closed.has(e) ? 'This event is not open' : roll() < 0.7 ? 'skip' : '', () => { closed.add(e); for (const s of [...stamps]) if (s.endsWith(`@${e}`)) stamps.delete(s); }],
        [['join'], invited.has(code) ? '' : 'not valid', () => (invited.delete(code), seats.set(code, who))],
        [['remove', pureCircuits.inviteHash(crowd[who]!.inviteCode!), askUntil()], !boss ? 'Only an organiser' : !seats.has(code) ? 'Nobody joined' : asked.get(code) === by ? 'You already asked' : '', () => (asked.has(code) ? (asked.delete(code), seats.delete(code)) : asked.set(code, by))],
        [['checkIn', EVENTS[e]], !open.has(e) ? 'no such event' : closed.has(e) ? 'This event is closed' : !isMember ? '' : stamps.has(stamp) ? 'already checked in' : '', () => { stamps.add(stamp); came.set(e, (came.get(e) ?? 0) + 1); }],
      ] as const) as unknown as [[string, ...unknown[]], string, () => void];
      if (no === 'skip') continue; // closing too often would end the game early
      const outsider = call[0] === 'checkIn' && open.has(e) && !closed.has(e) && !isMember; // stopped by their own app or the contract
      const before = everything(sim);
      sim.privateState = call[0] === 'join' || call[0] === 'checkIn' ? crowd[who]! : by;
      const said = await (sim as any).call(...call).then(() => '', (err: Error) => err.message || 'refused');
      if (outsider || no) {
        expect(said, `move ${move} ${call[0]}`).not.toBe('');
        if (no) expect(said).toContain(no);
        expect(everything(sim)).toBe(before);
        seen.no++;
      } else {
        expect(said, `move ${move} ${call[0]}`).toBe('');
        expect(everything(sim)).not.toBe(before);
        then();
        seen.yes++;
      }
      const l = sim.ledger();
      expect([l.invites.size(), l.events.size(), l.stamps.size(), EVENTS.reduce((n, id) => n + (l.stamps.member(id) ? l.stamps.lookup(id).size() : 0n), 0n), l.seats.size(), l.removals.size(), l.organisers.size()]).toEqual([invited.size, open.size, open.size - closed.size, stamps.size, seats.size, asked.size + wanted.size, 3].map(BigInt));
      for (const [i, p] of crowd.entries())
        expect(l.members.findPathForLeaf(pureCircuits.envelopeFor(p.secret, p.randomness)) !== undefined, `person ${i} is in`).toBe([...seats.values()].includes(i));
      for (const n of open) expect(l.checkIns.lookup(EVENTS[n]!).read()).toBe(BigInt(came.get(n) ?? 0)); // closing keeps the number
    }
    expect(Math.min(seen.yes, seen.no)).toBeGreaterThan(5); // both kinds really happened
  });
});
