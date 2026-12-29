// What `npm run deploy` puts on the chain. The first run on a network makes
// three organiser secrets and keeps them in .secrets/ (git ignores that folder).
// One computer has all three at this point. So give two away with the organiser links, and
// have everyone move to a secret made in their own browser (docs/test-network.md).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deployable, type Deployable } from '../src/deployments.js';
import { CompiledMemberPassContract, pureCircuits, type Contract, zkConfigPath } from './index.js';
import { createMemberPassPrivateState, randomSecret } from './witnesses.js';

export function organiserSecretFor(network: string, seat: 1 | 2 | 3, dir = fileURLToPath(new URL('../.secrets/', import.meta.url))): Uint8Array {
  if (!/^[a-z]+$/.test(network)) throw new Error(`Unknown network ${network}`);
  const file = `${dir}organiser-${seat}-${network}.txt`;
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, Buffer.from(randomSecret()).toString('hex'), { mode: 0o600, flag: 'wx' });
  }
  const text = readFileSync(file, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(text)) throw new Error(`${file} is damaged, restore it from your backup`);
  return Uint8Array.from(Buffer.from(text, 'hex'));
}

export const deployables: Record<string, Deployable<any>> = {
  'member-pass': deployable<Contract>({
    compiledContract: CompiledMemberPassContract,
    zkConfigPath,
    privateStateId: 'MemberPassState',
    initialPrivateState: createMemberPassPrivateState(),
    args: () => [([1, 2, 3] as const).map((seat) => pureCircuits.organiserKey(organiserSecretFor(process.env['MIDNIGHT_NETWORK'] ?? 'local', seat)))],
  }),
};
