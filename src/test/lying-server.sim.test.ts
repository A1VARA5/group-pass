// The page reads the chain through our server. Here that server shows three counting keys of its own, so it could read the vote made with them.
// Found by Beo Halfhand in a peer review, 30 December 2026.
import { readFileSync } from 'node:fs';
import { LedgerParameters, Transaction, ZswapChainState } from '@midnightntwrk/midnight-js-protocol/v9';
import { ContractOperation, ContractState, CostModel, ecAdd, ecMul, ecMulGenerator, QueryContext, type JubjubPoint } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { NodeZkConfigProvider } from '@midnightntwrk/midnight-js-node-zk-config-provider';
import { SerializedContractState, SerializedLedgerParameters, SerializedZswapChainState } from '@midnightntwrk/midnight-js-types';
import { expect, it } from 'vitest';
import { keysMark, keysReal } from '../../contract/count.js';
import { CompiledMemberPassContract, Contract, ledger, pureCircuits, zkConfigPath } from '../../contract/index.js';
import { roomyTx } from '../../contract/roomy.js';
import { CURVE_ORDER, randomScalar, witnesses } from '../../contract/witnesses.js';
import { CIRCUITS } from '../server/rules.js';
import { group, name, type Person } from './group.js';

const PIZZA = name('Pizza?'), ends = () => BigInt(Math.floor(Date.now() / 1000) + 3600), hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
// Any real key will do, nothing gets proven here. So this also runs after a quick build that makes no keys.
const key = new Uint8Array(readFileSync('src/test/any.verifier')), zk = Object.assign(new NodeZkConfigProvider<string>(zkConfigPath), { getVerifierKey: async () => key as never, getVerifierKeys: async (ids: string[]) => ids.map((id) => [id, key]) as never });
const show = (g: Awaited<ReturnType<typeof group>>) => {
  const s = new ContractState(); s.data = (g.sim as any).state;
  for (const c of CIRCUITS) { const op = new ContractOperation(); op.verifierKey = key; s.setOperation(c, op); }
  return { contractState: SerializedContractState.fromBytes('v9', s.serialize()), ledgerParameters: SerializedLedgerParameters.fromBytes('v9', LedgerParameters.initialParameters().serialize()), zswapChainState: SerializedZswapChainState.fromBytes('v9', new ZswapChainState().serialize()) };
};
type Shown = ReturnType<typeof show>;
/** The finished call as the server gets it. Only the proof is missing. */
async function vote(address: string, who: Person, shown: Shown, answer: boolean): Promise<any> {
  const sealed = await roomyTx({
    config: { networkId: 'undeployed', ttlSeconds: 1800 }, zkConfigProvider: zk, privateStateProvider: { forContract: () => ({ get: async () => who }) },
    publicDataProvider: { queryBlock: async () => ({ hash: '00'.repeat(32) }), queryContractState: async () => shown, queryZSwapAndContractState: async () => shown },
    walletProvider: { getCoinPublicKey: () => '01'.repeat(32), getEncryptionPublicKey: () => '02'.repeat(32) },
  }, { compiledContract: CompiledMemberPassContract, contractAddress: address, privateStateId: 'x', circuitId: 'cast', args: [PIZZA, answer, 3n] });
  return Transaction.deserialize('signature', 'pre-proof', 'pre-binding', (sealed as any).serialize());
}
const minus = (p: JubjubPoint) => ecMul(p, CURVE_ORDER - 1n), same = (a: JubjubPoint, b: JubjubPoint) => a.x === b.x && a.y === b.y;
/** What two known secrets get out of one call: play it on the chain it was made for and compare the box before and after. */
function opened(address: string, tx: any, shown: Shown, secrets: Uint8Array[]): boolean | undefined {
  const call = [...tx.intents.values()][0].actions[0], state = shown.contractState.deserialize({ v9: ContractState } as never) as any;
  let ctx: any = new QueryContext(state.data, address); ctx.block = { ...ctx.block, secondsSinceEpoch: BigInt(Math.floor(Date.now() / 1000)) };
  const box = () => ledger(ctx.state).boxes.lookup(PIZZA).lookup(3n), before = box();
  for (const steps of [call.guaranteedTranscript, call.fallibleTranscript]) if (steps) ctx = ctx.runTranscript(steps, CostModel.initialCostModel());
  const lock = ecAdd(box().locks[0]!, minus(before.locks[0]!)), sealed = ecAdd(box().without[0]!, minus(before.without[0]!));
  const left = ecAdd(sealed, minus(ecAdd(pureCircuits.partOf(secrets[1]!, lock), pureCircuits.partOf(secrets[2]!, lock))));
  return same(left, ecMulGenerator(1n)) ? true : same(left, ecMulGenerator(0n)) ? false : undefined;
}
const reason = (e: unknown) => { let all = ''; for (let x = e; x instanceof Error; x = x.cause) all += `${x.message}\n`; return all; };

/** The same browser without its checks. */
async function careless<T>(work: () => Promise<T>): Promise<T> {
  const real = witnesses.voteRandomness; witnesses.voteRandomness = ({ privateState }) => [privateState, [randomScalar(), randomScalar(), randomScalar()]];
  try { return await work(); } finally { witnesses.voteRandomness = real; }
}
async function twoFaces() {
  const g = await group(1), honest = (g.sim as any).state;
  await g.allReady(); await g.openVote(PIZZA, ends());
  const real = show(g), mark = keysMark(PIZZA, g.read().votes.lookup(PIZZA)), ours = g.bosses.map((b) => b.organiserSecret!);
  // The same group, but the vote is opened by three organisers the server made up.
  const f = await group(0); await f.allReady(); await f.openVote(PIZZA, ends()); const fakeVote = f.read().votes.lookup(PIZZA);
  (g.sim as any).state = honest;
  return { g, real, mark, ours, f, fakeVote };
}

it('a vote made from the keys in the vote link goes out, and a server that shows other keys gets nothing', async () => {
  const { g, real, mark, ours, f, fakeVote } = await twoFaces(), address = g.sim.address;
  // The member is in the made up group too, so the keys are the only thing that differs.
  const [me] = g.people, them = await f.newMember(), fake = show(f), theirs = f.bosses.map((b) => b.organiserSecret!);
  for (const answer of [true, false]) {
    // With a link from the server itself the attack works. If this ever stops working the lines below prove nothing.
    expect(opened(f.sim.address, await vote(f.sim.address, { ...them, voteKeys: { [hex(PIZZA)]: keysMark(PIZZA, fakeVote) } }, fake, answer), fake, theirs)).toBe(answer);
    const tx = await vote(address, { ...me!, voteKeys: { [hex(PIZZA)]: mark } }, real, answer);
    expect(opened(address, tx, real, ours)).toBe(answer); // two real organisers together still can, as the README says
    expect(opened(address, tx, real, theirs)).toBeUndefined();
    expect(keysMark(PIZZA, fakeVote)).not.toBe(mark);
    expect(reason(await vote(f.sim.address, { ...them, voteKeys: { [hex(PIZZA)]: mark } }, fake, answer).catch((e) => e))).toContain('The counting keys or the end of this vote changed');
  }
});

it('one other key, another order or another vote is another mark', async () => {
  const g = await group(0); await g.allReady(); await g.openVote(PIZZA, ends());
  const [a, b, c] = g.read().votes.lookup(PIZZA).keys as [JubjubPoint, JubjubPoint, JubjubPoint], d = pureCircuits.countingKey(new Uint8Array(32).fill(7)), ends7 = 7n, mark = keysMark(PIZZA, { keys: [a, b, c], ends: ends7 });
  expect(mark).toMatch(/^[0-9a-f]{64}$/);
  for (const other of [[d, b, c], [a, d, c], [a, b, d], [b, a, c]]) expect(keysMark(PIZZA, { keys: other as JubjubPoint[], ends: ends7 })).not.toBe(mark);
  expect(keysMark(PIZZA, { keys: [a, b, c], ends: 8n })).not.toBe(mark); // an earlier end would count the votes so far
  expect(keysMark(name('Pasta?'), { keys: [a, b, c], ends: ends7 })).not.toBe(mark);
});

const reads = (address: string, tx: any, shown: Shown, pair: number, part: (lock: JubjubPoint) => JubjubPoint): boolean | undefined => {
  const call = [...tx.intents.values()][0].actions[0], state = shown.contractState.deserialize({ v9: ContractState } as never) as any;
  let ctx: any = new QueryContext(state.data, address); ctx.block = { ...ctx.block, secondsSinceEpoch: BigInt(Math.floor(Date.now() / 1000)) };
  const box = () => ledger(ctx.state).boxes.lookup(PIZZA).lookup(3n), old = box();
  for (const steps of [call.guaranteedTranscript, call.fallibleTranscript]) if (steps) ctx = ctx.runTranscript(steps, CostModel.initialCostModel());
  const left = ecAdd(ecAdd(box().without[pair]!, minus(old.without[pair]!)), minus(part(ecAdd(box().locks[pair]!, minus(old.locks[pair]!)))));
  return same(left, ecMulGenerator(1n)) ? true : same(left, ecMulGenerator(0n)) ? false : undefined;
};
/** A record only a lying server can show: the real group, and `bad` where the third organiser's counting key should be. */
async function madeUp(bad: (first: JubjubPoint) => JubjubPoint) {
  const g = await group(1), proto = (Contract as any).prototype, key = (i: number) => pureCircuits.countingKey(g.bosses[i]!.organiserSecret!), third = key(2), swap = bad(key(0));
  await g.allReady();
  const real = proto._ecMulGenerator_0, check = proto._jubjubSchnorrVerify_0;
  proto._ecMulGenerator_0 = function (b: any) { const p = real.call(this, b); return same(p, third) ? swap : p; }; if (check) proto._jubjubSchnorrVerify_0 = () => true;
  try { (g.sim as any).privateState = g.bosses[2]; await (g.sim as any).call('getReady'); } finally { proto._ecMulGenerator_0 = real; if (check) proto._jubjubSchnorrVerify_0 = check; }
  await g.openVote(PIZZA, ends());
  const keys = g.read().votes.lookup(PIZZA).keys as JubjubPoint[], seat = (k: JubjubPoint) => keys.findIndex((x) => same(x, k));
  return { g, keys, shown: show(g), me: { ...g.people[0]!, voteKeys: { [hex(PIZZA)]: keysMark(PIZZA, g.read().votes.lookup(PIZZA)) } }, seats: [seat(key(0)), seat(key(1)), seat(swap)] as [number, number, number] };
}
it('a made up third key that cancels out a real one: both real organisers see their own key, and nobody can vote', async () => {
  const r = 77n, { g, shown, me, seats: [a, b, bad] } = await madeUp((first) => ecAdd(ecMulGenerator(r), minus(first)));
  expect([a, b, bad].every((i) => i >= 0)).toBe(true); // that's all the two organisers looked at
  for (const answer of [true, false]) {
    // Without the check the server reads the vote with no organiser's help. If this ever stops working the line below proves nothing.
    expect(reads(g.sim.address, await careless(() => vote(g.sim.address, g.people[0]!, shown, answer)), shown, 3 - a - bad, (lock) => ecMul(lock, r))).toBe(answer);
    expect(reason(await vote(g.sim.address, me, shown, answer).catch((e) => e))).toContain('One of the counting keys in this vote is made up');
  }
});
it('the contract wants the proof too, for this group and this very key', async () => {
  let made: ((mark: bigint, x: bigint) => { announcement: JubjubPoint; response: bigint }) | undefined; const sign = witnesses.keyProof as any;
  const g = await group(0, { lies: { keyProof: (c, mark, x) => [c.privateState, made ? made(mark, x) : sign(c, mark, x)[1]] } }), who = g.bosses[0], other = pureCircuits.scalarOf(new Uint8Array(32).fill(7)), by = (mark: bigint, x: bigint) => sign({ privateState: who }, mark, x)[1];
  for (made of [(mark) => by(mark, other), (_, x) => by(pureCircuits.keyMark(new Uint8Array(32).fill(1)), x), (mark, x) => ({ ...by(mark, x), response: 5n })] as NonNullable<typeof made>[]) expect(reason(await g.by(who, 'getReady').catch((e) => e))).toContain('Nobody proved this counting key');
  made = undefined; await g.by(who, 'getReady'); expect(g.read().ready.size()).toBe(1n);
});
it('an organiser gives no part for a vote with a made up key either', async () => {
  const { g, me, seats: [a] } = await madeUp((first) => ecAdd(ecMulGenerator(77n), minus(first))), { voteKeys } = me;
  const all = { ledger: g.read(), contractAddress: g.sim.address, privateState: { ...g.bosses[0]!, voteKeys } } as never, key = g.read().votes.lookup(PIZZA).keys[a]!;
  expect(() => witnesses.countingSecret(all, PIZZA, key)).toThrow('One of the counting keys in this vote is made up');
  const real = await group(0); await real.allReady(); await real.openVote(PIZZA, ends()); const keys = real.read().votes.lookup(PIZZA).keys;
  expect(keysReal(real.read(), Uint8Array.from(Buffer.from(real.sim.address, 'hex')), PIZZA)).toBe(true);
  const fine = { ledger: real.read(), contractAddress: real.sim.address, privateState: { ...real.bosses[0]!, voteKeys: { [hex(PIZZA)]: keysMark(PIZZA, real.read().votes.lookup(PIZZA)) } } } as never;
  const mine = keys.find((k) => same(k, pureCircuits.countingKey(real.bosses[0]!.organiserSecret!)))!;
  // Real keys alone are not enough. Every gap is a no: no link, no set of votes this browser agreed to, no votes on the record.
  expect(() => witnesses.countingSecret({ ...(fine as object), privateState: real.bosses[0]! } as never, PIZZA, mine)).toThrow('Open the vote link');
  expect(() => witnesses.countingSecret(fine, PIZZA, mine)).toThrow('Compare the number');
  expect(() => witnesses.voteRandomness({ ...(fine as object), privateState: real.bosses[0]! } as never, PIZZA)).toThrow('Open the vote link');
});
