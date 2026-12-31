// The real wallet library with a fake network that refuses everything: does our fee money come back?
/* eslint-disable @typescript-eslint/no-explicit-any */
import { CostModel, Intent, Transaction } from '@midnightntwrk/midnight-js-protocol/v9';
import * as sdk from '@midnightntwrk/wallet-sdk';
import { SubmissionError } from '@midnightntwrk/wallet-sdk/capabilities/submission';
import { WalletFacade } from '@midnightntwrk/wallet-sdk/facade';
import * as Rx from 'rxjs';
import { expect, it, vi } from 'vitest';
import { REFUSED } from '../../ui/src/lib/again.js';
import { createPayer, MayHaveLanded } from '../server/payer.js';

// An empty call is enough here. What we agree to pay for is tested in server.sim.test.ts.
vi.mock('../server/rules.js', async (original) => ({ ...(await original() as object), mustBeOurs: () => {} }));

const lib = sdk as any;
const v = lib.DefaultForkSchedule.v9;
const model = (CostModel as any).initialCostModel();
const unused = async () => { throw new Error('nothing to prove'); };
const noProofs: any = { lookupKey: async () => undefined, getParams: unused, check: unused, prove: unused };
const make = (ms: number): any => (Transaction as any).fromPartsRandomized('undeployed', undefined, undefined, Intent.new(new Date(Date.now() + ms)));
const finished = async () => (await make(3_600_000).prove(noProofs, model)).bind().serialize() as Uint8Array;

/** `coins`: how many payments can be on their way at once. `land`: what the network does with one. */
async function network({ coins = 99, land, refuse, stuck = false, prove = async () => {}, whyNot = async () => undefined, times = {} }: { coins?: number; land?: () => Promise<void>; refuse?: () => unknown; stuck?: boolean; prove?: () => Promise<void>; whyNot?: () => Promise<string | undefined>; times?: object } = {}) {
  const held = new Set<string>();
  const free = async (tx: any) => {
    const ids: string[] = lib.WalletTransaction.unwrapWithin(tx, lib.ProtocolVersion.epochOf(v, v)).right.identifiers();
    for (const h of held) if (ids.includes(h)) held.delete(h);
  };
  const none = { state: new Rx.BehaviorSubject({ protocolVersion: v, progress: { isStrictlyComplete: () => false } }), revertTransaction: async () => {}, start: async () => {}, stop: async () => {}, releaseRestoredPending: async () => {} };
  const dust = {
    ...none,
    balanceTransactions: async (_: unknown, ttl: Date) => {
      if (held.size >= coins) throw new Error('Insufficient Funds: could not balance dust');
      const fee = make(ttl.getTime() - Date.now());
      held.add(fee.identifiers().join());
      return { transaction: lib.WalletTransaction.adopt('Unproven', fee, v), blockData: {} };
    },
    revertTransaction: async (tx: any) => { if (stuck) throw new Error('the coin is stuck'); await free(tx); },
  };
  const refusal = () => new (SubmissionError as any)({ message: 'no', cause: Object.assign(new Error('no'), { _tag: 'SubmissionError', cause: Object.assign(new Error('1010: Invalid Transaction'), { code: 1010 }) }) });
  const nothing = async () => {};
  const facade = await (WalletFacade as any).init({
    configuration: { networkId: 'undeployed', indexerClientConnection: { indexerHttpUrl: 'http://127.0.0.1:1' }, txHistoryStorage: { gotPending: nothing, gotRejected: nothing, gotFinalized: nothing, getAll: async () => [] } },
    submissionService: () => ({ submitTransaction: async (tx: any) => { if (!land) throw refuse ? refuse() : refusal(); await land(); await free(tx); }, close: nothing }),
    provingService: () => ({ prove: async (t: any) => { await prove(); return t.prove(noProofs, model); } }),
    validationService: () => ({}), fetchBlockData: () => async () => ({}),
    shielded: () => none, unshielded: () => none, dust: () => dust,
  });
  const wallet = {
    unshieldedKeystore: {},
    wallet: {
      state: () => Rx.of({ activeProtocolVersion: v }), signRecipe: async (r: unknown) => r,
      balanceFinalizedTransaction: (t: unknown, o: unknown) => facade.balanceFinalizedTransaction(t, o),
      finalizeRecipe: (r: unknown) => facade.finalizeRecipe(r), revert: (r: unknown) => facade.revert(r),
    },
    submitTx: (t: unknown) => facade.submitTransaction(lib.WalletTransaction.adopt('Finalized', t, v)),
  };
  return { pay: createPayer(wallet as never, 'x', 1n, whyNot, undefined, { block: 1, coin: 60, fee: 1000, land: 1000, ...times }), held };
}

it('sending one refused call again and again never holds our fee money', async () => {
  const { pay, held } = await network();
  const call = await finished();
  for (let i = 0; i < 6; i++) await expect(pay(call)).rejects.toThrow('no');
  expect(held.size).toBe(0);
});

it('lets payments land side by side, so nobody waits for a block that is not theirs', async () => {
  let now = 0, most = 0;
  const { pay } = await network({ land: async () => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 300)); now--; } });
  await Promise.all(await Promise.all([1, 2, 3, 4].map(async () => pay(await finished()))));
  expect(most).toBe(4);
});

it('waits for its only DUST coin to come back, instead of sending people away', async () => {
  const { pay } = await network({ coins: 1, land: () => new Promise((r) => setTimeout(r, 3)), times: { coin: 5_000 } }); // 60 ms was too short on a busy computer
  const done = await Promise.allSettled([await finished(), await finished(), await finished()].map((tx) => pay(tx)));
  expect(done.map((d) => d.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
});

it('gives up when the coin never comes back, and the same call can be sent again later', async () => {
  const { pay } = await network({ coins: 0 }), call = await finished();
  for (let i = 0; i < 2; i++) await expect(pay(call)).rejects.toThrow('The fee could not be added');
});

it('an empty wallet tells everybody within the same minute or two, not one after another', async () => {
  const { pay } = await network({ coins: 0, times: { coin: 200 } }), calls = await Promise.all([1, 2, 3, 4, 5, 6].map(finished));
  const start = Date.now();
  expect((await Promise.allSettled(calls.map((c) => pay(c)))).every((d) => d.status === 'rejected')).toBe(true);
  expect(Date.now() - start).toBeLessThan(600);
});

it('never says a call failed when it may have landed: no answer, or an unclear one', async () => {
  const quiet = await network({ land: () => new Promise(() => {}), times: { land: 30 } }), call = await finished();
  await expect(quiet.pay(call)).rejects.toThrow(MayHaveLanded);
  await expect(quiet.pay(call)).rejects.toThrow('already sent');
  expect(quiet.held.size).toBe(1); // the coin may be spent, so it stays put
  const unclear = await network({ refuse: () => new Error('Transaction Dropped') });
  await expect(unclear.pay(await finished())).rejects.toThrow(MayHaveLanded);
});

it('a fee that hangs does not hold up the next person, and its coin comes back', async () => {
  let first = true, open = () => {};
  const { pay, held } = await network({ land: async () => {}, times: { fee: 40 }, prove: () => { if (!first) return Promise.resolve(); first = false; return new Promise((r) => { open = r; }); } });
  const [a, b] = await Promise.allSettled([await finished(), await finished()].map((c) => pay(c)));
  expect([a!.status, b!.status]).toEqual(['rejected', 'fulfilled']);
  open();
  await expect.poll(() => held.size).toBe(0);
});

it('keeps the first reason when giving the fee back fails too', async () => {
  const { pay } = await network({ prove: async () => { throw new Error('Job Queue full'); }, stuck: true });
  const e = await pay(await finished()).catch((x: Error) => x) as Error;
  expect(JSON.stringify(e, (_, v) => (v instanceof Error ? { m: v.message, c: v.cause, e: (v as AggregateError).errors } : v))).toMatch(/Queue full/);
});

it('a call that would fail is not paid for, and may be sent again when it fits', async () => {
  let why: string | undefined = 'mismatch', landed = 0;
  const { pay, held } = await network({ land: async () => { landed++; }, whyNot: async () => why }), call = await finished();
  await expect(pay(call)).rejects.toThrow(REFUSED); // the sentence that makes the page try again with a new proof
  expect([held.size, landed]).toEqual([0, 0]);
  why = undefined;
  await pay(call);
  expect(landed).toBe(1);
});

it("looks when it is this call's turn, because the one before it can change everything", async () => {
  const log: string[] = [];
  let gate = () => {};
  const { pay } = await network({
    land: async () => {}, whyNot: async () => { log.push('look'); return undefined; },
    prove: async () => { if (!log.includes('fee')) { log.push('fee'); await new Promise<void>((r) => { gate = r; }); } },
  });
  const both = [await finished(), await finished()].map((c) => pay(c));
  await expect.poll(() => log).toEqual(['look', 'fee']);
  gate();
  await Promise.all(both);
  expect(log).toEqual(['look', 'fee', 'look']);
});

it('pays for nothing it could not look at, and a look that hangs does not hold up the next person', async () => {
  let looks = 0, landed = 0;
  const { pay, held } = await network({ land: async () => { landed++; }, times: { fee: 60 }, whyNot: () => {
    looks++;
    return looks === 1 ? new Promise(() => {}) : looks === 2 ? Promise.reject(new Error('the indexer is down')) : Promise.resolve(undefined);
  } });
  const done = await Promise.allSettled([await finished(), await finished(), await finished()].map((c) => pay(c)));
  expect(done.map((d) => d.status)).toEqual(['rejected', 'rejected', 'fulfilled']);
  expect([held.size, landed]).toEqual([0, 1]);
});
