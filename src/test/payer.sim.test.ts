// The real wallet library with a fake network that refuses everything: does our fee money come back?
/* eslint-disable @typescript-eslint/no-explicit-any */
import { CostModel, Intent, Transaction } from '@midnightntwrk/midnight-js-protocol/v9';
import * as sdk from '@midnightntwrk/wallet-sdk';
import { SubmissionError } from '@midnightntwrk/wallet-sdk/capabilities/submission';
import { WalletFacade } from '@midnightntwrk/wallet-sdk/facade';
import * as Rx from 'rxjs';
import { expect, it, vi } from 'vitest';
import { createPayer } from '../server/payer.js';

// An empty call is enough here. What we agree to pay for is tested in server.sim.test.ts.
vi.mock('../server/rules.js', async (original) => ({ ...(await original() as object), mustBeOurs: () => {} }));

const lib = sdk as any;
const v = lib.DefaultForkSchedule.v9;
const model = (CostModel as any).initialCostModel();
const unused = async () => { throw new Error('nothing to prove'); };
const noProofs: any = { lookupKey: async () => undefined, getParams: unused, check: unused, prove: unused };
const make = (ms: number): any => (Transaction as any).fromPartsRandomized('undeployed', undefined, undefined, Intent.new(new Date(Date.now() + ms)));
const finished = async () => (await make(3_600_000).prove(noProofs, model)).bind().serialize() as Uint8Array;

async function refusedByTheNetwork() {
  const held = new Set<string>();
  const none = { state: new Rx.BehaviorSubject({ protocolVersion: v, progress: { isStrictlyComplete: () => false } }), revertTransaction: async () => {}, start: async () => {}, stop: async () => {}, releaseRestoredPending: async () => {} };
  const dust = {
    ...none,
    balanceTransactions: async (_: unknown, ttl: Date) => {
      const fee = make(ttl.getTime() - Date.now());
      held.add(fee.identifiers().join());
      return { transaction: lib.WalletTransaction.adopt('Unproven', fee, v), blockData: {} };
    },
    revertTransaction: async (tx: any) => {
      const ids: string[] = lib.WalletTransaction.unwrapWithin(tx, lib.ProtocolVersion.epochOf(v, v)).right.identifiers();
      for (const h of held) if (ids.includes(h)) held.delete(h);
    },
  };
  const refusal = () => new (SubmissionError as any)({ message: 'no', cause: Object.assign(new Error('no'), { _tag: 'SubmissionError', cause: Object.assign(new Error('1010: Invalid Transaction'), { code: 1010 }) }) });
  const nothing = async () => {};
  const facade = await (WalletFacade as any).init({
    configuration: { networkId: 'undeployed', indexerClientConnection: { indexerHttpUrl: 'http://127.0.0.1:1' }, txHistoryStorage: { gotPending: nothing, gotRejected: nothing, gotFinalized: nothing, getAll: async () => [] } },
    submissionService: () => ({ submitTransaction: async () => { throw refusal(); }, close: nothing }),
    provingService: () => ({ prove: async (t: any) => t.prove(noProofs, model) }),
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
  return { pay: createPayer(wallet as never, 'x', 1n), held };
}

it('sending one refused call again and again never holds our fee money', async () => {
  const { pay, held } = await refusedByTheNetwork();
  const call = await finished();
  for (let i = 0; i < 6; i++) await expect(pay(call)).rejects.toThrow('no');
  expect(held.size).toBe(0);
});
