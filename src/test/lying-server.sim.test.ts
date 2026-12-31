// The page reads the chain through our server. Here that server shows three counting keys of its own, so it could read the vote made with them.
// Found by Beo Halfhand in a peer review, 30 December 2026.
import { readFileSync } from 'node:fs';
import { LedgerParameters, Transaction, ZswapChainState } from '@midnightntwrk/midnight-js-protocol/v9';
import { ContractOperation, ContractState, CostModel, ecAdd, ecMul, ecMulGenerator, QueryContext, type JubjubPoint } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { NodeZkConfigProvider } from '@midnightntwrk/midnight-js-node-zk-config-provider';
import { SerializedContractState, SerializedLedgerParameters, SerializedZswapChainState } from '@midnightntwrk/midnight-js-types';
import { expect, it } from 'vitest';
import { keysMark } from '../../contract/count.js';
import { CompiledMemberPassContract, ledger, pureCircuits, zkConfigPath } from '../../contract/index.js';
import { roomyTx } from '../../contract/roomy.js';
import { CURVE_ORDER } from '../../contract/witnesses.js';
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

async function twoFaces() {
  const g = await group(1), honest = (g.sim as any).state;
  await g.allReady(); await g.openVote(PIZZA, ends());
  const real = show(g), mark = keysMark(PIZZA, g.read().votes.lookup(PIZZA).keys), ours = g.bosses.map((b) => b.organiserSecret!);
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
    // Without a link the attack works. If this ever stops working the lines below prove nothing.
    expect(opened(f.sim.address, await vote(f.sim.address, them, fake, answer), fake, theirs)).toBe(answer);
    const tx = await vote(address, { ...me!, voteKeys: { [hex(PIZZA)]: mark } }, real, answer);
    expect(opened(address, tx, real, ours)).toBe(answer); // two real organisers together still can, as the README says
    expect(opened(address, tx, real, theirs)).toBeUndefined();
    expect(keysMark(PIZZA, fakeVote.keys)).not.toBe(mark);
    expect(reason(await vote(f.sim.address, { ...them, voteKeys: { [hex(PIZZA)]: mark } }, fake, answer).catch((e) => e))).toContain('The counting keys of this vote changed');
  }
});

it('one other key, another order or another vote is another mark', async () => {
  const g = await group(0); await g.allReady(); await g.openVote(PIZZA, ends());
  const [a, b, c] = g.read().votes.lookup(PIZZA).keys as [JubjubPoint, JubjubPoint, JubjubPoint], d = pureCircuits.countingKey(new Uint8Array(32).fill(7)), mark = keysMark(PIZZA, [a, b, c]);
  expect(mark).toMatch(/^[0-9a-f]{64}$/);
  for (const other of [[d, b, c], [a, d, c], [a, b, d], [b, a, c]]) expect(keysMark(PIZZA, other)).not.toBe(mark);
  expect(keysMark(name('Pasta?'), [a, b, c])).not.toBe(mark);
});
