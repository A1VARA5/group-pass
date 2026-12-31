// Returns the providers in an object which can be created for each user's individual tests
import {
  createLedger9MidnightProvider,
  createLedger9WalletProvider,
  type MidnightProviders,
  type ContractStateRead,
} from '@midnightntwrk/midnight-js-types';
import { ContractState } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { indexerPublicDataProvider } from '@midnightntwrk/midnight-js-indexer-public-data-provider';
import { httpClientProofProvider } from '@midnightntwrk/midnight-js-http-client-proof-provider';
import { NodeZkConfigProvider } from '@midnightntwrk/midnight-js-node-zk-config-provider';
import { levelPrivateStateProvider } from '@midnightntwrk/midnight-js-level-private-state-provider';
import { type MidnightWalletProvider } from '@midnightntwrk/mnkit-wallet';
import { type NetworkConfig } from './config.js';
import { type ImpureCircuits } from '../contract/index.js';
import { TTL_SECONDS } from '../contract/roomy.js';

// The set of callable circuit ids, derived from the compiled contract's
// generated types. This tracks whatever circuits your .compact exports, so you
// never have to edit this file when you add, remove, or rename a circuit.
export type MemberPassCircuits = keyof ImpureCircuits<unknown>;

export type MemberPassProviders = MidnightProviders<any>;

// How long a deploy stays valid, in seconds. Votes and check ins don't use this, see `expiry` in contract/roomy.ts.
const TX_TTL_SECONDS = Number(process.env['MIDNIGHT_TX_TTL_SECONDS'] ?? TTL_SECONDS);

/**
 * Where a provider set keeps private state and the contracts' signing keys.
 * `dbName` is the LevelDB directory, `storeName` the store inside it, and
 * `password` encrypts both (at least 16 characters, with 3 of: upper case,
 * lower case, digits, symbols).
 */
export type PrivateStateStore = {
  dbName: string;
  storeName: string;
  password: string;
};

/**
 * The providers for one contract. Without `privateState` the store is a
 * throwaway one for tests: a fresh folder each call, in ./midnight-level-db.
 * scripts/deploy.ts passes a persistent store instead.
 */
export function buildProviders(
  wallet: MidnightWalletProvider,
  zkConfigPath: string,
  config: NetworkConfig,
  privateState?: PrivateStateStore,
): MemberPassProviders {
  const zkConfigProvider = new NodeZkConfigProvider<MemberPassCircuits>(zkConfigPath);
  // A database lets one program in at a time, so every throwaway one gets its own folder.
  // The random part keeps them apart when a test makes several in the same millisecond.
  const name = `member-pass-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    privateStateProvider: levelPrivateStateProvider({
      midnightDbName: privateState?.dbName ?? `midnight-level-db/${name}`,
      privateStateStoreName: privateState?.storeName ?? name,
      // this password has requirements (capital/special chars >= 3)
      privateStoragePasswordProvider: () => privateState?.password ?? 'MemberPass-Test-Password',
      accountId: wallet.getCoinPublicKey(),
    }),
    publicDataProvider: indexerPublicDataProvider(
      config.indexer,
      config.indexerWS,
    ),
    zkConfigProvider,
    proofProvider: httpClientProofProvider(
      config.proofServer,
      zkConfigProvider,
    ),
    // Midnight.js 5 providers are tagged with the ledger eras they serve. The
    // wallet is ledger 9 only; these lift it into the tagged interfaces.
    walletProvider: createLedger9WalletProvider(wallet),
    midnightProvider: createLedger9MidnightProvider((tx) => wallet.submitTx(tx)),
    config: { networkId: config.networkId, ttlSeconds: TX_TTL_SECONDS },
  };
}

/**
 * The public ledger state of a contract read with queryContractState, for the
 * compiled `ledger()` to decode. Midnight.js 5 hands back the serialized state
 * tagged with the ledger era that wrote it; every contract here is deployed on
 * ledger 9, so only a ledger 9 decoder is given.
 */
export function ledgerState(read: ContractStateRead | null) {
  if (read === null) throw new Error('contract state not found');
  if (read.contractState.era !== 'v9') throw new Error('expected a ledger 9 contract state');
  return read.contractState.deserialize({ v9: ContractState }).data;
}
