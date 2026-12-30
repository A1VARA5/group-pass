// Starts the website and the fee payer. Settings come from the environment or .env.<network>.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startWallet } from '@midnightntwrk/mnkit-wallet';
import pino from 'pino';
import { loadEnv } from 'vite';
import { WebSocket } from 'ws';
import { readDeployments } from '../deployments.js';
import { createApp } from './app.js';
import { createPayer } from './payer.js';
import { Limits, MAX_FEE } from './rules.js';
import { tryOut } from './tryout.js';

// @ts-expect-error the indexer client looks for a browser WebSocket
globalThis.WebSocket = WebSocket;

const root = fileURLToPath(new URL('../../', import.meta.url));
const network = process.env['MIDNIGHT_NETWORK'] ?? 'local';
if (network !== 'local') for (const [k, v] of Object.entries(loadEnv(network, root, ''))) process.env[k] ??= v;

const number = (name: string, fallback: number): number => {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`${name} must be a whole number above 0`);
  return n;
};
const logger = pino({ level: process.env['LOG_LEVEL'] ?? 'info', redact: ['*.seed', '*.mnemonic', '*.secret'] });
const { getConfig } = await import('../config.js'); // reads the environment when it loads
const config = getConfig();
const contractAddress = readDeployments(network)?.contracts['member-pass']?.address;
if (!contractAddress) throw new Error(`Nothing deployed on ${network} yet. Run: npx mnkit deploy --network ${network}`);
const siteDir = `${root}ui/dist`;
if (!existsSync(`${siteDir}/index.html`)) throw new Error('Build the website first: npm run build --workspace ui');

// BOB pays, so the fee wallet is never the wallet that deployed. It only needs a little.
const wallet = await startWallet(logger, { walletNetworkId: config.networkId, ...config }, {
  network, role: 'BOB', faucet: config.faucet, syncTimeoutMs: network === 'local' ? 600_000 : 7_200_000,
});
const port = number('PORT', 8080);
const host = process.env['HOST'] ?? '127.0.0.1';
const server = createApp({
  logger, siteDir,
  pay: createPayer(wallet, contractAddress, MAX_FEE, tryOut(config, contractAddress)),
  // Everybody on the same Wi-Fi counts as one visitor, and an event is a room full of people on the same Wi-Fi.
  limits: new Limits(number('PER_VISITOR_PER_HOUR', 100), number('PER_DAY', 500)),
  behindProxy: process.env['BEHIND_PROXY'] === 'true',
  settings: { networkId: config.networkId, contractAddress },
  indexer: { http: config.indexer, ws: config.indexerWS },
  reads: new Limits(number('READS_PER_VISITOR_PER_HOUR', 15_000), number('READS_PER_DAY', 40_000)),
  connect: ['http://127.0.0.1:6300'],
}).listen(port, host, () => logger.info(`Group Pass is on http://${host}:${port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
  server.close();
  wallet.stop().then(() => process.exit(0), (e: unknown) => { logger.error({ err: e }, 'stopping the wallet failed'); process.exit(1); });
});
