// What `npm run deploy` puts on the chain. The first run on a network makes
// three organiser secrets and keeps them in .secrets/ (git ignores that folder).
// One computer has all three at this point. So give two away with the organiser links, and
// have everyone move to a secret made in their own browser (docs/test-network.md).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sampleSigningKey, type SigningKey } from '@midnightntwrk/midnight-js-protocol/v9';
import { deployable, type Deployable } from '../src/deployments.js';
import { CompiledMemberPassContract, pureCircuits, type Contract, zkConfigPath } from './index.js';
import { createMemberPassPrivateState, randomSecret } from './witnesses.js';

const SECRETS = fileURLToPath(new URL('../.secrets/', import.meta.url));

/** Reads a secret from .secrets/, or makes it the first time. Never overwrites one. */
function kept(name: string, network: string, make: () => string, dir: string): string {
  if (!/^[a-z]+$/.test(network)) throw new Error(`Unknown network ${network}`);
  const file = `${dir}${name}-${network}.txt`;
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, make(), { mode: 0o600, flag: 'wx' });
  }
  const text = readFileSync(file, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(text)) throw new Error(`${file} is damaged, restore it from your backup`);
  return text;
}

export const organiserSecretFor = (network: string, seat: 1 | 2 | 3, dir = SECRETS): Uint8Array =>
  Uint8Array.from(Buffer.from(kept(`organiser-${seat}`, network, () => Buffer.from(randomSecret()).toString('hex'), dir), 'hex'));

/** The keys that can change the rules, two of three. Not the same as the organiser secrets: a stolen link must not be half a key. */
export const changeKeyFor = (network: string, who: 1 | 2 | 3 | 'mine', dir = SECRETS): SigningKey =>
  ({ tag: 'schnorr', value: kept(`change-key-${who}`, network, () => sampleSigningKey('schnorr').value, dir) });

export const deployables: Record<string, Deployable<any>> = {
  'member-pass': deployable<Contract>({
    compiledContract: CompiledMemberPassContract,
    zkConfigPath,
    privateStateId: 'MemberPassState',
    initialPrivateState: createMemberPassPrivateState(),
    args: () => [([1, 2, 3] as const).map((seat) => pureCircuits.organiserKey(organiserSecretFor(process.env['MIDNIGHT_NETWORK'] ?? 'local', seat)))],
  }),
};
