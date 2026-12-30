// Takes one finished call of every kind and changes every value in it, one at a time. Nobody has to think of the attack first.
// What the caller typed, what stayed private and what they write: the compiled circuit has to refuse it.
// What they say they read: the chain runs the call again and has to notice.
import { ChargedState, CostModel, LedgerParameters, partitionTranscripts, PreTranscript, QueryContext, StateValue } from '@midnightntwrk/ledger-v9';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createMemberPassPrivateState, randomSecret } from '../../contract/witnesses.js';
import { circuitAgrees } from './circuit.js';
import { boss, group, inviteOf, keyOf, name, type Person } from './group.js';

const PIZZA = name('Pizza?'), MEETUP = name('Meetup'), NOW = 1_800_000_000, CLOSES = BigInt(NOW + 3600);
const calls = new Map<string, any>();

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW * 1000);
  const g = await group(3), [a, b, c] = g.bosses, fresh = boss(), guest = createMemberPassPrivateState({ inviteCode: randomSecret() });
  const keep = async (label: string, who: Person, circuit: string, ...args: unknown[]) => {
    await g.by(who, circuit, ...args);
    const { callProofDataTrace, callContext: { initialQueryContext, currentQueryContext } } = (g.sim as any).lastContext;
    const state = initialQueryContext.state.state.encode(), block = currentQueryContext.block;
    const fresh = () => Object.assign(new QueryContext(new ChargedState(StateValue.decode(state)), g.sim.address), { block });
    calls.set(label, { circuit, proof: callProofDataTrace.at(-1), fresh });
  };
  const until = BigInt(NOW + 3000);
  await keep('ask to invite', a, 'invite', inviteOf(guest), until);
  await keep('agree to invite', b, 'invite', inviteOf(guest), until);
  await keep('join', guest, 'join');
  await keep('open an event', a, 'setEvent', MEETUP, true);
  await keep('checkIn', g.people[0]!, 'checkIn', MEETUP);
  await keep('close an event', a, 'setEvent', MEETUP, false);
  for (const o of [b, c]) await g.by(o, 'getReady');
  await keep('getReady', a, 'getReady');
  await keep('openVote', a, 'openVote', PIZZA, CLOSES, g.KEYS);
  for (const p of g.people.slice(1)) await g.by(p, 'cast', PIZZA, false, 1n);
  await keep('cast', g.people[0]!, 'cast', PIZZA, true, 1n);
  await keep('ask to remove', a, 'remove', inviteOf(guest), until);
  await keep('agree to remove', b, 'remove', inviteOf(guest), until);
  await keep('ask to replace', a, 'swapOrganiser', keyOf(c), keyOf(fresh), until);
  await keep('agree to replace', b, 'swapOrganiser', keyOf(c), keyOf(fresh), until);
  vi.setSystemTime(Number(CLOSES) * 1000);
  await keep('first part of a count', a, 'helpCount', PIZZA, 0n, 0n);
  await keep('second part of a count', b, 'helpCount', PIZZA, 1n, 1n);
  vi.useRealTimers();
}, 60_000);

/** Every place in a finished call that holds a value. */
function places(proof: any, part: string): (string | number)[][] {
  const out: (string | number)[][] = [];
  const walk = (v: any, at: (string | number)[]) => {
    if (v instanceof Uint8Array) out.push(at);
    else if (v instanceof Map) [...v].forEach((pair, i) => pair.forEach((x: unknown, side: number) => walk(x, [...at, i, side])));
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) if (k !== 'alignment') walk(v[k], [...at, k]);
  };
  walk(proof[part], [part]);
  return out;
}
/** What the caller says they read. The rest of a call is held together by the proof, this is checked by the chain. */
const wasRead = (at: (string | number)[]) => at[0] === 'publicTranscript' && at[2] === 'popeq';

/** The same call with one byte changed there. Nothing else is touched. */
function changed(proof: any, at: (string | number)[]): any {
  const copy = (v: any, [k, ...rest]: (string | number)[]): any => {
    if (k === undefined) { const u = Uint8Array.from(v.length ? v : [0]); u[0]! ^= 1; return u[0] === 0 && u.length === 1 ? new Uint8Array(0) : u; }
    if (v instanceof Map) {
      const pairs = [...v].map((pair) => [...pair]), [side, ...deeper] = rest;
      pairs[k as number]![side as number] = copy(pairs[k as number]![side as number], deeper);
      return new Map(pairs as [unknown, unknown][]);
    }
    const next: any = Array.isArray(v) ? [...v] : { ...v };
    next[k] = copy(v[k], rest);
    return next;
  };
  return copy(proof, at);
}

/** The circuit's own ways to refuse. Any other error means the test broke the call, and that would prove nothing. */
const SAYS_NO = /^(Public transcript input mismatch|Failed direct assertion|Failed to decode .* as JubjubPoint|The encoded value of type JubjubPoint is not in canonical form)/;
const KINDS = ['ask to invite', 'agree to invite', 'join', 'open an event', 'checkIn', 'close an event', 'getReady', 'openVote', 'cast', 'ask to remove', 'agree to remove', 'ask to replace', 'agree to replace', 'first part of a count', 'second part of a count'];
/** The contract doesn't look at these, so any number is fine. The second yes keeps the first one's end, and the first part of a count has no total yet. */
const IGNORED: Record<string, string[]> = { 'agree to invite': ['input.value.1'], 'agree to remove': ['input.value.1'], 'agree to replace': ['input.value.2'], 'first part of a count': ['input.value.2'] };

describe.each(KINDS)('a finished call: %s', (label) => {
  it('the circuit refuses it with any one value changed', async () => {
    const { circuit, proof } = calls.get(label)!;
    const sim = { lastContext: { callProofDataTrace: [proof] } }, through: string[] = [];
    await circuitAgrees(sim, circuit); // untouched it is fine, or a refusal would prove nothing
    for (const at of [...places(proof, 'input'), ...places(proof, 'privateTranscriptOutputs'), ...places(proof, 'publicTranscript').filter((a) => !wasRead(a))]) {
      const why = await circuitAgrees(sim, circuit, (p) => changed(p, at)).then(() => 'nothing', (e) => String(e?.message ?? e));
      if (!SAYS_NO.test(why)) through.push(why === 'nothing' ? at.join('.') : `${at.join('.')}: ${why}`);
    }
    expect(through).toEqual(IGNORED[label] ?? []);
  }, 180_000);

  it('the chain refuses it if they lie about what they read', () => {
    const { proof, fresh } = calls.get(label)!;
    const [halves] = partitionTranscripts([new PreTranscript(fresh(), proof.publicTranscript)], LedgerParameters.initialParameters());
    const parts = halves!.filter((t) => t !== undefined);
    const replay = (list: typeof parts) => list.reduce((q, t) => q.runTranscript(t, CostModel.initialCostModel()), fresh());
    replay(parts);
    let lies = 0;
    parts.forEach((t, half) => {
      for (const at of places({ publicTranscript: t.program }, 'publicTranscript').filter(wasRead)) {
        const { publicTranscript: program } = changed({ publicTranscript: t.program }, at);
        expect(() => replay(parts.map((x, i) => (i === half ? { ...t, program } : x))), at.join('.')).toThrow(/mismatch/i);
        lies++;
      }
    });
    expect(lies).toBe(places(proof, 'publicTranscript').filter(wasRead).length);
  });
});

it('that was hundreds of changes, not a handful', () => {
  const all = [...calls.values()].flatMap(({ proof }) => ['input', 'privateTranscriptOutputs', 'publicTranscript'].flatMap((part) => places(proof, part)));
  console.log(`${all.length} values changed`);
  expect(all.length).toBeGreaterThan(500);
});
