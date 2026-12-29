import { preprodConfig } from '@midnightntwrk/mnkit-wallet';

// The main purpose of this file is to hold network configurations. Add configs for new networks
// (such as Preprod) and modify the code in getConfig() to set `const network` appropriately
export type NetworkConfig = {
  networkId: string;
  indexer: string;
  indexerWS: string;
  node: string;
  nodeWS: string;
  proofServer: string;
  // Human-facing faucet page for topping up test wallets. Not a programmatic
  // drip endpoint — the tests assume seeds in .env.<network> are pre-funded.
  faucet: string;
};

// depends on docker config in compose.yml running
export const LOCAL_CONFIG: NetworkConfig = {
  networkId: 'undeployed',
  indexer: 'http://127.0.0.1:8088/api/v4/graphql',
  indexerWS: 'ws://127.0.0.1:8088/api/v4/graphql/ws',
  node: 'http://127.0.0.1:9944',
  nodeWS: 'ws://127.0.0.1:9944',
  // checked: getConfig refuses any other computer
  proofServer: process.env['MIDNIGHT_PROOF_SERVER'] ?? 'http://127.0.0.1:6300',
  faucet: '',
};

export const PREVIEW_CONFIG: NetworkConfig = {
  networkId: 'preview',
  indexer: 'https://indexer.preview.midnight.network/api/v4/graphql',
  indexerWS: 'wss://indexer.preview.midnight.network/api/v4/graphql/ws',
  node: 'https://rpc.preview.midnight.network',
  nodeWS: 'wss://rpc.preview.midnight.network',
  // checked: getConfig refuses any other computer
  proofServer: process.env['MIDNIGHT_PROOF_SERVER'] ?? 'http://127.0.0.1:6300',
  faucet: 'https://midnight-tmnight-preview.nethermind.dev/',
};

// Preprod goes through Blockfrost, which needs a project token on every
// request (BLOCKFROST_PROJECT_ID in the gitignored .env.preprod). The
// config is shared with the wallet harness in @midnightntwrk/mnkit-wallet
// and built on demand, so it sees the env vitest loads from .env.preprod.
export function getConfig(): NetworkConfig {
  const config = configFor(process.env['MIDNIGHT_NETWORK'] ?? 'local');
  return { ...config, proofServer: onThisPc(config.proofServer) };
}

/** The proof server sees every secret. https wouldn't help, the other computer still reads them. */
function onThisPc(url: string): string {
  // "proof" is the name it has inside our own closed Docker network
  const local = ['127.0.0.1', 'localhost', '[::1]', 'proof'];
  const at = URL.canParse(url) ? new URL(url) : undefined;
  if (!at || !local.includes(at.hostname)) throw new Error('The proof server has to run on this computer. Check MIDNIGHT_PROOF_SERVER');
  return url;
}

function configFor(network: string): NetworkConfig {
  switch (network) {
    case 'local':
      return LOCAL_CONFIG;
    case 'preview':
      return PREVIEW_CONFIG;
    case 'preprod':
      return preprodConfig();
    default:
      throw new Error(
        `Unknown network: ${network}. Supported: 'local', 'preview', 'preprod'.`,
      );
  }
}
