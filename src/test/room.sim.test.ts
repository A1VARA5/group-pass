// Twenty people do the same thing at the same moment. The last one's call was made before the other 19 landed.
import { ChargedState, CostModel, LedgerParameters, partitionTranscripts, PreTranscript, QueryContext, StateValue, type AlignedValue, type Transcript } from '@midnightntwrk/ledger-v9';
import { expect, it } from 'vitest';
import { askUntil } from '../../contract/count.js';
import { ROOM, withRoom } from '../../contract/roomy.js';
import { createMemberPassPrivateState, randomSecret } from '../../contract/witnesses.js';
import { group, inviteOf, name, type Person } from './group.js';

const PARTY = name('Party'), PIZZA = name('Pizza?'), OTHERS = 20, params = LedgerParameters.initialParameters();
type Job = (p: Person, i: number) => [circuit: string, ...args: unknown[]];

it('a call still fits its budget after 20 others went first', async () => {
  const g = await group(3), sim = g.sim as any;
  const people = Array.from({ length: OTHERS + 1 }, () => createMemberPassPrivateState({ inviteCode: randomSecret() }));
  const go = async (who: Person, [circuit, ...args]: ReturnType<Job>) => { sim.privateState = g.agreed(who, circuit, args[0]); await sim.call(circuit, ...args); };
  /** The record as it was just before the last call. */
  const record = () => {
    const { callContext: { initialQueryContext, currentQueryContext } } = sim.lastContext, state = initialQueryContext.state.state.encode();
    return Object.assign(new QueryContext(new ChargedState(StateValue.decode(state)), sim.address), { block: currentQueryContext.block });
  };
  const accepted = (at: QueryContext, parts: Transcript<AlignedValue>[]) => {
    try { for (const part of parts) at = at.runTranscript(part, CostModel.initialCostModel()); return true; } catch (e) {
      if (!String(e).includes('ran out of gas budget')) throw e;
      return false;
    }
  };
  // How much a call needs depends a little on luck, on where the members end up in the lists. In 56,000 tries the worst
  // one needed a quarter more than usual, so a normal crowd has to fit with a fifth of the room still left.
  const most = Object.fromEntries(Object.entries(ROOM).map(([what, n]) => [what, n * 4n / 5n])) as typeof ROOM;
  const tooSmall: string[] = [], late = people[OTHERS]!;

  /** Somebody makes a call after every single one that lands, and all of those calls still have to fit at every later moment. */
  const crowd = async (what: string, job: (p: Person, i: number) => Promise<void>) => {
    const waiting: Transcript<AlignedValue>[][] = [];
    let failed = false;
    for (let i = 0; i <= OTHERS; i++) {
      const before = sim.state;
      await job(late, OTHERS);
      const now = record();
      waiting.push(partitionTranscripts([new PreTranscript(now, sim.lastContext.callProofDataTrace.at(-1).publicTranscript)], params)[0]!.filter((x) => x !== undefined));
      sim.state = before;
      waiting.forEach((parts, made) => {
        if (!failed && !accepted(now, parts)) failed = true;
        expect(accepted(now, parts.map((p) => withRoom(p, most))), `${what}, made after ${made} and landing after ${i}`).toBe(true);
      });
      if (i < OTHERS) await job(people[i]!, i);
    }
    if (failed) tooSmall.push(what);
    await job(late, OTHERS);
  };
  const until = askUntil();
  await crowd('ask to invite', (p) => go(g.bosses[0], ['invite', inviteOf(p), until]));
  await crowd('agree to invite', (p) => go(g.bosses[1], ['invite', inviteOf(p), until]));
  await go(g.bosses[0], ['setEvent', PARTY, true]);
  await crowd('join', (p) => go(p, ['join']));
  await crowd('checkIn', (p) => go(p, ['checkIn', PARTY]));
  await g.allReady();
  await g.openVote(PIZZA, BigInt(Math.floor(Date.now() / 1000) + 9_999));
  await crowd('cast', (p, i) => go(p, ['cast', PIZZA, true, BigInt(i === OTHERS ? 15 : i % 15)])); // the same box is another story, see again.ts
  expect(tooSmall).toEqual(['ask to invite', 'agree to invite', 'join', 'checkIn', 'cast']); // without the room, none of them would get in
}, 60_000);
