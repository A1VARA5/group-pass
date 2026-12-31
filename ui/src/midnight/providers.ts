// Builds the MidnightProviders bundle for the browser.
//
// This mirrors ../src/providers.ts (the Node harness), with
// each Node-only piece swapped for a browser one:
//
//   provider              Node harness                  Browser (here)
//   --------------------  ----------------------------  ---------------------------------------
//   publicDataProvider    indexer from src/config.ts    indexer URIs from the wallet's config
//   zkConfigProvider      NodeZkConfigProvider (disk)   FetchZkConfigProvider (HTTP, /managed/…)
//   proofProvider         local proof server            wallet-delegated OR local proof server
//   privateStateProvider  LevelDB (disk)                LevelDB on IndexedDB, or in-memory (./private-state.ts)
//   walletProvider        wallet-sdk WalletFacade       the wallet, via the DApp Connector API
//   midnightProvider      wallet-sdk WalletFacade       the wallet, via the DApp Connector API
import type { ConnectedAPI } from "@midnightntwrk/dapp-connector-api";
import { dappConnectorProofProvider } from "@midnightntwrk/midnight-js-dapp-connector-proof-provider";
import { FetchZkConfigProvider } from "@midnightntwrk/midnight-js-fetch-zk-config-provider";
import { httpClientProofProvider } from "@midnightntwrk/midnight-js-http-client-proof-provider";
import { indexerPublicDataProvider } from "@midnightntwrk/midnight-js-indexer-public-data-provider";
import {
  CostModel,
  Transaction,
  type FinalizedTransaction,
} from "@midnightntwrk/midnight-js-protocol/v9";
import { ContractState } from "@midnightntwrk/midnight-js-protocol/v9/compact-runtime";
import {
  createLedger9MidnightProvider,
  createLedger9WalletProvider,
  type ContractStateRead,
  type MidnightProviders,
  type ProofProvider,
} from "@midnightntwrk/midnight-js-types";
import {
  fromHex,
  parseCoinPublicKeyToHex,
  parseEncPublicKeyToHex,
  toHex,
} from "@midnightntwrk/midnight-js-utils";
import {
  PRIVATE_STATE_ID,
  PRIVATE_STATE_STORAGE,
  ZK_ASSETS_PATH,
  type MemberPassCircuits,
  type MemberPassPrivateState,
} from "./contract";
import { TTL_SECONDS } from "../../../contract/roomy.js";
import { quiet } from "./quiet";
import { LOST, NOT_SENT, SERVER_SAYS, ServerSaidNo } from "@/lib/again";
import { inMemoryPrivateStateProvider, persistentPrivateStateProvider } from "./private-state";

export type MemberPassProviders = ContractProviders<MemberPassCircuits>;

/**
 * A providers bundle for any compiled contract of this example, keyed by its
 * circuit ids. MemberPassProviders is the one for the contract this UI was
 * generated for; createContractProviders builds one for another contract.
 */
export type ContractProviders<C extends string> = MidnightProviders<
  C,
  typeof PRIVATE_STATE_ID,
  MemberPassPrivateState
>;

/**
 * Where ZK proofs get generated.
 *  - "wallet": the connected wallet proves (ConnectedAPI.getProvingProvider).
 *    There's nothing else to run, and witness data never leaves the wallet.
 *  - "local": a proof server you run yourself (`npm run proof:up` in the
 *    project), same as the Node test harness.
 * Avoid public/hosted proof servers: whoever runs them sees your proof inputs.
 */
export type ProvingMode = "wallet" | "local";

export interface ProvingOptions {
  mode: ProvingMode;
  /** Used only when mode === "local". */
  proofServerUrl: string;
}

export const DEFAULT_PROOF_SERVER_URL = "http://127.0.0.1:6300";

/**
 * The state data the compiler-generated `ledger()` decodes, from a contract
 * state as the public-data provider serves it. Midnight.js 5 serves the
 * serialized state tagged with the ledger era that wrote it; a contract
 * deployed from this UI is always ledger 9, so only a ledger 9 decoder is given.
 */
export function contractStateData(read: ContractStateRead) {
  if (read.contractState.era !== "v9") throw new Error("Expected a ledger 9 contract state");
  return read.contractState.deserialize({ v9: ContractState }).data;
}

/** The one indexer the page is allowed to reach (see the content-security-policy in src/server/app.ts). */
export type Indexer = { http: string; ws: string };

/** Hands the finished, locked transaction to our server, which adds the fee and sends it. */
export async function askToPay(tx: Uint8Array): Promise<void> {
  const r = await fetch("/api/pay", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tx: toHex(tx) }),
    signal: AbortSignal.timeout(300_000), // a full line at the payer takes minutes
  }).catch((cause: unknown) => { throw new Error(LOST, { cause }); });
  if (r.ok) return;
  const said = ((await r.json().catch(() => null)) as { error?: unknown } | null)?.error;
  // Our server always gives a reason. Without one it died, or something in front of it gave up waiting.
  throw new ServerSaidNo(SERVER_SAYS.find((s) => s === said) ?? (r.status >= 500 ? LOST : NOT_SENT));
}

/**
 * Build the providers for one wallet connection.
 *
 * `passphrase` unlocks the encrypted private-state store and is required when
 * PRIVATE_STATE_STORAGE is "persistent"; it is ignored for "memory".
 */
export async function createProviders(
  api: ConnectedAPI,
  proving: ProvingOptions,
  passphrase: string | null = null,
  indexer?: Indexer,
): Promise<MemberPassProviders> {
  return createContractProviders<MemberPassCircuits>(api, proving, passphrase, ZK_ASSETS_PATH, indexer);
}

/**
 * Build the providers for one compiled contract, whose keys and zkir are
 * served from `zkAssetsPath` (`managed/<contract>`; scripts/copy-zk.mjs copies
 * every compiled contract). An example with several contracts calls this once
 * per extra contract, from its seed files (via useMidnightProviders().providersFor).
 *
 * Every call gets its own private-state provider; midnight-js scopes every
 * read and write by contract address (`forContract`).
 */
export async function createContractProviders<C extends string>(
  api: ConnectedAPI,
  proving: ProvingOptions,
  passphrase: string | null,
  zkAssetsPath: string,
  indexer?: Indexer,
): Promise<ContractProviders<C>> {
  // The wallet decides which network we're on. Everything below (indexer
  // endpoints, network id for address encoding) follows from its config, so
  // the same build works on local `undeployed`, preview, and preprod.
  const config = await api.getConfiguration();
  // Pass the browser's WebSocket explicitly. The provider's default comes from
  // `import * as ws from 'isomorphic-ws'` and reads `ws.WebSocket`, but the
  // browser build of isomorphic-ws only has a default export, so that default
  // is `undefined` once bundled (Vite warns about this at build time). The
  // Node harness gets around it with `globalThis.WebSocket = WebSocket`.
  const publicDataProvider = quiet(indexerPublicDataProvider(
    indexer?.http ?? config.indexerUri,
    indexer?.ws ?? config.indexerWsUri,
    window.WebSocket as unknown as Parameters<typeof indexerPublicDataProvider>[2],
  ));

  // Fetches keys/<circuit>.{prover,verifier} and zkir/<circuit>.bzkir for
  // each circuit from the page's own origin, and checks them against
  // compiler/contract-manifest.json. scripts/copy-zk.mjs puts them there.
  const zkConfigProvider = new FetchZkConfigProvider<C>(
    new URL(zkAssetsPath, window.location.origin).toString(),
    { fetchFunc: fetch.bind(window) },
  );

  const proofProvider = await createProofProvider(api, zkConfigProvider, proving);

  // The connector returns Bech32m-encoded keys. The ledger works with hex, so
  // normalize both here. parse*ToHex passes hex through unchanged.
  const { shieldedCoinPublicKey, shieldedEncryptionPublicKey } =
    await api.getShieldedAddresses();
  const coinPublicKey = parseCoinPublicKeyToHex(shieldedCoinPublicKey, config.networkId);
  const encryptionPublicKey = parseEncPublicKeyToHex(
    shieldedEncryptionPublicKey,
    config.networkId,
  );

  // createLedger9WalletProvider / createLedger9MidnightProvider lift these
  // Ledger 9-only implementations into midnight-js's era-tagged interfaces:
  // they hand us ledger 9 transaction handles (bytes plus era), seal what we
  // return, and declare supportedEras = ['v9'].
  const walletProvider = createLedger9WalletProvider({
    getCoinPublicKey: () => coinPublicKey,
    getEncryptionPublicKey: () => encryptionPublicKey,
    // midnight-js hands us a proven but *unbound* transaction
    // (Transaction<SignatureEnabled, Proof, PreBinding>). The Node harness
    // balances it with WalletFacade.balanceUnboundTransaction. In the browser
    // the connected wallet does the same job: it adds DUST fee inputs, signs,
    // and binds. The connector speaks hex strings, so we send the handle's
    // bytes, and deserialize the result as a FinalizedTransaction
    // (Transaction<SignatureEnabled, Proof, Binding>). The TTL is up to the
    // wallet; the connector has no ttl parameter.
    balanceTx: async (tx, _ttl) => {
      const { tx: balancedHex } = await api.balanceUnsealedTransaction(
        toHex(tx.serialize()),
        { payFees: false }, // our server pays, see src/server/payer.ts
      );
      return Transaction.deserialize(
        "signature",
        "proof",
        "binding",
        fromHex(balancedHex),
      ) satisfies FinalizedTransaction;
    },
  });

  // submitTransaction resolves to void, so read the tx id off the
  // transaction itself (the same id the indexer reports).
  const midnightProvider = createLedger9MidnightProvider(async (handle) => {
    const bytes = handle.serialize();
    await askToPay(bytes);
    const tx = Transaction.deserialize("signature", "proof", "binding", bytes);
    const [txId] = tx.identifiers();
    if (!txId) throw new Error("Submitted transaction has no identifier");
    return txId;
  });

  const privateStateProvider = await createPrivateStateProvider(coinPublicKey, passphrase);

  return {
    privateStateProvider,
    publicDataProvider,
    zkConfigProvider,
    proofProvider,
    walletProvider,
    midnightProvider,
    // Only for the call we build. A wallet picks its own time for what it adds.
    config: { networkId: config.networkId, ttlSeconds: TTL_SECONDS },
  };
}

async function createPrivateStateProvider(accountId: string, passphrase: string | null) {
  if (PRIVATE_STATE_STORAGE === "memory") {
    return inMemoryPrivateStateProvider<typeof PRIVATE_STATE_ID, MemberPassPrivateState>();
  }
  if (passphrase === null) {
    throw new Error("The private-state store is locked: enter its passphrase first.");
  }
  // Scoped per wallet account: switching accounts in the wallet switches stores.
  return persistentPrivateStateProvider<typeof PRIVATE_STATE_ID, MemberPassPrivateState>({
    accountId,
    passphrase,
  });
}

async function createProofProvider<C extends string>(
  api: ConnectedAPI,
  zkConfigProvider: FetchZkConfigProvider<C>,
  proving: ProvingOptions,
): Promise<ProofProvider> {
  if (proving.mode === "local") {
    return httpClientProofProvider(proving.proofServerUrl, zkConfigProvider);
  }
  // The wallet gets the key material from zkConfigProvider and proves itself.
  // httpClientProofProvider uses CostModel.initialCostModel() internally, so we
  // pass the same one here.
  return dappConnectorProofProvider(
    api,
    zkConfigProvider,
    CostModel.initialCostModel(),
  );
}
