// The three keys that can change the contract's rules. Two holders together swap a holder or repair an action.
//   npm run change-key mine                       makes your own key and prints its public half
//   npm run change-key who                        shows the three on the chain right now
//   npm run change-key swap <leaving> <coming>    asks for it, and saves a file to send to another holder
//   npm run change-key repair <action>            asks to put the rule from your own build on the chain, and saves a file too
//   npm run change-key agree <file>               shows what is in that file
//   npm run change-key layout                     for a new group only: remembers where your build keeps its data
//   npm run change-key agree <file> yes           signs it and sends it to the chain
// Your key comes from .secrets/change-key-mine-<network>.txt, or set CHANGE_KEY=1, 2 or 3 for one the deploy made.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startWallet } from '@midnightntwrk/mnkit-wallet';
import { signatureVerifyingKey } from '@midnightntwrk/midnight-js-protocol/v9';
import pino from 'pino';
import { loadEnv } from 'vite';
import { WebSocket } from 'ws';
import { changeKeyFor } from '../contract/deploy-args.js';
import { zkConfigPath } from '../contract/index.js';
import { fieldsOf, mustFitOldData, mustMatchMyBuild, oneSwap, repair, ruleOf, sendChange, sign, swapHolder, whoCanChange, type Change } from '../src/change-keys.js';
import { readDeployments } from '../src/deployments.js';
import { buildProviders, type MemberPassProviders } from '../src/providers.js';

// @ts-expect-error the indexer client looks for a browser WebSocket
globalThis.WebSocket = WebSocket;

const network = process.env['MIDNIGHT_NETWORK'] ?? 'local';
const [what, first, second] = process.argv.slice(2);
const which = process.env['CHANGE_KEY'] ?? 'mine';
if (!['1', '2', '3', 'mine'].includes(which)) throw new Error('CHANGE_KEY is 1, 2, 3 or mine');
const key = changeKeyFor(network, (which === 'mine' ? which : Number(which)) as 1 | 2 | 3 | 'mine');

const readJson = (file: string | URL) => JSON.parse(readFileSync(file, 'utf8'));
const LAYOUT = new URL('../contract/live-layout.json', import.meta.url), myBuild = () => readJson(`${zkConfigPath}/compiler/contract-info.json`);

/** From contract/managed, so compile first. */
async function myRule(providers: MemberPassProviders, action: string): Promise<Uint8Array> {
  if (!/^[a-zA-Z]+$/.test(action)) throw new Error('That is not an action of this contract');
  mustFitOldData(readJson(LAYOUT), myBuild());
  return providers.zkConfigProvider.getVerifierKey(action as never);
}

if (what === 'mine') {
  console.log(`Send this to a key holder, it is not a secret:\n${signatureVerifyingKey(key).value}`);
} else if (what === 'layout') {
  writeFileSync(LAYOUT, `${JSON.stringify(fieldsOf(myBuild()), null, 2)}\n`);
  console.log('Saved in contract/live-layout.json. Only right for a group you still have to put online.');
} else if (what === 'who' || (what === 'swap' && first && second) || ((what === 'agree' || what === 'repair') && first)) {
  if (network !== 'local') for (const [k, v] of Object.entries(loadEnv(network, fileURLToPath(new URL('../', import.meta.url)), ''))) process.env[k] ??= v;
  const { getConfig } = await import('../src/config.js');
  const config = getConfig(), logger = pino({ level: 'warn' });
  const address = readDeployments(network)?.contracts['member-pass']?.address;
  if (!address) throw new Error(`Nothing is deployed on ${network}`);
  const wallet = await startWallet(logger, { walletNetworkId: config.networkId, ...config }, { network, faucet: config.faucet, syncTimeoutMs: 120 * 60_000 });
  try {
    const providers = buildProviders(wallet, zkConfigPath, config), rules = await whoCanChange(providers, address);
    if (what === 'who') {
      console.log(rules.committee.map((h) => h.value).join('\n'), `\nIt takes ${rules.threshold} of them`);
    } else if (what === 'swap') {
      const file = `swap-key-${network}.json`;
      writeFileSync(file, JSON.stringify(sign(swapHolder(address, rules, first, second!), rules, key), null, 2), { flag: 'wx' });
      console.log(`Saved in ${file}. Send it to another key holder.`);
    } else if (what === 'repair') {
      const mine = await myRule(providers, first!), file = `repair-${first}-${network}.json`;
      writeFileSync(file, JSON.stringify(sign(repair(address, rules, first!, await ruleOf(providers, address, first!), mine), rules, key), null, 2), { flag: 'wx' });
      console.log(`Saved in ${file}. Send it to another key holder, they need the same code as you.`);
    } else {
      const change = JSON.parse(readFileSync(first!, 'utf8')) as Change;
      if (change.address !== address) throw new Error('This is about another contract');
      if ('rule' in change) {
        mustMatchMyBuild(change, await myRule(providers, change.action));
        console.log(`Repairs: ${change.action}. The new rule is the same as the one this computer built.`);
      } else {
        const { leaves, comes } = oneSwap(change, rules);
        console.log(`Goes out: ${leaves}\nComes in: ${comes}\nCall both of them first and compare every letter.`);
      }
      const signed = sign(change, rules, key);
      if (second === 'yes') {
        await sendChange(providers, signed);
        console.log('Done. The chain has it.');
      } else console.log(`Nothing is signed yet. If that is what you want: npm run change-key agree ${first} yes`);
    }
  } finally { await wallet.stop(); }
} else {
  console.log('npm run change-key mine | who | swap <leaving> <coming> | repair <action> | agree <file> [yes] | layout');
  process.exitCode = 1;
}
