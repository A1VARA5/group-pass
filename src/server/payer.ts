// The wallet that pays the fees. It adds a fee to a finished transaction and can't change anything else in it.
// Started from an Apache 2.0 example, Copyright (C) Midnight Foundation, and changed a lot.
import { LedgerParameters, Transaction, type Binding, type FinalizedTransaction, type Proof, type SignatureEnabled } from '@midnightntwrk/midnight-js-protocol/v9';
import type { MidnightWalletProvider } from '@midnightntwrk/mnkit-wallet';
import { Capabilities, DefaultForkSchedule, ProtocolVersion, WalletTransaction, type WalletFacade } from '@midnightntwrk/wallet-sdk';
import * as Rx from 'rxjs';
import { mustBeOurs, Refused, Seen } from './rules.js';

// Short, because fee money for a call that never lands stays reserved this long.
const FEE_TTL_MS = 5 * 60_000;

/** All in milliseconds. `coin`: how long somebody waits in line for a free DUST coin. `fee` and `land`: when we stop waiting for an answer. */
const TIMES = { block: 6_000, coin: 120_000, fee: 90_000, land: 180_000 };

const activeVersion = async (w: MidnightWalletProvider) => (await Rx.firstValueFrom(w.wallet.state())).activeProtocolVersion;

export async function finish(w: MidnightWalletProvider, recipe: Parameters<WalletFacade['signRecipe']>[0]): Promise<FinalizedTransaction> {
  const signed = await w.wallet.signRecipe(recipe, (payload) => w.unshieldedKeystore.signDataAsync(payload));
  const done = await w.wallet.finalizeRecipe(signed);
  const result = WalletTransaction.unwrapWithin<FinalizedTransaction>(done, ProtocolVersion.epochOf(await activeVersion(w), DefaultForkSchedule.v9));
  if (result._tag === 'Left') throw result.left;
  return result.right;
}

/** Why this call would fail on the chain right now, or undefined when it would work. */
export type WhyNot = (tx: Uint8Array) => Promise<string | undefined>;

class NeverSent extends Error {}
/** Sent, and then no clear answer. It can still land, so nobody may be told that it failed. */
export class MayHaveLanded extends Error {}

function inTime<T>(job: Promise<T>, ms: number, late: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([job, new Promise<never>((_, no) => { timer = setTimeout(() => no(late()), ms); })]).finally(() => clearTimeout(timer));
}

/** Undo after a failure, and if that fails too, tell about both. */
async function undo(first: unknown, job: () => Promise<unknown>): Promise<never> {
  try { await job(); } catch (second) { throw new AggregateError([first, second], 'The fee money stays reserved until it expires'); }
  throw first;
}

/** Every DUST coin is tied up in a payment that hasn't landed yet, or the wallet really is empty. The log says which wallet error it was. */
export function outOfCoins(error: unknown, deep = 0): boolean {
  if (!error || typeof error !== 'object' || deep > 8) return false;
  const { message, cause, failure, defect, errors } = error as Record<string, unknown>;
  return /insufficient funds/i.test(String(message ?? '')) || [cause, failure, defect, ...(Array.isArray(errors) ? errors : [])].some((e) => outOfCoins(e, deep + 1));
}

const giveBack = async (wallet: MidnightWalletProvider, paid: FinalizedTransaction) =>
  wallet.wallet.revert(WalletTransaction.adopt('Finalized', paid, await activeVersion(wallet)));

async function addFee(wallet: MidnightWalletProvider, tx: FinalizedTransaction): Promise<FinalizedTransaction> {
  try {
    const recipe = await wallet.wallet.balanceFinalizedTransaction(
      WalletTransaction.adopt('Finalized', tx, await activeVersion(wallet)),
      { ttl: new Date(Date.now() + FEE_TTL_MS), tokenKindsToBalance: ['dust'] },
    );
    try { return await finish(wallet, recipe); } catch (e) { return await undo(e, () => wallet.wallet.revert(recipe)); }
  } catch (cause) { throw new NeverSent('The fee could not be added', { cause }); }
}

export const createPayer = (wallet: MidnightWalletProvider, contractAddress: string, maxFee: bigint, whyNot: WhyNot, seen = new Seen(), times = TIMES) => {
  // Fees are added one at a time, because two at once could pick the same DUST coin. Landing takes a few blocks and
  // happens side by side. A coin comes back when its payment has landed, so with none left the whole line waits.
  let line: Promise<unknown> = Promise.resolve();
  const feeInTurn = (tx: FinalizedTransaction, bytes: Uint8Array): Promise<FinalizedTransaction> => {
    const until = Date.now() + times.coin; // from when they joined the line, so an empty wallet tells everyone at the same time
    const mine = line.then(async () => {
      for (;;) {
        // Looked at in its turn, not when it came in. A call that fails inside a block costs us the whole fee.
        const why = await inTime(whyNot(bytes), times.fee, () => new NeverSent('Looking at the chain took too long'));
        // The same words as when the network says no, so the page makes a new proof and tries again.
        if (why !== undefined) throw new Refused('The network did not accept this. Nothing was charged to you.', 409);
        let late = false;
        const job = addFee(wallet, tx);
        job.then((paid) => (late ? giveBack(wallet, paid) : undefined)).catch(() => undefined); // the coin expires by itself if this fails
        try { return await inTime(job, times.fee, () => { late = true; return new NeverSent('Adding the fee took too long'); }); } catch (e) {
          if (!outOfCoins(e) || Date.now() + times.block > until) throw e;
          await new Promise((r) => setTimeout(r, times.block));
        }
      }
    });
    line = mine.catch(() => undefined);
    return mine;
  };
  const refusedBefore = new Set<string>();
  return async (bytes: Uint8Array): Promise<string> => {
    let tx: Transaction<SignatureEnabled, Proof, Binding>;
    try {
      tx = Transaction.deserialize<SignatureEnabled, Proof, Binding>('signature', 'proof', 'binding', bytes);
    } catch { throw new Refused('Not a transaction'); }
    mustBeOurs(tx, { contractAddress, maxFee, params: LedgerParameters.initialParameters() });
    const id = tx.identifiers().join();
    seen.add(id);
    let paid: FinalizedTransaction;
    try { paid = await feeInTurn(tx, bytes); } catch (e) { seen.forget(id); throw e; }
    try {
      return await inTime(wallet.submitTx(paid), times.land, () => new MayHaveLanded('The network gave no answer'));
    } catch (e) {
      if (e instanceof MayHaveLanded) throw e;
      if (Capabilities.classifySubmissionFailure(e)._tag !== 'NotIncluded') throw new MayHaveLanded('The network gave no clear answer', { cause: e });
      seen.forget(id);
      // The wallet gives the fee back for the first try of a call only. Doing it twice could free a coin that the next payment just took.
      if (!refusedBefore.has(id)) { refusedBefore.add(id); throw e; }
      return await undo(e, () => giveBack(wallet, paid));
    }
  };
};
