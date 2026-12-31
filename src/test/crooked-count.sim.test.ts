// After the end two organisers open the total. Their page reads the sealed votes through our server, so that server can show boxes with one real vote in them.
// The number that comes out is that one person's answer. No crooked organiser needed, and the old page tried again by itself: 6 answers for one press.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ecAdd, ecMul, ecMulGenerator, type JubjubPoint } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { findTotal, votesMark, votesReal } from '../../contract/count.js';
import { Contract } from '../../contract/index.js';
import { BENT, CURVE_ORDER, SWAPPED } from '../../contract/witnesses.js';
import { group, name, type Lies, type Person } from './group.js';
import { secretBehind, witnesses } from '../../contract/witnesses.js';

const PIZZA = name('Pizza?'), PASTA = name('Pasta?'), NOW = 1_800_000_000, hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW * 1000); });
afterEach(() => { vi.useRealTimers(); });

/** The same browser without its checks. */
let checks = true;
const lies: Lies = { countingSecret: (c, id, key) => (checks ? witnesses.countingSecret(c, id, key) : [c.privateState, secretBehind(c.privateState, key)!]) };
async function careless<T>(work: () => Promise<T>): Promise<T> { checks = false; try { return await work(); } finally { checks = true; } }
/** One false record per member: their own sealed vote from the chain, and two from somebody who works for the server. And the real record. */
async function records(answers: boolean[]) {
  const g = await group(answers.length + 2), helpers = g.people.slice(-2), ends = BigInt(NOW + 600); await g.allReady(); for (const id of [PIZZA, PASTA]) await g.openVote(id, ends);
  const get = () => (g.sim as any).state, show = (s: unknown) => { (g.sim as any).state = s; }, empty = get(), lies: unknown[] = [];
  for (const [i, answer] of answers.entries()) { show(empty); await g.by(g.people[i]!, 'cast', PIZZA, answer, 3n); for (const h of helpers) await g.by(h, 'cast', PIZZA, false, 5n); lies.push(get()); }
  show(empty); for (const [i, answer] of answers.entries()) await g.by(g.people[i]!, 'cast', PIZZA, answer, BigInt(i)); const real = get();
  vi.setSystemTime((NOW + 700) * 1000); return { g, lies, real, show, get };
}
/** What the page does: remember the first sealed votes it saw, then give the part. */
const remember = (who: Person, l: Parameters<typeof votesMark>[0], id: Uint8Array): Person => ({ ...who, sealed: { [hex(id)]: votesMark(l, id), ...who.sealed } });

it('the attack: two honest organisers press the button, and a crooked server reads one person after the other', async () => {
  const answers = [true, false, true], { g, lies, show } = await records(answers), read = [];
  for (const lie of lies) { show(lie); await g.help(PIZZA, 0); const total = findTotal(g.read(), PIZZA, 1, g.bosses[1].organiserSecret!)!; await g.by(g.bosses[1], 'helpCount', PIZZA, 1n, total); read.push(total === 1n); }
  expect(read).toEqual(answers);
});
it('now a browser gives its part for one set of sealed votes and never for a second one, so it stops at one and the real count shows it', async () => {
  const { g, lies, real, show } = await records([true, false, true]), first = g.bosses[0]; show(lies[0]); const kept = remember(first, g.read(), PIZZA); await g.by(kept, 'helpCount', PIZZA, 0n, 0n);
  for (const other of [lies[1], lies[2], real]) { show(other); await expect(g.by(remember(kept, g.read(), PIZZA), 'helpCount', PIZZA, 0n, 0n)).rejects.toThrow(SWAPPED); }
});
it('an honest count works, also when a try has to be repeated', async () => {
  const { g, real, show, get } = await records([true, false, true]); show(real); let [a, b] = g.bosses; a = remember(a, g.read(), PIZZA); b = remember(b, g.read(), PIZZA);
  await g.by(a, 'helpCount', PIZZA, 0n, 0n); show(real); await g.by(a, 'helpCount', PIZZA, 0n, 0n); const half = get();
  for (let i = 0; i < 2; i++) { show(half); b = remember(b, g.read(), PIZZA); await g.by(b, 'helpCount', PIZZA, 1n, findTotal(g.read(), PIZZA, 1, b.organiserSecret!)!); }
  expect(g.read().results.lookup(PIZZA)).toBe(2n);
});
it('one vote more, one vote less, another box or another vote is another mark', async () => {
  const { g, lies, real, show } = await records([true, false, true]), marks = [real, ...lies].map((s) => { show(s); return votesMark(g.read(), PIZZA); }); show(real);
  expect(new Set([...marks, votesMark(g.read(), PASTA)]).size).toBe(5); expect(marks[0]).toMatch(/^[0-9a-f]{64}$/);
});

// One false set of boxes with everybody's vote in it, each with another weight: 1, 2, 4, 8. The total is a number, and its bits are the answers. All of them, for one press each.
it.each([['the vote itself', PIZZA], ['another question, while the first is still open', PASTA]] as const)('nobody can weigh the votes and take the total apart: %s', async (_, counted) => {
  const answers = [true, false, true, true], g = await group(answers.length, { lies }), get = () => (g.sim as any).state, show = (s: unknown) => { (g.sim as any).state = s; };
  const minus = (p: JubjubPoint) => ecMul(p, CURVE_ORDER - 1n), same = (a: JubjubPoint, b: JubjubPoint) => a.x === b.x && a.y === b.y, zero = ecMulGenerator(0n);
  await g.allReady(); await g.openVote(PIZZA, BigInt(NOW + (counted === PIZZA ? 600 : 86_400))); await g.openVote(PASTA, BigInt(NOW + 600));
  const empty = get(), box = () => g.read().boxes.lookup(PIZZA).lookup(3n), seen: JubjubPoint[][] = [];
  // The server sees every call, so it knows what each one added.
  for (const [i, answer] of answers.entries()) { const a = box(); await g.by(g.people[i]!, 'cast', PIZZA, answer, 3n); const b = box(); seen.push([...b.locks, ...b.without].map((p, k) => ecAdd(p, minus([...a.locks, ...a.without][k]!)))); }
  const heavy = [0, 1, 2, 3, 4, 5].map((k) => seen.map((s, i) => ecMul(s[k]!, 2n ** BigInt(i))).reduce((a, b) => ecAdd(a, b)));
  // Only a server can show this record, so the contract's own adding is swapped out while it's made. It has as many real votes on the list as the total says.
  show(empty); const proto = (Contract as any).prototype, add = proto._ecAdd_0;
  for (const [i, person] of g.people.entries()) { let n = 0; proto._ecAdd_0 = function (a: any, b: any) { return same(a, zero) ? (i === 0 ? heavy[n++] : zero) : add.call(this, a, b); };
    try { g.sim.privateState = g.agreed(person, 'cast', counted); await (g.sim as any).call('cast', counted, true, BigInt(i === 0 ? 3 : 10 + i)); } finally { proto._ecAdd_0 = add; } }
  const lie = get(), shares: JubjubPoint[][] = []; vi.setSystemTime((NOW + 700) * 1000);
  // Without the check it works. If this ever stops working the lines below prove nothing.
  for (const seat of [0, 1]) { show(lie); await careless(() => g.by(g.bosses[seat]!, 'helpCount', counted, BigInt(seat), 0n)); shares.push(g.read().parts.lookup(counted).shares as JubjubPoint[]); }
  const left = ecAdd(heavy[5]!, minus(ecAdd(shares[0]![1]!, shares[1]![0]!))); let guess = zero, total = 0; while (!same(guess, left) && total < 99) { guess = ecAdd(guess, ecMulGenerator(1n)); total++; }
  expect(answers.map((_, i) => ((total >> i) & 1) === 1)).toEqual(answers);
  show(lie); expect(votesReal(g.read(), Uint8Array.from(Buffer.from(g.sim.address, 'hex')), counted)).toBe(false);
  for (const seat of [0, 1]) await expect(g.by(remember(g.bosses[seat]!, g.read(), counted), 'helpCount', counted, BigInt(seat), 0n)).rejects.toThrow(BENT);
});
it('the contract takes no vote with a wrong proof, or one member could stop the count for everybody', async () => {
  let bend = (mark: any, r: any): [any, any] => [mark, r];
  const g = await group(1, { lies: { lockProof: (c, mark, r) => witnesses.lockProof(c, ...bend(mark, r)) as never } }); await g.allReady(); await g.openVote(PIZZA, BigInt(NOW + 600));
  for (bend of [(m: any, r: any) => [m + 1n, r], ...[0, 1, 2].map((i) => (m: any, r: any) => [m, r.map((x: bigint, k: number) => (k === i ? x + 1n : x))])] as (typeof bend)[]) await expect(g.by(g.people[0]!, 'cast', PIZZA, true, 1n)).rejects.toThrow('Nobody proved this vote');
  bend = (m, r) => [m, r]; await g.by(g.people[0]!, 'cast', PIZZA, true, 1n); expect(votesReal(g.read(), Uint8Array.from(Buffer.from(g.sim.address, 'hex')), PIZZA)).toBe(true);
});
