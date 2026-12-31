// After the end two organisers open the total. Their page reads the sealed votes through our server, so that server can show boxes with one real vote in them.
// The number that comes out is that one person's answer. No crooked organiser needed, and the old page tried again by itself: 6 answers for one press.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { boxesMark, findTotal } from '../../contract/count.js';
import { SWAPPED } from '../../contract/witnesses.js';
import { group, name, type Person } from './group.js';

const PIZZA = name('Pizza?'), PASTA = name('Pasta?'), NOW = 1_800_000_000, hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW * 1000); });
afterEach(() => { vi.useRealTimers(); });

/** One false record per member: their own sealed vote from the chain, and two from somebody who works for the server. And the real record. */
async function records(answers: boolean[]) {
  const g = await group(answers.length + 2), helpers = g.people.slice(-2), ends = BigInt(NOW + 600); await g.allReady(); for (const id of [PIZZA, PASTA]) await g.openVote(id, ends);
  const get = () => (g.sim as any).state, show = (s: unknown) => { (g.sim as any).state = s; }, empty = get(), lies: unknown[] = [];
  for (const [i, answer] of answers.entries()) { show(empty); await g.by(g.people[i]!, 'cast', PIZZA, answer, 3n); for (const h of helpers) await g.by(h, 'cast', PIZZA, false, 5n); lies.push(get()); }
  show(empty); for (const [i, answer] of answers.entries()) await g.by(g.people[i]!, 'cast', PIZZA, answer, BigInt(i)); const real = get();
  vi.setSystemTime((NOW + 700) * 1000); return { g, lies, real, show, get };
}
/** What the page does: remember the first sealed votes it saw, then give the part. */
const remember = (who: Person, l: Parameters<typeof boxesMark>[0], id: Uint8Array): Person => ({ ...who, sealed: { [hex(id)]: boxesMark(l, id), ...who.sealed } });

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
  const { g, lies, real, show } = await records([true, false, true]), marks = [real, ...lies].map((s) => { show(s); return boxesMark(g.read(), PIZZA); }); show(real);
  expect(new Set([...marks, boxesMark(g.read(), PASTA)]).size).toBe(5); expect(marks[0]).toMatch(/^[0-9a-f]{64}$/);
});
