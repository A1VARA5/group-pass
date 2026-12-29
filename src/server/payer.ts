// The wallet that pays the fees. It adds a fee to a finished transaction and can't change anything else in it.
// Based on the fee sponsorship example in midnightntwrk/midnight-examples (Apache 2.0).
import { LedgerParameters, Transaction, type Binding, type FinalizedTransaction, type Proof, type SignatureEnabled } from '@midnightntwrk/midnight-js-protocol/v9';
import type { MidnightWalletProvider } from '@midnightntwrk/mnkit-wallet';
import { Capabilities, DefaultForkSchedule, ProtocolVersion, WalletTransaction, type WalletFacade } from '@midnightntwrk/wallet-sdk';
import * as Rx from 'rxjs';
import { mustBeOurs, Refused, Seen } from './rules.js';

// Short, because fee money for a call that never lands stays reserved this long.
const FEE_TTL_MS = 5 * 60_000;

const activeVersion = async (w: MidnightWalletProvider) => (await Rx.firstValueFrom(w.wallet.state())).activeProtocolVersion;

export async function finish(w: MidnightWalletProvider, recipe: Parameters<WalletFacade['signRecipe']>[0]): Promise<FinalizedTransaction> {
  const signed = await w.wallet.signRecipe(recipe, (payload) => w.unshieldedKeystore.signDataAsync(payload));
  const done = await w.wallet.finalizeRecipe(signed);
  const result = WalletTransaction.unwrapWithin<FinalizedTransaction>(done, ProtocolVersion.epochOf(await activeVersion(w), DefaultForkSchedule.v9));
  if (result._tag === 'Left') throw result.left;
  return result.right;
}

class NeverSent extends Error {}

async function addFee(wallet: MidnightWalletProvider, tx: FinalizedTransaction): Promise<FinalizedTransaction> {
  try {
    const recipe = await wallet.wallet.balanceFinalizedTransaction(
      WalletTransaction.adopt('Finalized', tx, await activeVersion(wallet)),
      { ttl: new Date(Date.now() + FEE_TTL_MS), tokenKindsToBalance: ['dust'] },
    );
    try { return await finish(wallet, recipe); } catch (e) {
      await wallet.wallet.revert(recipe); // give the reserved fee money back
      throw e;
    }
  } catch (cause) { throw new NeverSent('The fee could not be added', { cause }); }
}

export const createPayer = (wallet: MidnightWalletProvider, contractAddress: string, maxFee: bigint, seen = new Seen()) => async (bytes: Uint8Array): Promise<string> => {
  let tx: Transaction<SignatureEnabled, Proof, Binding>;
  try {
    tx = Transaction.deserialize<SignatureEnabled, Proof, Binding>('signature', 'proof', 'binding', bytes);
  } catch { throw new Refused('Not a transaction'); }
  mustBeOurs(tx, { contractAddress, maxFee, params: LedgerParameters.initialParameters() });
  const id = tx.identifiers().join();
  seen.add(id);
  let paid: FinalizedTransaction | undefined;
  try {
    paid = await addFee(wallet, tx);
    return await wallet.submitTx(paid);
  } catch (e) {
    if (e instanceof NeverSent) seen.forget(id);
    else if (paid && Capabilities.classifySubmissionFailure(e)._tag === 'NotIncluded') {
      seen.forget(id);
      // The wallet only gives the fee back for the first try of a call. Every try has its own new fee, so it is safe to do it ourselves.
      await wallet.wallet.revert(WalletTransaction.adopt('Finalized', paid, await activeVersion(wallet)))
        .catch((cause: unknown) => { throw new Error('A refused fee stays reserved until it expires', { cause }); });
    }
    throw e;
  }
};
