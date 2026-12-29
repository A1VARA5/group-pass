// Providers for someone with no money at all: they prove and lock their own call,
// then hand it to our server, which pays. Same job as ui/src/midnight/providers.ts does in the browser.
import type { FinalizedTransaction } from '@midnightntwrk/midnight-js-protocol/v9';
import { createLedger9MidnightProvider, createLedger9WalletProvider } from '@midnightntwrk/midnight-js-types';
import { toHex, ttlOneHour } from '@midnightntwrk/midnight-js-utils';
import type { MidnightWalletProvider } from '@midnightntwrk/mnkit-wallet';
import { WalletTransaction } from '@midnightntwrk/wallet-sdk';
import { Transaction } from '@midnightntwrk/midnight-js-protocol/v9';
import * as Rx from 'rxjs';
import type { NetworkConfig } from './config.js';
import { buildProviders, type MemberPassProviders } from './providers.js';
import { finish } from './server/payer.js';

/** Signs and locks the user's side. No fee is added. */
export async function lockWithoutFee(wallet: MidnightWalletProvider, unbound: Uint8Array): Promise<FinalizedTransaction> {
  const version = (await Rx.firstValueFrom(wallet.wallet.state())).activeProtocolVersion;
  const tx = Transaction.deserialize('signature', 'proof', 'pre-binding', unbound);
  return finish(wallet, await wallet.wallet.balanceUnboundTransaction(
    WalletTransaction.adopt('Unbound', tx, version), { ttl: ttlOneHour(), tokenKindsToBalance: ['shielded', 'unshielded'] },
  ));
}

export async function askToPay(server: string, tx: Uint8Array): Promise<string> {
  const r = await fetch(`${server}/api/pay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tx: toHex(tx) }) });
  const answer = (await r.json()) as { txId?: string; error?: string };
  if (!r.ok || !answer.txId) throw new Error(answer.error ?? `The server said ${r.status}`);
  return answer.txId;
}

export function freeProviders(wallet: MidnightWalletProvider, zkConfigPath: string, config: NetworkConfig, server: string): MemberPassProviders {
  return {
    ...buildProviders(wallet, zkConfigPath, config),
    walletProvider: createLedger9WalletProvider({
      getCoinPublicKey: () => wallet.getCoinPublicKey(),
      getEncryptionPublicKey: () => wallet.getEncryptionPublicKey(),
      balanceTx: (handle) => lockWithoutFee(wallet, handle.serialize()),
    }),
    midnightProvider: createLedger9MidnightProvider(async (handle) => {
      const bytes = handle.serialize();
      await askToPay(server, bytes);
      // Watch for our own part. The payer's transaction has more ids in it.
      const [id] = Transaction.deserialize('signature', 'proof', 'binding', bytes).identifiers();
      if (!id) throw new Error('The transaction has no id');
      return id;
    }),
  };
}
