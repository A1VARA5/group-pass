// Tries a finished call on a copy of the chain before we pay for it. A call that fails on the chain still costs the whole fee.
import { ContractState, LedgerParameters, LedgerState, Transaction, TransactionContext, WellFormedStrictness, ZswapChainState } from '@midnightntwrk/midnight-js-protocol/v9';
import { indexerPublicDataProvider } from '@midnightntwrk/midnight-js-indexer-public-data-provider';
import type { WhyNot } from './payer.js';

/** The reason it would fail, or undefined when it would work right now. Throws when the chain can't be read. */
export async function whyNot(publicDataProvider: any, networkId: string, contractAddress: string, bytes: Uint8Array, now = new Date()): Promise<string | undefined> {
  const found = await publicDataProvider.queryZSwapAndContractState(contractAddress);
  if (!found) throw new Error('The contract is not on this network');
  const ledger = new LedgerState(networkId, ZswapChainState.deserialize(found.zswapChainState.serialize()))
    .updateIndex(contractAddress, ContractState.deserialize(found.contractState.serialize()).data, new Map());
  ledger.parameters = LedgerParameters.deserialize(found.ledgerParameters.serialize());
  // The chain checks the proofs and the fee itself. Here we only ask whether the call still fits what the contract holds.
  const only = new WellFormedStrictness();
  only.enforceBalancing = only.enforceLimits = only.verifyNativeProofs = only.verifyContractProofs = only.verifySignatures = false;
  const tx = Transaction.deserialize('signature', 'proof', 'binding', bytes).eraseProofs().wellFormed(ledger, only, now);
  const seconds = BigInt(Math.floor(now.getTime() / 1000));
  const [, result] = ledger.apply(tx, new TransactionContext(ledger, { secondsSinceEpoch: seconds, secondsSinceEpochErr: 30, parentBlockHash: '00'.repeat(32), lastBlockTime: seconds - 6n }));
  return result.type === 'success' ? undefined : result.error ?? result.type;
}

export const tryOut = (at: { networkId: string; indexer: string; indexerWS: string }, contractAddress: string): WhyNot => {
  const chain = indexerPublicDataProvider(at.indexer, at.indexerWS);
  return (bytes) => whyNot(chain, at.networkId, contractAddress, bytes);
};
